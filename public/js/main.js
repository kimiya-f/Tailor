// =====================================================================
// main.js: the front end (the "waiter")
// =====================================================================
// runs in the browser. it reacts to clicks, sends requests to server.js,
// and shows what comes back. it never calls the ai itself.
//
// the four steps on the page:
//   1. upload resume    → POST /api/bullets   (free, no ai)
//      paste job        → POST /api/assess    (fit assessor agent)
//   2. see your fit, then choose: tailor or skip
//   3. answer gap questions by voice or typing
//                       → POST /api/tailor    (rewriter + reviewer agents, live progress)
//                       → POST /api/assess    (re-check my fit with my answers)
//   4. accept / edit / reject each rewrite, or ask for changes
//                       → POST /api/revise    (rewriter + reviewer, one bullet)
//      add or swap a job → POST /api/new-job  (job writer + reviewer)
//                       → POST /api/download  (free, builds the word file)
// =====================================================================


// ---- grab the parts of the page we use --------------------------------
function $(id) { return document.getElementById(id); }

var uploadForm = $("upload-form");
var fileInput = $("resume-file");
var uploadStatus = $("upload-status");
var jobForm = $("job-form");
var jobText = $("job-text");
var fitStatus = $("fit-status");
var fitProgressBox = $("fit-progress");
var modeBadge = $("mode-badge");

var fitSection = $("fit-section");
var fitPercent = $("fit-percent");
var fitLabel = $("fit-label");
var fitWarning = $("fit-warning");
var fitBreakdown = $("fit-breakdown");
var fitGaps = $("fit-gaps");
var fitChanges = $("fit-changes");
var fitChangeList = $("fit-change-list");
var fitChangeSummary = $("fit-change-summary");
var continueBtn = $("continue-btn");
var skipBtn = $("skip-btn");

var answersSection = $("answers-section");
var answersText = $("answers-text");
var tailorBtn = $("tailor-btn");
var recheckBtn = $("recheck-btn");
var tailorStatus = $("tailor-status");
var tailorProgressBox = $("tailor-progress");

var reviewSection = $("review-section");
var reviewSummary = $("review-summary");
var acceptAllBtn = $("accept-all-btn");
var rewriteList = $("rewrite-list");
var acceptExtrasBtn = $("accept-extras-btn");
var rewriteEmpty = $("rewrite-empty");
var extraEmpty = $("extra-empty");
var jobEmpty = $("job-empty");
var jobDetails = $("job-details");
var extraList = $("extra-list");
var downloadBtn = $("download-btn");
var downloadStatus = $("download-status");

var jobToggle = $("job-toggle");
var jobBox = $("job-box");
var jobAction = $("job-action");
var newCompany = $("new-company");
var newTitle = $("new-title");
var newDates = $("new-dates");
var newDescription = $("new-description");
var writeJobBtn = $("write-job-btn");
var jobStatus = $("job-status");
var jobProgressBox = $("job-progress");
var newJobPreview = $("new-job-preview");
var newJobReview = $("new-job-review");
var newJobBullets = $("new-job-bullets");
var addJobBtn = $("add-job-btn");
var skipJobBtn = $("skip-job-btn");
var jobFound = $("job-found");
var jobAdded = $("job-added");
var jobAddedText = $("job-added-text");
var removeJobBtn = $("remove-job-btn");


// ---- what the page remembers while you use it -------------------------
var resumeFile = null;   // the .docx you uploaded
var bullets = [];        // [{ id: 0, text: "..." }, ...] from /api/bullets
var jobs = [];           // the jobs in your work experience, from /api/bullets
var rewrites = [];       // suggestions from /api/tailor
var extras = [];         // new bullets for jobs already on the resume
var decisions = {};      // { 6: "accepted", 2: "rejected" } per bullet id
var extraNotes = [];     // details you add with "ask for changes", reused later
var lastFitPercent = null;
var lastRatings = null;  // the scores on screen, sent with a re-check so it builds on them
var jobIsAdded = false;
var jobSkipped = false;  // true after "don't add it"  // true after you click "add this job to my resume"

// friendly names for the scoring categories
var CATEGORY_NAMES = {
  technical_skills: "Technical skills",
  experience: "Experience",
  domain: "Domain / industry",
  soft_skills: "Soft skills",
  preferred_skills: "Preferred skills",
  education: "Education"
};

// same weights as lib/score.js, only used for showing them on the page
var WEIGHTS = { technical_skills: 30, experience: 25, domain: 15, soft_skills: 15, preferred_skills: 10, education: 5 };


// ---- small helpers -----------------------------------------------------

// shows a section and moves keyboard/screen reader focus to its heading
function showSection(section, heading) {
  section.hidden = false;
  $(heading).focus();
}

// turns a server reply into data, or throws its error message
function readReply(res) {
  return res.json().then(function (data) {
    if (!res.ok || data.error) throw new Error(data.error || "Something went wrong.");
    return data;
  });
}

function postJson(url, body) {
  return fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
}

// only shows in sample mode, so you know the answers are practice ones
function showMode(isSample) {
  modeBadge.hidden = !isSample;
  modeBadge.textContent = "Sample mode: practice answers, no AI";
  modeBadge.className = "mode-badge sample";
}

function setBusy(button, busy) {
  button.disabled = busy;
}

function plural(n, word) {
  return n + " " + word + (n === 1 ? "" : "s");
}

// everything you've told tailor: your answers plus any "ask for changes" notes
function allAnswers() {
  return [answersText.value.trim()].concat(extraNotes).filter(Boolean).join("\n");
}

// grows text boxes in step 4 to fit their words, so nothing is cut off
function fitBoxes() {
  reviewSection.querySelectorAll("textarea").forEach(function (t) {
    if (t.offsetParent === null) return; // skip hidden ones
    t.style.height = "auto";
    t.style.height = t.scrollHeight + 2 + "px";
  });
}

