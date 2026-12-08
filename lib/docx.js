// =====================================================================
// lib/docx.js: reads bullets out of a word resume and writes new ones in
// =====================================================================
// a .docx file is secretly a zip folder full of text files.
// the resume's words live in one of them: word/document.xml
//
// inside document.xml, word describes everything with tags, like html:
//   <w:p>   a paragraph (one line or bullet in your resume)
//   <w:r>   a "run", a piece of a paragraph with one style (bold, italic...)
//   <w:t>   the actual text inside a run
//   <w:numPr> inside a paragraph means "this is a bullet point"
//
// so one bullet looks roughly like:
//   <w:p> <w:numPr/> <w:r> <w:rPr>font, size</w:rPr> <w:t>Led a team of 8...</w:t> </w:r> </w:p>
//
// to keep your formatting, we never rebuild the document.
// we only swap what's inside <w:t>, and every style tag stays as it was.
// no ai is used in this file. it's plain text searching and replacing.
// =====================================================================


// jszip opens and re-saves zip files (which is what a .docx is)
var JSZip = require("jszip");


// ---- patterns for finding tags ---------------------------------------
// these are "regular expressions", search patterns for text.
// [\s\S]*? means "any characters, as few as possible" so each match stops
// at the first closing tag instead of swallowing the whole document.
var PARAGRAPH = /<w:p[ >][\s\S]*?<\/w:p>/g;        // one whole paragraph
var RUN = /<w:r[ >][\s\S]*?<\/w:r>/g;              // one run inside a paragraph
var TEXT = /<w:t(?: [^>]*)?>([\s\S]*?)<\/w:t>/g;   // the text inside a run
// note: TEXT is written carefully so it matches <w:t> but not <w:tab> or <w:tabs>


// ---- small helpers ----------------------------------------------------

// word marks real bullet points with <w:numPr>
function isBullet(paragraph) {
  return paragraph.indexOf("<w:numPr>") !== -1;
}

// glues together all the text pieces in a paragraph into one string.
// one bullet can be split across several runs, so we collect them all.
function getText(xml) {
  var text = "";
  var match;
  TEXT.lastIndex = 0; // reset the search to the start
  while ((match = TEXT.exec(xml)) !== null) {
    text += match[1]; // match[1] is just the words between <w:t> and </w:t>
  }
  return decodeXml(text);
}

// word stores some characters in code form, e.g. & is saved as &amp;
// decode turns them back into normal characters for showing on the page
function decodeXml(text) {
  return text.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
}

