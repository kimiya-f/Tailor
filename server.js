// =====================================================================
// server.js: the backend for tailor
// =====================================================================
// this file runs on the computer (in the terminal), not in the browser.
// start it with: npm start
//
// it does two jobs:
//   1. hands the browser the page files in the public/ folder
//      (index.html, css/style.css, js/main.js)
//   2. answers requests from the page at six addresses ("routes"):
//        POST /api/bullets   the page sends a .docx, we send back its bullets
//        POST /api/assess    fit assessor agent: resume + job → fit score + gap questions
//        POST /api/tailor    rewriter + reviewer agents: bullets + job + your answers → rewrites
//        POST /api/revise    same two agents, for one bullet you asked to change
//        POST /api/new-job   job writer + reviewer agents: bullets for a job you're adding
//        POST /api/download  the page sends the .docx + accepted rewrites,
//                            we send back a new .docx
//
// only /api/assess, /api/tailor, /api/revise and /api/new-job use the ai (through lib/pipeline.js).
// =====================================================================


// ---- tools we're using -----------------------------------------------
// express: a small library that makes it easy to answer web requests
// multer: lets express receive uploaded files
// docx: our own file (lib/docx.js) that reads and edits word files
var express = require("express");
var multer = require("multer");
var docx = require("./lib/docx");
var pipeline = require("./lib/pipeline"); // runs the agents
var ai = require("./lib/ai");             // tells us real ai or sample mode


// ---- setup -------------------------------------------------------------
// app is our server. we attach routes to it below.
var app = express();

// keep uploaded files in memory (not saved to disk) and cap them at 5 MB.
// the file shows up in each route as req.file.buffer (the raw bytes).
var upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5 * 1024 * 1024 } });

// which port to run on. locally it's 3000, so the address is localhost:3000.
// hosting services like vercel set their own PORT, so we use that if it exists.
var PORT = process.env.PORT || 3000;

// serve everything in public/ as-is. this is how the browser gets index.html,
// the css and the js when you visit http://localhost:3000
app.use(express.static("public"));

// lets routes read json the page sends (used by /api/tailor)
app.use(express.json({ limit: "1mb" }));


// ---- shared check ------------------------------------------------------
// both routes need a .docx file, so the check lives in one place.
// returns true if the file is ok. if not, it sends an error back and returns false.
function checkFile(req, res) {
  if (!req.file) {
    res.status(400).json({ error: "Choose a resume file first." });
    return false;
  }
  if (!req.file.originalname.toLowerCase().endsWith(".docx")) {
    res.status(400).json({ error: "Please upload a Word .docx file. Older .doc files can be saved as .docx in Word." });
    return false;
  }
  return true;
}


// ---- route 1: read the bullets ----------------------------------------
// called by main.js when you click "read my resume".
// upload.single("resume") pulls out the file the page sent under the name "resume".
// "async" lets us "await" slow work (like unzipping) without freezing the server.
app.post("/api/bullets", upload.single("resume"), async function (req, res) {
  if (!checkFile(req, res)) return;
  try {
    // lib/docx.js does the real work and returns a list like
    // [{ id: 0, text: "Scoped and prioritized..." }, { id: 1, text: "..." }]
    var bullets = await docx.extractBullets(req.file.buffer);
    // the jobs in "work experience", for the add / swap a job feature
    var jobs = await docx.listJobs(req.file.buffer);

    // console.log prints in the terminal, handy for seeing what's happening
    console.log("read " + bullets.length + " bullets and " + jobs.length + " jobs from " + req.file.originalname);

    // send both lists back to the page as json
    res.json({ bullets: bullets, jobs: jobs });
  } catch (err) {
    console.error(err);
    res.status(400).json({ error: "Couldn't read that file. Is it a Word .docx?" });
  }
});


// ---- route 2: build the new resume ------------------------------------
// called by main.js when you click "download tailored resume".
// the page sends two things: the original file, and "edits", the bullets you
// changed, as text like {"3": "new wording for bullet 3"}
app.post("/api/download", upload.single("resume"), async function (req, res) {
  if (!checkFile(req, res)) return;
  try {
    // turn the edits text back into a javascript object
    var edits = JSON.parse(req.body.edits || "{}");
    // optional: a job to add or swap in, { action, entryId, company, title, dates, bullets }
    var job = req.body.job ? JSON.parse(req.body.job) : null;
    // optional: new bullets for jobs already on the resume, [{ jobId, text }]
    var extras = req.body.extras ? JSON.parse(req.body.extras) : [];

    // lib/docx.js swaps the words in those bullets (and adds the job) and returns the new file
    var newFile = await docx.buildResume(req.file.buffer, edits, job, extras);
    console.log("built tailored resume with " + Object.keys(edits).length + " changed bullets" + (job ? " and a job (" + job.action + ")" : ""));

    // tell the browser this is a word file to download, then send it
    res.set("Content-Type", "application/vnd.openxmlformats-officedocument.wordprocessingml.document");
    res.set("Content-Disposition", 'attachment; filename="Tailored Resume.docx"');
    res.send(newFile);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Couldn't build the new resume." });
  }
});