// highlights the step you're on in the side panel (1 to 5)
function setStep(n) {
  document.querySelectorAll(".tracker li").forEach(function (li) {
    var step = Number(li.dataset.step);
    li.classList.toggle("current", step === n);
    li.classList.toggle("done", step < n);
    if (step === n) li.setAttribute("aria-current", "step");
    else li.removeAttribute("aria-current");
  });
}

// makes an element with a class and text in one line
function make(tag, className, text) {
  var el = document.createElement(tag);
  if (className) el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}


// ---- progress box: spinner, current step, finished steps, timer ---------
// startProgress(box, "first message") returns { step(text), done(text), stop() }
function startProgress(box, firstMessage) {
  box.innerHTML = "";
  box.hidden = false;

  var top = make("div", "progress-top");
  var spinner = make("span", "spinner");
  spinner.setAttribute("aria-hidden", "true");
  var current = make("p", "progress-current", firstMessage);
  current.setAttribute("role", "status"); // screen readers hear each new step
  var timer = make("p", "progress-timer", "0s");
  timer.setAttribute("aria-hidden", "true"); // don't announce every second
  top.appendChild(spinner);
  top.appendChild(current);
  top.appendChild(timer);

  var list = make("ul", "progress-steps");
  box.appendChild(top);
  box.appendChild(list);

  var seconds = 0;
  var interval = setInterval(function () {
    seconds++;
    timer.textContent = seconds < 60 ? seconds + "s" : Math.floor(seconds / 60) + "m " + (seconds % 60) + "s";
  }, 1000);

  return {
    step: function (text) { current.textContent = text; },
    done: function (text) { list.appendChild(make("li", "", text)); },
    stop: function () {
      clearInterval(interval);
      box.hidden = true;
    }
  };
}


// ---- voice input (built into chrome and safari, no ai key needed) -------
// setupVoice connects a mic button to a text box. words show up live (gray)
// while you talk, and each finished sentence moves into the box.
var SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
var voices = []; // every mic on the page, so starting one stops the others

function setupVoice(button, status, live, target) {
  var voice = { stop: function () {} };
  voices.push(voice);

  if (!SpeechRecognition) {
    button.hidden = true;
    status.textContent = "Voice input works in Chrome or Safari. You can type instead.";
    return voice;
  }

  var recognition = new SpeechRecognition();
  recognition.continuous = true;     // keep listening across sentences
  recognition.interimResults = true; // send words while you're still talking
  recognition.lang = "en-US";
  var wantListening = false;         // true from "start" until you press "stop"

  recognition.onresult = function (e) {
    var words = "";
    for (var i = e.resultIndex; i < e.results.length; i++) {
      var said = e.results[i][0].transcript;
      if (e.results[i].isFinal) {
        var gap = target.value && !/\s$/.test(target.value) ? " " : "";
        target.value += gap + said.trim();
      } else {
        words += said;
      }
    }
    live.textContent = words;
  };

  // chrome stops listening after a pause. if you didn't press stop, start again.
  recognition.onend = function () {
    live.textContent = "";
    if (wantListening) {
      try { recognition.start(); return; } catch (err) { /* fall through */ }
    }
    wantListening = false;
    button.textContent = "Start talking";
    button.setAttribute("aria-pressed", "false");
    button.classList.remove("listening");
    if (status.textContent.indexOf("Listening") === 0) status.textContent = "Stopped. You can edit the text below.";
  };

  recognition.onerror = function (e) {
    if (e.error === "no-speech") return; // just a pause, keep going
    wantListening = false;
    status.textContent = (e.error === "not-allowed" || e.error === "service-not-allowed")
      ? "Microphone access was blocked. Allow it in your browser settings, or type instead."
      : "Voice input stopped. Try again, or type instead.";
  };

  voice.stop = function () {
    if (!wantListening) return;
    wantListening = false;
    recognition.stop();
  };

  button.addEventListener("click", function () {
    if (wantListening) {
      voice.stop();
      return;
    }
    voices.forEach(function (v) { v.stop(); });
    wantListening = true;
    recognition.start();
    button.textContent = "Stop";
    button.setAttribute("aria-pressed", "true");
    button.classList.add("listening");
    status.textContent = "Listening... words appear as you talk.";
  });

  return voice;
}

var answersVoice = setupVoice($("mic-btn"), $("mic-status"), $("mic-live"), answersText);
var jobVoice = setupVoice($("job-mic-btn"), $("job-mic-status"), $("job-mic-live"), newDescription);


// =====================================================================
// step 1a: upload the resume and read its bullets and jobs (free)
// =====================================================================
// read it as soon as you choose a file (no extra button)
fileInput.addEventListener("change", function () {
  uploadForm.requestSubmit();
});

// drag and drop a file onto the resume box
uploadForm.addEventListener("dragover", function (e) {
  e.preventDefault();
  uploadForm.classList.add("dragging");
});
uploadForm.addEventListener("dragleave", function () {
  uploadForm.classList.remove("dragging");
});
uploadForm.addEventListener("drop", function (e) {
  e.preventDefault();
  uploadForm.classList.remove("dragging");
  if (e.dataTransfer.files.length) {
    fileInput.files = e.dataTransfer.files;
    uploadForm.requestSubmit();
  }
});