// encode does the opposite before we put text back into the file.
// without this, typing "R&D" or "<" would break the word file.
function encodeXml(text) {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

// opens the .docx (zip) and pulls out document.xml as text
async function loadDocument(buffer) {
  var zip = await JSZip.loadAsync(buffer);
  var file = zip.file("word/document.xml");
  if (!file) throw new Error("This doesn't look like a Word (.docx) file.");
  var xml = await file.async("string");
  return { zip: zip, xml: xml };
}


// ---- reading: extractBullets ------------------------------------------
// used by route 1 in server.js.
// goes through every paragraph, keeps the bullets, and numbers them in order.
// returns something like:
//   [{ id: 0, text: "Scoped and prioritized..." }, { id: 1, text: "Managed two..." }]
// the id is the bullet's position (0 = first bullet in the resume).
// that position is how we find the same bullet again when writing.
async function extractBullets(buffer) {
  var doc = await loadDocument(buffer);
  var paragraphs = doc.xml.match(PARAGRAPH) || [];
  var bullets = [];

  paragraphs.forEach(function (p) {
    if (isBullet(p)) {
      var text = getText(p).trim();
      if (text) bullets.push({ id: bullets.length, text: text }); // skip empty bullets
    }
  });

  return bullets;
}


// ---- reading: extractFullText -----------------------------------------
// used by the fit assessor, which needs the WHOLE resume, not just bullets:
// job titles, dates, degrees, skills, certificates.
// returns one block of text, one line per paragraph, bullets marked with •
// tabs (word uses them to push dates to the right) become spaces.
var TEXT_OR_TAB = /<w:tab\/>|<w:t(?: [^>]*)?>([\s\S]*?)<\/w:t>/g;

function getTextWithTabs(xml) {
  var text = "";
  var match;
  TEXT_OR_TAB.lastIndex = 0;
  while ((match = TEXT_OR_TAB.exec(xml)) !== null) {
    text += match[1] === undefined ? "   " : match[1];
  }
  return decodeXml(text);
}

async function extractFullText(buffer) {
  var doc = await loadDocument(buffer);
  var paragraphs = doc.xml.match(PARAGRAPH) || [];
  var lines = [];

  paragraphs.forEach(function (p) {
    // collapse long runs of spaces word uses for lining things up
    var text = getTextWithTabs(p).replace(/\s{2,}/g, "   ").trim();
    if (text) lines.push((isBullet(p) ? "• " : "") + text);
  });

  return lines.join("\n");
}


// ---- writing: rewriteParagraph ----------------------------------------
// puts new text into one bullet paragraph.
// a bullet can be split into several runs that look identical, so we:
//   - put all the new text in the first run that has text (keeping its font/size)
//   - remove the other text runs so the old words don't stay behind
//   - leave everything else in the paragraph (bullet symbol, indent, spacing) alone
function rewriteParagraph(paragraph, newText) {
  var done = false; // becomes true once the new text has been placed

  return paragraph.replace(RUN, function (run) {
    TEXT.lastIndex = 0;
    if (!TEXT.test(run)) return run; // run with no text (e.g. a tab): keep it
    if (done) return "";             // later text runs: remove them
    done = true;

    // first text run: swap its words for the new text
    TEXT.lastIndex = 0;
    var replaced = false;
    return run.replace(TEXT, function () {
      if (replaced) return "";
      replaced = true;
      // xml:space="preserve" keeps spaces at the start or end of the text
      return '<w:t xml:space="preserve">' + encodeXml(newText) + "</w:t>";
    });
  });
}


// ---- writing: replaceBullets ------------------------------------------
// used by route 2 in server.js.
// edits looks like { 0: "new text for bullet 0", 5: "new text for bullet 5" }
// walks through the paragraphs, counting bullets the same way extractBullets did,
// so bullet 5 here is the same bullet 5 the page showed you.
async function replaceBullets(buffer, edits) {
  var doc = await loadDocument(buffer);
  var count = -1; // which bullet we're on

  var newXml = doc.xml.replace(PARAGRAPH, function (p) {
    if (!isBullet(p) || !getText(p).trim()) return p; // not a bullet: leave it alone
    count++;
    var newText = edits[count];
    if (typeof newText !== "string" || !newText.trim()) return p; // no edit: leave it alone
    return rewriteParagraph(p, newText.trim());
  });

  // put the edited document.xml back in the zip and save it as a new .docx.
  // every other file in the zip (styles, fonts, page size) is untouched.
  doc.zip.file("word/document.xml", newXml);
  return doc.zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}


// =====================================================================
// jobs: find the jobs in "work experience", and add or swap one
// =====================================================================
// how your resume lays out a job:
//   company line   (italic)             Center for Active Design, New York, NY
//   title line     (bold title, tab, date)  Product Development Associate    Feb 2022- June 2022
//   bullets
// some companies (like pwc) have several titles under one company line.
// a new job is made by COPYING an existing job's paragraphs and swapping
// the words, so it gets exactly the same fonts, spacing and bullets.

// section headings use word's "Heading1" style (Work Experience, Education...)
function isHeading(paragraph) {
  return paragraph.indexOf('<w:pStyle w:val="Heading1"/>') !== -1;
}

// a company line starts with italic text
function isCompanyLine(paragraph) {
  var runs = paragraph.match(RUN) || [];
  for (var i = 0; i < runs.length; i++) {
    TEXT.lastIndex = 0;
    if (TEXT.test(runs[i])) return runs[i].indexOf("<w:i/>") !== -1;
  }
  return false;
}

// splits "Title   June 2022- Aug 2022" into its two halves
function splitAtTab(paragraph) {
  var parts = getTextWithTabs(paragraph).split(/\s{3,}/);
  return { left: (parts[0] || "").trim(), right: parts.slice(1).join(" ").trim() };
}

// finds every job ("entry") in the work experience section.
// each entry = its header lines (company and/or title) + its bullets.
// start/end/headers/bullets are paragraph positions in the document.
function findEntries(xml) {
  var paragraphs = xml.match(PARAGRAPH) || [];
  var start = -1;
  var end = paragraphs.length;

  paragraphs.forEach(function (p, i) {
    if (start === -1 && isHeading(p) && /experience/i.test(getText(p))) start = i;
  });
  if (start === -1) return { paragraphs: paragraphs, entries: [] };
  for (var j = start + 1; j < paragraphs.length; j++) {
    if (isHeading(paragraphs[j])) { end = j; break; }
  }

  // bullet ids count every bullet in the document, same as extractBullets
  var bulletIdAt = {};
  var count = 0;
  paragraphs.forEach(function (p, i) {
    if (isBullet(p) && getText(p).trim()) bulletIdAt[i] = count++;
  });

  var entries = [];
  var current = null;
  for (var k = start + 1; k < end; k++) {
    var p = paragraphs[k];
    if (!getText(p).trim()) continue; // skip empty lines
    if (isBullet(p)) {
      if (!current) continue;
      current.bullets.push(k);
      current.end = k;
    } else {
      // a header line after bullets starts a new entry
      if (!current || current.bullets.length > 0) {
        current = { headers: [], bullets: [], start: k, end: k };
        entries.push(current);
      }
      current.headers.push(k);
      current.end = k;
    }
  }

  // work out the company, title and dates for each entry, for labels
  var lastCompany = "";
  entries.forEach(function (e, i) {
    e.id = i;
    e.hasCompany = isCompanyLine(paragraphs[e.headers[0]]);
    e.company = lastCompany;
    e.title = "";
    e.dates = "";
    e.headers.forEach(function (h) {
      var halves = splitAtTab(paragraphs[h]);
      if (isCompanyLine(paragraphs[h])) {
        e.company = halves.left;
        if (halves.right) e.dates = halves.right;
      } else {
        e.title = halves.left;
        if (halves.right) e.dates = halves.right;
      }
    });
    lastCompany = e.company;
    e.bulletIds = e.bullets.map(function (b) { return bulletIdAt[b]; });
  });

  return { paragraphs: paragraphs, entries: entries };
}

// for the page: a simple list of jobs to choose from
async function listJobs(buffer) {
  var doc = await loadDocument(buffer);
  return findEntries(doc.xml).entries.map(function (e) {
    return { id: e.id, company: e.company, title: e.title, dates: e.dates, hasCompany: e.hasCompany, bulletIds: e.bulletIds };
  });
}

// copied paragraphs must not repeat word's hidden ids, or word may complain
function cleanCopy(paragraph) {
  return paragraph
    .replace(/ w14:paraId="[^"]*"/g, "")
    .replace(/ w14:textId="[^"]*"/g, "")
    .replace(/<w:bookmarkStart [^>]*\/>/g, "")
    .replace(/<w:bookmarkEnd [^>]*\/>/g, "");
}

// puts a title before the tab and the dates after it, keeping both styles
function setTitleAndDates(paragraph, title, dates) {
  var afterTab = false;
  var placedTitle = false;
  var placedDates = false;

  return paragraph.replace(RUN, function (run) {
    if (run.indexOf("<w:tab/>") !== -1) {
      afterTab = true;
      return run.replace(TEXT, ""); // keep the tab, drop any words in that run
    }
    TEXT.lastIndex = 0;
    if (!TEXT.test(run)) return run;
    // runs that are only spaces keep their space, so styles don't get mixed up
    if (!getText(run).trim()) return run;

    var newText;
    if (!afterTab) {
      if (placedTitle) return "";
      placedTitle = true;
      newText = title;
    } else {
      if (placedDates) return "";
      placedDates = true;
      newText = dates;
    }
    var replaced = false;
    return run.replace(TEXT, function () {
      if (replaced) return "";
      replaced = true;
      return '<w:t xml:space="preserve">' + encodeXml(newText) + "</w:t>";
    });
  });
}

// copies the space-above setting from one paragraph onto another.
// word is strict about the order of settings, so spacing goes before
// indent/alignment settings if there are any.
function getSpacing(paragraph) {
  var ppr = paragraph.match(/<w:pPr>([\s\S]*?)<\/w:pPr>/);
  if (!ppr) return "";
  var withoutRunStyle = ppr[1].replace(/<w:rPr>[\s\S]*?<\/w:rPr>/, "");
  var spacing = withoutRunStyle.match(/<w:spacing [^>]*\/>/);
  return spacing ? spacing[0] : "";
}

function setSpacing(paragraph, spacingTag) {
  if (!/<w:pPr>/.test(paragraph)) {
    return paragraph.replace(/(<w:p[ >][^>]*>|<w:p>)/, "$1<w:pPr>" + spacingTag + "</w:pPr>");
  }
  return paragraph.replace(/<w:pPr>([\s\S]*?)<\/w:pPr>/, function (whole, inner) {
    var runStyle = "";
    inner = inner.replace(/<w:rPr>[\s\S]*?<\/w:rPr>/, function (r) { runStyle = r; return "@@RPR@@"; });
    inner = inner.replace(/<w:spacing [^>]*\/>/, "");
    var later = inner.search(/<w:(ind|contextualSpacing|mirrorIndents|suppressOverlap|jc|textDirection|textAlignment|textboxTightWrap|outlineLvl|divId|cnfStyle)[ >\/]|@@RPR@@/);
    inner = later === -1 ? inner + spacingTag : inner.slice(0, later) + spacingTag + inner.slice(later);
    return "<w:pPr>" + inner.replace("@@RPR@@", runStyle) + "</w:pPr>";
  });
}

// adds a new job, or swaps one out.
// job = { action: "add" | "replace", entryId, company, title, dates, bullets: ["...", "..."] }
//   add      puts the new job after the chosen job's company
//   replace  removes the chosen job and puts the new one in its place
function applyJobToXml(xml, job) {
  var found = findEntries(xml);
  var paragraphs = found.paragraphs;
  var entries = found.entries;
  var target = entries[job.entryId];
  if (!target) throw new Error("Couldn't find that job in your resume.");

  // the layout to copy: a job with a company line, then a title line with a tab
  var template = entries.find(function (e) {
    return e.headers.length === 2 && e.hasCompany &&
      paragraphs[e.headers[0]].indexOf("<w:tab/>") === -1 &&
      paragraphs[e.headers[1]].indexOf("<w:tab/>") !== -1 &&
      e.bullets.length > 0;
  });
  if (!template) throw new Error("Couldn't find a job layout in your resume to copy.");

  // the last job that shares the target's company line (pwc has three)
  function groupEnd(index) {
    var g = index;
    while (g + 1 < entries.length && !entries[g + 1].hasCompany) g++;
    return entries[g].end;
  }

  var remove = {};
  var insertBefore = -1;
  var insertAfter = -1;

  if (job.action === "replace") {
    for (var i = target.start; i <= target.end; i++) remove[i] = true;
    var next = entries[job.entryId + 1];
    var nextSharesCompany = next && !next.hasCompany;

    if (target.hasCompany && nextSharesCompany) {
      // keep the company line for the titles below it, put the new job above it
      delete remove[target.headers[0]];
      insertBefore = target.headers[0];
    } else if (!target.hasCompany && nextSharesCompany) {
      // in the middle of a company's titles: put the new job after that company
      insertAfter = groupEnd(job.entryId);
    } else {
      insertBefore = target.start;
    }
  } else {
    insertAfter = groupEnd(job.entryId);
  }

  // build the new job's paragraphs from copies of the template.
  // at the very top of the section, copy the first company line instead,
  // so there's no extra gap under the "work experience" heading.
  var firstCompany = entries[0].headers[0];
  var atTop = insertBefore === entries[0].start || insertBefore === firstCompany;
  var companySource = atTop ? paragraphs[firstCompany] : paragraphs[template.headers[0]];

  var block =
    rewriteParagraph(cleanCopy(companySource), job.company) +
    setTitleAndDates(cleanCopy(paragraphs[template.headers[1]]), job.title, job.dates || "");
  job.bullets.forEach(function (text) {
    if (text.trim()) block += rewriteParagraph(cleanCopy(paragraphs[template.bullets[0]]), text.trim());
  });

  // the old first company line is now second, so it gets the normal gap above it
  var templateGap = getSpacing(paragraphs[template.headers[0]]);

  var index = -1;
  return xml.replace(PARAGRAPH, function (p) {
    index++;
    var out = "";
    if (index === insertBefore) out += block;
    if (!remove[index]) out += (atTop && index === firstCompany && templateGap) ? setSpacing(p, templateGap) : p;
    if (index === insertAfter) out += block;
    return out;
  });
}


// adds new bullets under jobs already on the resume.
// extras = [{ jobId: 4, text: "..." }]. each new bullet copies the job's last
// bullet, so it gets the exact same bullet style, and goes right after it.
function addBulletsToXml(xml, extras) {
  var found = findEntries(xml);
  var entries = found.entries;
  var anyBullet = entries.find(function (e) { return e.bullets.length > 0; });
  var addAfter = {}; // paragraph position → new bullet paragraphs to put after it

  extras.forEach(function (x) {
    var entry = entries[x.jobId];
    if (!entry || !x.text.trim() || !anyBullet) return;
    var source = entry.bullets.length ? entry.bullets[entry.bullets.length - 1] : anyBullet.bullets[0];
    var spot = entry.end;
    addAfter[spot] = (addAfter[spot] || "") + rewriteParagraph(cleanCopy(found.paragraphs[source]), x.text.trim());
  });

  var index = -1;
  return xml.replace(PARAGRAPH, function (p) {
    index++;
    return p + (addAfter[index] || "");
  });
}


// ---- writing everything for the download -------------------------------
// edits: { bulletId: "new text" }   job: optional new/swapped job (see above)
// extras: optional new bullets for jobs already on the resume
// order matters: bullets are edited first, while the bullet numbers still
// match the page, then extra bullets, then the new job.
async function buildResume(buffer, edits, job, extras) {
  var edited = await replaceBullets(buffer, edits || {});
  if (!job && !(extras && extras.length)) return edited;

  var doc = await loadDocument(edited);
  var xml = doc.xml;
  if (extras && extras.length) xml = addBulletsToXml(xml, extras);
  if (job) xml = applyJobToXml(xml, job);
  doc.zip.file("word/document.xml", xml);
  return doc.zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" });
}


// lets server.js and the test files use these functions
module.exports = {
  extractBullets: extractBullets,
  extractFullText: extractFullText,
  replaceBullets: replaceBullets,
  listJobs: listJobs,
  buildResume: buildResume
};