// ---- route 3: fit assessor agent --------------------------------------
// called by main.js when you click "check my fit".
// the page sends the resume file and the job description text,
// and optionally your answers (for "re-check my fit with my answers").
// we send the WHOLE resume (titles, dates, degrees, skills) to the agent,
// then lib/score.js turns its ratings into the fit percent.
app.post("/api/assess", upload.single("resume"), async function (req, res) {
  if (!checkFile(req, res)) return;
  var job = (req.body.job || "").trim();
  if (!job) {
    res.status(400).json({ error: "Paste the job description first." });
    return;
  }
  try {
    var resumeText = await docx.extractFullText(req.file.buffer);
    var answers = (req.body.answers || "").trim();
    // on a re-check, the page also sends your first ratings so the agent builds on them
    var previous = req.body.previous ? JSON.parse(req.body.previous) : null;
    var result = await pipeline.assess(resumeText, job, answers, previous);
    console.log("fit check: " + result.fit.percent + "% " + result.fit.label + (ai.hasKey() ? "" : " (sample)"));
    result.sample = !ai.hasKey(); // lets the page show "sample mode"
    res.json(result);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "The fit check didn't work. Try again in a moment." });
  }
});


// ---- route 4: rewriter + reviewer agents --------------------------------
// called by main.js when you click "write my rewrites".
// the page sends json: { bullets: [...], job: "...", answers: "what you said" }
// lib/pipeline.js runs the rewriter <-> reviewer loop (up to 3 rounds).
//
// this route STREAMS its answer: it sends one line of json each time an agent
// starts or finishes, so the page can show live progress while it waits.
// the last line is { type: "done", result: {...} }.
app.post("/api/tailor", async function (req, res) {
  var bullets = req.body.bullets;
  var job = (req.body.job || "").trim();
  var answers = (req.body.answers || "").trim();
  var jobs = Array.isArray(req.body.jobs) ? req.body.jobs : [];

  if (!Array.isArray(bullets) || bullets.length === 0 || !job) {
    res.status(400).json({ error: "Missing your resume bullets or the job description." });
    return;
  }

  res.set("Content-Type", "application/x-ndjson"); // "newline-delimited json"
  function send(obj) {
    res.write(JSON.stringify(obj) + "\n");
  }

  try {
    var result = await pipeline.tailor(bullets, job, answers, function (step, round, output) {
      var info = { type: "step", step: step, round: round };
      if (step === "rewriter") info.count = output.rewrites.length;
      if (step === "job-writer") info.count = output.bullets.length;
      if (step === "reviewer") {
        info.approved = output.approved;
        info.count = output.problems.length;
      }
      send(info);
    }, jobs);
    console.log("tailored: " + result.rewrites.length + " rewrites after " + result.history.length + " round(s)" + (ai.hasKey() ? "" : " (sample)"));
    result.sample = !ai.hasKey();
    send({ type: "done", result: result });
  } catch (err) {
    console.error(err);
    send({ type: "error", error: "The rewrite didn't work. Try again in a moment." });
  }
  res.end();
});


// ---- route 5: revise one bullet -----------------------------------------
// called when you use "ask for changes" on a rewrite card.
// the page sends json: { bullet: {id, text}, current: "the draft", note: "what to change",
//                        job: "...", answers: "..." }
app.post("/api/revise", async function (req, res) {
  var bullet = req.body.bullet;
  var current = (req.body.current || "").trim();
  var note = (req.body.note || "").trim();
  var job = (req.body.job || "").trim();
  var answers = (req.body.answers || "").trim();

  if (!bullet || typeof bullet.text !== "string" || !note || !job) {
    res.status(400).json({ error: "Tell Tailor what to change first." });
    return;
  }
  try {
    var result = await pipeline.revise(bullet, job, answers, current || bullet.text, note);
    console.log("revised bullet " + bullet.id + (result.approved ? " (approved)" : " (still flagged)") + (ai.hasKey() ? "" : " (sample)"));
    res.json(result);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "The revision didn't work. Try again in a moment." });
  }
});


// ---- route 6: write bullets for a job you're adding --------------------
// called by "write bullets for this job" in the add / swap a job panel.
// the page sends json: { company, title, dates, description, job, bullets }
// (bullets = a few of your existing bullets, so the new ones match your style)
app.post("/api/new-job", async function (req, res) {
  var details = {
    company: (req.body.company || "").trim(),
    title: (req.body.title || "").trim(),
    dates: (req.body.dates || "").trim(),
    description: (req.body.description || "").trim()
  };
  var job = (req.body.job || "").trim();
  var styleBullets = Array.isArray(req.body.bullets) ? req.body.bullets.slice(0, 4) : [];

  if (!details.company || !details.title || !details.description) {
    res.status(400).json({ error: "Fill in the company, title and what you did." });
    return;
  }
  try {
    var result = await pipeline.writeJob(details, job, styleBullets);
    console.log("wrote " + result.bullets.length + " bullets for a new job at " + details.company + (ai.hasKey() ? "" : " (sample)"));
    res.json(result);
  } catch (err) {
    console.error(err);
    res.status(500).json({ error: "Couldn't write bullets for this job. Try again in a moment." });
  }
});


// ---- start the server --------------------------------------------------
// after this runs, the server waits for requests until you press ctrl+c
app.listen(PORT, function () {
  console.log("Tailor is running at http://localhost:" + PORT);
});