uploadForm.addEventListener("submit", function (e) {
  e.preventDefault();
  resumeFile = fileInput.files[0];
  bullets = [];
  if (!resumeFile) return;

  uploadStatus.textContent = "Reading your resume...";
  var formData = new FormData();
  formData.append("resume", resumeFile);

  fetch("/api/bullets", { method: "POST", body: formData })
    .then(readReply)
    .then(function (data) {
      bullets = data.bullets;
      jobs = data.jobs || [];
      fillJobChoices();
      uploadForm.classList.add("loaded");
      uploadStatus.textContent = "Found " + plural(bullets.length, "bullet") + " and " + plural(jobs.length, "job") + " in " + resumeFile.name + ".";
      jobText.focus();
    })
    .catch(function (err) {
      uploadStatus.textContent = err.message;
    });
});


// =====================================================================
// step 1b: check my fit → fit assessor agent
// =====================================================================
jobForm.addEventListener("submit", function (e) {
  e.preventDefault();
  if (!resumeFile || bullets.length === 0) {
    fitStatus.textContent = "Choose your Word resume first.";
    fileInput.focus();
    return;
  }
  var submitBtn = jobForm.querySelector("button");
  setBusy(submitBtn, true);
  fitStatus.textContent = "";
  var progress = startProgress(fitProgressBox, "The Fit Assessor is reading your whole resume and the job...");

  // hide later steps in case this is a second job
  fitSection.hidden = true;
  answersSection.hidden = true;
  reviewSection.hidden = true;
  extraNotes = [];
  lastFitPercent = null;
  lastRatings = null;

  var formData = new FormData();
  formData.append("resume", resumeFile);
  formData.append("job", jobText.value);

  fetch("/api/assess", { method: "POST", body: formData })
    .then(readReply)
    .then(function (data) {
      showMode(data.sample);
      showFit(data, "");
    })
    .catch(function (err) {
      fitStatus.textContent = err.message;
    })
    .finally(function () {
      progress.stop();
      setBusy(submitBtn, false);
    });
});


// =====================================================================
// step 2: show the fit report
// =====================================================================
function showFit(data, note) {
  fitPercent.textContent = data.fit.percent + "%";
  fitLabel.textContent = data.fit.label + (note ? " · " + note : "");
  lastFitPercent = data.fit.percent;
  lastRatings = data.ratings.map(function (r) { return { category: r.category, rating: r.rating, evidence: r.evidence }; });
  showChanges(data.ratings);
  fitSection.dataset.level = data.fit.label === "Strong fit" ? "strong" : data.fit.label === "Partial fit" ? "partial" : "stretch";

  // a low score asks you to decide on purpose (this is the human gate)
  fitWarning.hidden = data.fit.label !== "Stretch";
  continueBtn.textContent = data.fit.label === "Stretch" ? "Tailor it anyway" : "Tailor my resume";

  // one row per category: name, weight, bar, evidence
  fitBreakdown.innerHTML = "";
  data.ratings.forEach(function (r) {
    var li = make("li");
    li.appendChild(make("p", "breakdown-top", CATEGORY_NAMES[r.category] + " · " + r.rating + "/100 · counts " + WEIGHTS[r.category] + "%"));

    var bar = make("div", "bar");
    var fill = make("div", "bar-fill");
    fill.style.width = Math.max(0, Math.min(100, r.rating)) + "%";
    bar.appendChild(fill);
    bar.setAttribute("aria-hidden", "true"); // the numbers above already say it
    li.appendChild(bar);
    li.appendChild(make("p", "hint", r.evidence));
    fitBreakdown.appendChild(li);
  });

  // the gap questions you'll answer in step 3
  fitGaps.innerHTML = "";
  data.gaps.forEach(function (g) {
    fitGaps.appendChild(make("li", "", g.question));
  });

  showSection(fitSection, "fit-heading");
  if (answersSection.hidden) setStep(2);
}


// after a re-check: one line per category saying what moved and why.
// raised categories go first.
function showChanges(ratings) {
  var changed = ratings.filter(function (r) { return r.before !== undefined; });
  fitChanges.hidden = changed.length === 0;
  fitChangeList.innerHTML = "";

  changed.sort(function (a, b) { return (b.rating - b.before) - (a.rating - a.before); });
  changed.forEach(function (r) {
    var diff = r.rating - r.before;
    var li = make("li", diff > 0 ? "up" : "same");
    var head = CATEGORY_NAMES[r.category] + ": " + (diff > 0 ? r.before + " → " + r.rating + " (+" + diff + ")" : "stayed at " + r.rating);
    li.appendChild(make("strong", "", head));
    li.appendChild(make("span", "", " " + (r.change_reason || "").replace(/^No change:\s*/i, "")));
    fitChangeList.appendChild(li);
  });

  var raised = changed.filter(function (r) { return r.rating > r.before; }).length;
  if (changed.length && raised === 0) {
    fitChangeList.appendChild(make("li", "same", "Your answers didn't add new evidence for this job's requirements. Try answering the gap questions more directly."));
  }
}


// one sentence on why the percent moved, e.g.
// "Your fit went from 64% to 67% because Technical skills went up 10 points (worth 30% of the score)."
function explainPercent(before, data) {
  var after = data.fit.percent;
  var raised = data.ratings.filter(function (r) { return r.before !== undefined && r.rating > r.before; });
  var reasons = raised.map(function (r) {
    return CATEGORY_NAMES[r.category] + " went up " + (r.rating - r.before) + " points (worth " + WEIGHTS[r.category] + "% of the score)";
  });

  if (after === before) {
    fitChangeSummary.textContent = "Your fit stayed at " + after + "%" + (reasons.length ? ". " + reasons.join(", ") + ", but not enough to move the total." : " because your answers didn't add new evidence for what this job asks for.");
  } else {
    fitChangeSummary.textContent = "Your fit went from " + before + "% to " + after + "% because " + reasons.join(", and ") + ".";
  }
}


// the human gate: you choose to go ahead or skip
// moves you to step 3 with a smooth scroll and a quick highlight,
// so it's clear something happened (even if step 3 was already open)
continueBtn.addEventListener("click", function () {
  answersSection.hidden = false;
  answersSection.scrollIntoView({ behavior: "smooth", block: "start" });
  $("answers-heading").focus({ preventScroll: true });
  answersSection.classList.remove("flash");
  void answersSection.offsetWidth; // restarts the highlight if you click twice
  answersSection.classList.add("flash");
  tailorStatus.textContent = answersText.value.trim()
    ? "Your answers are saved here. Add more if you like, then click Write my rewrites."
    : "";
  setStep(3);
});

skipBtn.addEventListener("click", function () {
  fitSection.hidden = true;
  answersSection.hidden = true;
  reviewSection.hidden = true;
  jobText.value = "";
  fitStatus.textContent = "Skipped. Paste another job description to check your fit.";
  setStep(1);
  jobText.focus();
});


// =====================================================================
// step 3a: re-check my fit with my answers → fit assessor agent again
// =====================================================================
recheckBtn.addEventListener("click", function () {
  if (!allAnswers()) {
    tailorStatus.textContent = "Add an answer first, then re-check your fit.";
    return;
  }
  answersVoice.stop();
  setBusy(recheckBtn, true);
  tailorStatus.textContent = "";
  var before = lastFitPercent;
  var progress = startProgress(tailorProgressBox, "The Fit Assessor is re-scoring you with your answers...");

  var formData = new FormData();
  formData.append("resume", resumeFile);
  formData.append("job", jobText.value);
  formData.append("answers", allAnswers());
  if (lastRatings) formData.append("previous", JSON.stringify(lastRatings));

  fetch("/api/assess", { method: "POST", body: formData })
    .then(readReply)
    .then(function (data) {
      var note = before === null ? "updated with your answers" : "was " + before + "% before your answers";
      showFit(data, note);
      if (before !== null) explainPercent(before, data);
      answersSection.hidden = false; // keep step 3 open below the new score
    })
    .catch(function (err) {
      tailorStatus.textContent = err.message;
    })
    .finally(function () {
      progress.stop();
      setBusy(recheckBtn, false);
    });
});


// =====================================================================
// step 3b: write my rewrites → rewriter + reviewer agents (live progress)
// =====================================================================

// reads the server's streamed reply one line at a time.
// each line is one json event, e.g. { type: "step", step: "reviewer", round: 1 }
function readStream(res, onEvent) {
  var reader = res.body.getReader();
  var decoder = new TextDecoder();
  var buffer = "";

  function pump() {
    return reader.read().then(function (chunk) {
      if (chunk.done) {
        if (buffer.trim()) onEvent(JSON.parse(buffer));
        return;
      }
      buffer += decoder.decode(chunk.value, { stream: true });
      var lines = buffer.split("\n");
      buffer = lines.pop(); // keep any half-finished line for next time
      lines.forEach(function (line) {
        if (line.trim()) onEvent(JSON.parse(line));
      });
      return pump();
    });
  }
  return pump();
}

tailorBtn.addEventListener("click", function () {
  answersVoice.stop();
  setBusy(tailorBtn, true);
  tailorStatus.textContent = "";
  reviewSection.hidden = true;
  var progress = startProgress(tailorProgressBox, "Starting the Rewriter...");
  var finalResult = null;

  postJson("/api/tailor", { bullets: bullets, jobs: jobs, job: jobText.value, answers: allAnswers() })
    .then(function (res) {
      if (!res.ok) return readReply(res); // a normal error reply, not a stream
      return readStream(res, function (event) {
        if (event.type === "step") {
          if (event.step === "rewriter-start") progress.step("Round " + event.round + ": the Rewriter is drafting new bullets...");
          if (event.step === "rewriter") progress.done("Round " + event.round + ": Rewriter drafted " + plural(event.count, "bullet"));
          if (event.step === "reviewer-start") progress.step("Round " + event.round + ": the Reviewer is fact-checking every claim...");
          if (event.step === "reviewer") {
            progress.done(event.approved
              ? "Round " + event.round + ": Reviewer approved everything"
              : "Round " + event.round + ": Reviewer sent back " + event.count + " to fix");
          }
          if (event.step === "job-writer-start") progress.step("Found a new job in your answers. The Job Writer is drafting its bullets...");
          if (event.step === "job-writer") progress.done("Job Writer drafted " + plural(event.count, "bullet") + " for the new job");
        } else if (event.type === "done") {
          finalResult = event.result;
        } else if (event.type === "error") {
          throw new Error(event.error);
        }
      });
    })
    .then(function () {
      if (!finalResult) throw new Error("The rewrite didn't finish. Try again.");
      showMode(finalResult.sample);
      showRewrites(finalResult);
    })
    .catch(function (err) {
      tailorStatus.textContent = err.message;
    })
    .finally(function () {
      progress.stop();
      setBusy(tailorBtn, false);
    });
});


// =====================================================================
// step 4: review the rewrites
// =====================================================================

// what the reviewer said about each bullet across all rounds:
// { 6: ["the first draft added '40%'..."], ... }
function issuesById(history) {
  var map = {};
  history.forEach(function (h) {
    h.problems.forEach(function (p) {
      if (!map[p.id]) map[p.id] = [];
      map[p.id].push(p.issue);
    });
  });
  return map;
}

// the reviewer's result for one bullet: still flagged, fixed, or passed
function reviewStatus(id, issues, stillFlagged) {
  if (stillFlagged[id]) return { kind: "flag", text: stillFlagged[id] };
  if (issues[id]) return { kind: "fixed", text: issues[id].join(" ") };
  return { kind: "passed" };
}

function showRewrites(data) {
  rewrites = data.rewrites;
  extras = data.extraBullets || [];
  decisions = {};

  var issues = issuesById(data.history);
  var stillFlagged = {};
  if (!data.approved) {
    data.problems.forEach(function (p) { stillFlagged[p.id] = p.issue; });
  }

  // one plain summary line at the top
  var fixed = rewrites.filter(function (r) { return issues[r.id] && !stillFlagged[r.id]; }).length;
  var flagged = rewrites.filter(function (r) { return stillFlagged[r.id]; }).length;
  var summary = plural(rewrites.length, "rewrite");
  summary += fixed ? " · the Reviewer caught and fixed " + fixed : " · all passed the Reviewer's check";
  if (flagged) summary += " · " + flagged + " still need" + (flagged === 1 ? "s" : "") + " your eye";
  reviewSummary.textContent = summary;

  rewriteList.innerHTML = "";
  rewrites.forEach(function (r) {
    rewriteList.appendChild(buildCard(r, reviewStatus(r.id, issues, stillFlagged)));
  });

  rewriteEmpty.hidden = rewrites.length > 0;
  showExtras(extras, issues, stillFlagged);

  // start the job column fresh
  jobSkipped = false;
  newJobPreview.hidden = true;
  jobDetails.hidden = true;
  jobBox.hidden = true;
  jobToggle.setAttribute("aria-expanded", "false");
  setJobAdded(false);
  showNewRole(data.newRoles || []);
  updateColumns();
  downloadStatus.textContent = "";
  showSection(reviewSection, "review-heading");
  setStep(4);
  fitBoxes();
}

// keep boxes fitted while you type
reviewSection.addEventListener("input", function (e) {
  if (e.target.tagName === "TEXTAREA") {
    e.target.style.height = "auto";
    e.target.style.height = e.target.scrollHeight + 2 + "px";
  }
});


// the reviewer's result for one bullet, shown right on its card as a small tag.
// kinds: "flag" (still a concern, with a fix button), "fixed", "passed", "revised"
function renderReview(spot, status, onFix, name) {
  spot.innerHTML = "";
  var line = make("p", "review" + (status.kind === "flag" ? " flag" : ""));
  var tags = { flag: "Needs your eye", fixed: "Reviewer fixed it", revised: "Revised and re-checked", passed: "Passed review" };
  line.appendChild(make("span", "tag " + status.kind, tags[status.kind]));
  if (status.kind === "flag") line.appendChild(make("span", "", " " + status.text));
  if (status.kind === "fixed") line.appendChild(make("span", "", " First draft: " + status.text));
  spot.appendChild(line);

  if (status.kind === "flag" && onFix) {
    var fixBtn = make("button", "secondary small", "Fix this for me");
    fixBtn.type = "button";
    fixBtn.setAttribute("aria-label", "Fix the Reviewer's concern for: " + name);
    fixBtn.addEventListener("click", function () { onFix(status.text); });
    spot.appendChild(fixBtn);
  }
}


// one card per rewrite: original, editable rewrite, why, review result, ask for changes, accept/reject
function buildCard(r, status) {
  var original = bullets.find(function (b) { return b.id === r.id; });
  var shortName = original ? original.text.slice(0, 60) : "bullet";
  var li = make("li", "rewrite");

  var boxLabel = make("label", "small-label", "Suggested");
  boxLabel.setAttribute("for", "rewrite-" + r.id);
  var box = make("textarea");
  box.id = "rewrite-" + r.id;
  box.rows = 3;
  box.value = r.rewrite;
  var why = make("p", "hint", "Why: " + r.reason);
  var reviewSpot = make("div");

  // ---- ask for changes (the link sits next to accept / reject) ----
  var toggle = make("button", "link-btn", "Ask for changes");
  toggle.type = "button";
  toggle.setAttribute("aria-expanded", "false");
  toggle.setAttribute("aria-controls", "revise-box-" + r.id);

  var reviseBox = make("div", "revise-box");
  reviseBox.id = "revise-box-" + r.id;
  reviseBox.hidden = true;
  var noteLabel = make("label", "", "What should change? Correct anything Tailor got wrong or add details.");
  noteLabel.setAttribute("for", "note-" + r.id);
  var note = make("textarea");
  note.id = "note-" + r.id;
  note.rows = 2;
  note.placeholder = "e.g. I did lead this team, I was the product owner";
  var reviseBtn = make("button", "", "Revise this bullet");
  reviseBtn.type = "button";
  var reviseStatus = make("p", "status");
  reviseStatus.setAttribute("role", "status");
  reviseBox.appendChild(noteLabel);
  reviseBox.appendChild(note);
  reviseBox.appendChild(reviseBtn);
  reviseBox.appendChild(reviseStatus);

  function openRevise() {
    reviseBox.hidden = false;
    toggle.setAttribute("aria-expanded", "true");
  }

  toggle.addEventListener("click", function () {
    if (reviseBox.hidden) {
      openRevise();
      note.focus();
    } else {
      reviseBox.hidden = true;
      toggle.setAttribute("aria-expanded", "false");
    }
  });

  // sends your note to /api/revise and updates this card with the result
  function runRevise(noteText) {
    if (!noteText.trim()) {
      reviseStatus.textContent = "Tell Tailor what to change first.";
      return;
    }
    openRevise();
    setBusy(reviseBtn, true);
    li.classList.add("working");
    reviseStatus.textContent = "Revising: the Rewriter is redrafting and the Reviewer is checking it...";

    postJson("/api/revise", { bullet: original, current: box.value, note: noteText, job: jobText.value, answers: allAnswers() })
      .then(readReply)
      .then(function (data) {
        box.value = data.rewrite;
        fitBoxes();
        why.textContent = "Why: " + data.reason;
        extraNotes.push("About the bullet \"" + shortName + "...\": " + noteText);
        renderReview(reviewSpot, data.approved ? { kind: "revised" } : { kind: "flag", text: data.problems.map(function (p) { return p.issue; }).join(" ") }, runRevise, shortName);
        note.value = "";
        reviseStatus.textContent = data.approved ? "Done." : "Revised, but the Reviewer still has a concern (see above).";
        box.focus();
      })
      .catch(function (err) {
        reviseStatus.textContent = err.message;
      })
      .finally(function () {
        setBusy(reviseBtn, false);
        li.classList.remove("working");
      });
  }

  reviseBtn.addEventListener("click", function () { runRevise(note.value); });
  renderReview(reviewSpot, status, function (text) { runRevise("Fix the Reviewer's concern: " + text); }, shortName);

  li.dataset.id = r.id;
  var choices = acceptReject(r.id, li, "rewrite for: " + shortName);

  choices.appendChild(toggle); // "ask for changes" sits on the same row as accept / reject

  li.appendChild(make("p", "small-label", "Now"));
  li.appendChild(make("p", "original", original ? original.text : ""));
  li.appendChild(boxLabel);
  li.appendChild(box);
  li.appendChild(reviewSpot);
  li.appendChild(why);
  li.appendChild(choices);
  li.appendChild(reviseBox);
  return li;
}

// accept / reject buttons for one card. aria-pressed tells screen readers which is chosen.
function acceptReject(id, li, name) {
  var choices = make("div", "choices");
  var acceptBtn = make("button", "secondary", "Accept");
  acceptBtn.type = "button";
  acceptBtn.setAttribute("aria-pressed", "false");
  acceptBtn.setAttribute("aria-label", "Accept " + name);
  var rejectBtn = make("button", "secondary", "Reject");
  rejectBtn.type = "button";
  rejectBtn.setAttribute("aria-pressed", "false");
  rejectBtn.setAttribute("aria-label", "Reject " + name);
  // after choosing, focus moves to the undo button, since the card shrinks
  acceptBtn.addEventListener("click", function () { decide(id, "accepted", li, acceptBtn, rejectBtn); li.querySelector(".decided-line button").focus(); });
  rejectBtn.addEventListener("click", function () { decide(id, "rejected", li, acceptBtn, rejectBtn); li.querySelector(".decided-line button").focus(); });
  choices.appendChild(acceptBtn);
  choices.appendChild(rejectBtn);
  return choices;
}

// records your choice. the card shrinks to one line with an undo button,
// so the column gets shorter as you go.
function decide(id, choice, li, acceptBtn, rejectBtn) {
  decisions[id] = choice;
  li.classList.remove("accepted", "rejected");
  li.classList.add(choice, "decided");
  acceptBtn.setAttribute("aria-pressed", choice === "accepted" ? "true" : "false");
  rejectBtn.setAttribute("aria-pressed", choice === "rejected" ? "true" : "false");

  var line = li.querySelector(".decided-line");
  if (!line) {
    line = make("div", "decided-line");
    li.appendChild(line);
  }
  line.innerHTML = "";
  var text = li.querySelector("textarea").value;
  line.appendChild(make("span", "tag " + (choice === "accepted" ? "passed" : "rejected"), choice === "accepted" ? "Accepted" : "Rejected"));
  line.appendChild(make("span", "decided-text", text));
  var undo = make("button", "link-btn", "Undo");
  undo.type = "button";
  undo.setAttribute("aria-label", "Undo: " + text.slice(0, 50));
  undo.addEventListener("click", function () {
    delete decisions[id];
    li.classList.remove("accepted", "rejected", "decided");
    acceptBtn.setAttribute("aria-pressed", "false");
    rejectBtn.setAttribute("aria-pressed", "false");
    updateColumns();
    acceptBtn.focus();
  });
  line.appendChild(undo);
  updateColumns();
}

// "accept all" for one column
function acceptAllIn(list) {
  list.querySelectorAll(".rewrite").forEach(function (li) {
    var buttons = li.querySelectorAll(":scope > .choices button");
    decide(Number(li.dataset.id), "accepted", li, buttons[0], buttons[1]);
  });
}

acceptAllBtn.addEventListener("click", function () { acceptAllIn(rewriteList); });
acceptExtrasBtn.addEventListener("click", function () { acceptAllIn(extraList); });


// each column shows how much is left, and grays out once it's all decided
function updateColumns() {
  function decided(list) {
    return list.filter(function (r) { return decisions[r.id]; }).length;
  }
  function mark(colId, countId, done, text) {
    $(colId).classList.toggle("done", done);
    $(countId).textContent = text;
  }

  var d1 = decided(rewrites);
  mark("col-rewrites", "col1-count", d1 === rewrites.length, !rewrites.length ? "None" : d1 === rewrites.length ? "Done" : d1 + " of " + rewrites.length + " decided");
  acceptAllBtn.hidden = rewrites.length === 0;

  var d2 = decided(extras);
  mark("col-extras", "col2-count", d2 === extras.length, !extras.length ? "None" : d2 === extras.length ? "Done" : d2 + " of " + extras.length + " decided");
  acceptExtrasBtn.hidden = extras.length === 0;

  var jobState = jobIsAdded ? "Added" : jobSkipped ? "Skipped" : !newJobPreview.hidden ? "Waiting on you" : "None";
  mark("col-job", "col3-count", jobState !== "Waiting on you", jobState);
}


// =====================================================================
// step 4b: new bullets for jobs already on your resume
// =====================================================================
function jobName(id) {
  var j = jobs.find(function (x) { return x.id === id; });
  return j ? j.title + ", " + j.company.split(",")[0].trim() : "a job on your resume";
}

function showExtras(extras, issues, stillFlagged) {
  extraList.innerHTML = "";
  extraEmpty.hidden = extras.length > 0;

  extras.forEach(function (x) {
    var li = make("li", "rewrite");
    li.dataset.id = x.id;
    li.dataset.jobId = x.job_id;
    li.appendChild(make("p", "small-label", "New bullet for " + jobName(x.job_id)));

    var box = make("textarea");
    box.id = "rewrite-" + x.id;
    box.rows = 2;
    box.value = x.rewrite;
    box.setAttribute("aria-label", "New bullet for " + jobName(x.job_id));
    li.appendChild(box);

    var spot = make("div");
    renderReview(spot, reviewStatus(x.id, issues, stillFlagged), null, "new bullet");
    li.appendChild(spot);
    li.appendChild(make("p", "hint", "Why: " + x.reason));
    li.appendChild(acceptReject(x.id, li, "new bullet for " + jobName(x.job_id)));
    extraList.appendChild(li);
  });
}


// =====================================================================
// step 4c: add or swap a job → job writer + reviewer agents
// =====================================================================

// a job tailor found in your answers that isn't on your resume.
// all its bullets go together into the "new job" panel, ready to add.
function showNewRole(roles) {
  jobFound.hidden = true;
  jobEmpty.hidden = roles.length > 0;
  jobStatus.textContent = "";
  if (roles.length === 0) return;
  var role = roles[0];

  newCompany.value = role.company;
  newTitle.value = role.title;
  newDates.value = role.dates;
  jobDetails.hidden = false;
  showJobBullets(role.bullets.map(function (b) { return b.rewrite; }));
  showJobReview(role.approved !== false, role.problems || []);

  var missing = [];
  if (!role.company) missing.push("company");
  if (!role.title) missing.push("title");
  if (!role.dates) missing.push("dates");
  jobFound.textContent = "Found in your answers" + (role.company ? ": " + role.company.split(",")[0] : "") + ". " +
    (missing.length ? "Fill in the " + missing.join(", ") + ", then add it or skip it." : "Check the details, then add it or skip it.") +
    (roles.length > 1 ? " Tailor also found " + roles.slice(1).map(function (r) { return r.company || "another job"; }).join(", ") + "; add it next with \"Add or swap a job yourself\"." : "");
  jobFound.hidden = false;
}

// the reviewer's result for the new job's bullets
function showJobReview(approved, problems) {
  renderReview(newJobReview, approved ? { kind: "passed" } : { kind: "flag", text: problems.map(function (p) { return p.issue; }).join(" ") }, null, "new job");
}

// one editable bullet in the new job, with a remove button
function addJobBullet(text) {
  var li = make("li");
  var box = make("textarea", "new-job-bullet");
  box.rows = 2;
  box.value = text;
  var remove = make("button", "link-btn small-link", "Remove");
  remove.type = "button";
  remove.addEventListener("click", function () {
    li.remove();
    numberJobBullets();
    addBulletBtn.focus();
  });
  li.appendChild(box);
  li.appendChild(remove);
  newJobBullets.appendChild(li);
  numberJobBullets();
  return box;
}

// keeps the screen reader labels in order after adding or removing
function numberJobBullets() {
  newJobBullets.querySelectorAll("li").forEach(function (li, i) {
    li.querySelector("textarea").setAttribute("aria-label", "New job bullet " + (i + 1));
    li.querySelector("button").setAttribute("aria-label", "Remove bullet " + (i + 1));
  });
}

// shows editable bullets in the new job preview
function showJobBullets(texts) {
  newJobBullets.innerHTML = "";
  texts.forEach(function (text) { addJobBullet(text); });
  jobSkipped = false;
  setJobAdded(false);
  newJobPreview.hidden = false;
  updateColumns();
  fitBoxes();
}

// fills the "what do you want to do?" dropdown from your jobs
function fillJobChoices() {
  jobAction.innerHTML = "";
  var addGroup = document.createElement("optgroup");
  addGroup.label = "Add a new job";
  var swapGroup = document.createElement("optgroup");
  swapGroup.label = "Swap out a job";

  jobs.forEach(function (j) {
    // one "add after" choice per company
    if (j.hasCompany) {
      var add = make("option", "", "Add after " + j.company.split(",")[0].trim());
      add.value = "add:" + j.id;
      addGroup.appendChild(add);
    }
    var swap = make("option", "", "Swap out: " + j.title + " (" + j.company.split(",")[0].trim() + ")");
    swap.value = "replace:" + j.id;
    swapGroup.appendChild(swap);
  });

  jobAction.appendChild(addGroup);
  jobAction.appendChild(swapGroup);
}

var addBulletBtn = $("add-bullet-btn");
var moreContextBtn = $("more-context-btn");

addBulletBtn.addEventListener("click", function () {
  var box = addJobBullet("");
  box.focus();
});

// opens the details box with the current bullets in it, so you can add
// what tailor missed and have the job writer redo them
moreContextBtn.addEventListener("click", function () {
  jobBox.hidden = false;
  jobToggle.setAttribute("aria-expanded", "true");
  if (!newDescription.value.trim()) {
    var current = [];
    newJobBullets.querySelectorAll("textarea").forEach(function (t) {
      if (t.value.trim()) current.push(t.value.trim());
    });
    newDescription.value = current.join("\n") + "\n";
  }
  $("description-label").textContent = "Add anything Tailor missed: tools, results, team size, what you owned";
  writeJobBtn.textContent = "Rewrite the bullets with my details";
  jobBox.scrollIntoView({ behavior: "smooth", block: "center" });
  newDescription.focus({ preventScroll: true });
  newDescription.setSelectionRange(newDescription.value.length, newDescription.value.length);
});

function openJobPanel() {
  jobBox.hidden = false;
  jobDetails.hidden = false;
  jobEmpty.hidden = true;
  jobToggle.setAttribute("aria-expanded", "true");
}

jobToggle.addEventListener("click", function () {
  if (jobBox.hidden) {
    openJobPanel();
    newCompany.focus();
  } else {
    jobBox.hidden = true;
    jobToggle.setAttribute("aria-expanded", "false");
  }
});

writeJobBtn.addEventListener("click", function () {
  if (!newCompany.value.trim() || !newTitle.value.trim() || !newDescription.value.trim()) {
    jobStatus.textContent = "Fill in the company, title and what you did.";
    return;
  }
  jobVoice.stop();
  setBusy(writeJobBtn, true);
  jobStatus.textContent = "";
  newJobPreview.hidden = true;
  setJobAdded(false);
  var progress = startProgress(jobProgressBox, "The Job Writer is drafting bullets, then the Reviewer checks them...");

  postJson("/api/new-job", {
    company: newCompany.value,
    title: newTitle.value,
    dates: newDates.value,
    description: newDescription.value,
    job: jobText.value,
    bullets: bullets.slice(0, 4) // style examples
  })
    .then(readReply)
    .then(function (data) {
      showJobBullets(data.bullets.map(function (b) { return b.text; }));
      showJobReview(data.approved, data.problems);
      jobStatus.textContent = "Check the bullets, then click Add this job.";
    })
    .catch(function (err) {
      jobStatus.textContent = err.message;
    })
    .finally(function () {
      progress.stop();
      setBusy(writeJobBtn, false);
    });
});

// "add this job to my resume": confirms it and shows where it will go
function setJobAdded(added) {
  jobIsAdded = added;
  jobAdded.hidden = !added;
  addJobBtn.parentNode.hidden = added; // the add / don't add buttons
  if (added) {
    var where = jobAction.options[jobAction.selectedIndex].textContent;
    var place = jobAction.value.indexOf("add") === 0 ? where.replace("Add after", "after") : "in place of " + where.replace("Swap out: ", "");
    jobAddedText.textContent = "Added: " + newTitle.value.trim() + ", " + newCompany.value.trim() + ". It goes " + place + " and will be in your download.";
  }
  if (rewrites) updateColumns();
}

addJobBtn.addEventListener("click", function () {
  if (!jobForDownload(true)) {
    jobStatus.textContent = "Add at least one bullet first.";
    return;
  }
  setJobAdded(true);
  jobStatus.textContent = "";
  removeJobBtn.focus();
});

skipJobBtn.addEventListener("click", function () {
  newJobPreview.hidden = true;
  setJobAdded(false);
  jobFound.hidden = true;
  jobSkipped = true;
  updateColumns();
  jobStatus.textContent = "Skipped. This job won't be added.";
  jobToggle.focus();
});

removeJobBtn.addEventListener("click", function () {
  setJobAdded(false);
  jobStatus.textContent = "Removed. It won't be in your download.";
  addJobBtn.focus();
});

// changing where the job goes updates the message
jobAction.addEventListener("change", function () {
  if (jobIsAdded) setJobAdded(true);
});

// the job to send with the download, or null
function jobForDownload(ignoreAdded) {
  if (newJobPreview.hidden || (!jobIsAdded && !ignoreAdded)) return null;
  var lines = [];
  newJobBullets.querySelectorAll("textarea").forEach(function (t) {
    if (t.value.trim()) lines.push(t.value.trim());
  });
  if (lines.length === 0) return null;
  var parts = jobAction.value.split(":");
  return {
    action: parts[0],
    entryId: Number(parts[1]),
    company: newCompany.value.trim(),
    title: newTitle.value.trim(),
    dates: newDates.value.trim(),
    bullets: lines
  };
}


// =====================================================================
// step 4d: download → builds the word file (free)
// =====================================================================
downloadBtn.addEventListener("click", function () {
  var edits = {};
  rewrites.forEach(function (r) {
    if (decisions[r.id] === "accepted") {
      edits[r.id] = $("rewrite-" + r.id).value;
    }
  });
  var job = jobForDownload();

  // accepted new bullets for jobs already on the resume
  var extraBullets = [];
  extras.forEach(function (x) {
    if (decisions[x.id] === "accepted") {
      extraBullets.push({ jobId: x.job_id, text: $("rewrite-" + x.id).value });
    }
  });

  var count = Object.keys(edits).length;
  if (count === 0 && !job && extraBullets.length === 0) {
    downloadStatus.textContent = "Accept at least one rewrite, or add a job, first.";
    return;
  }

  downloadStatus.textContent = "Building your resume...";
  var formData = new FormData();
  formData.append("resume", resumeFile);
  formData.append("edits", JSON.stringify(edits));
  if (job) formData.append("job", JSON.stringify(job));
  if (extraBullets.length) formData.append("extras", JSON.stringify(extraBullets));

  fetch("/api/download", { method: "POST", body: formData })
    .then(function (res) {
      if (!res.ok) throw new Error();
      return res.blob();
    })
    .then(function (blob) {
      var link = document.createElement("a");
      link.href = URL.createObjectURL(blob);
      link.download = "Tailored Resume.docx";
      link.click();
      URL.revokeObjectURL(link.href);
      var what = plural(count, "rewrite") + (extraBullets.length ? ", " + plural(extraBullets.length, "new bullet") : "") + (job ? " and the " + (job.action === "add" ? "new" : "swapped") + " job" : "");
      setStep(5);
      downloadStatus.textContent = "Downloaded with " + what + ". Open it in Word, then File → Save as PDF if you need a PDF.";
      if (!job && !newJobPreview.hidden) downloadStatus.textContent += " Your new job isn't in it: click Add this job to my resume, then download again.";
    })
    .catch(function () {
      downloadStatus.textContent = "Couldn't build the resume. Try again.";
    });
});

// start on step 1
setStep(1);
