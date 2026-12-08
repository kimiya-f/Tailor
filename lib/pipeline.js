// =====================================================================
// lib/pipeline.js: connects the agents in order
// =====================================================================
// step 1  assess()   fit assessor agent rates the resume, score.js makes the percent
//         (the user then decides: go ahead, or override a low score)
// step 2  tailor()   rewriter agent drafts, reviewer agent checks,
//                    repeat until the reviewer approves (max 3 rounds)
// step 3  revise()   you ask for changes to ONE bullet; your note becomes
//                    evidence the reviewer accepts, then the same loop runs
// step 4  writeJob() job writer drafts bullets for a job you're adding,
//                    reviewer checks them against your description
//
// server.js will call these two functions from /api/assess and /api/tailor.
// =====================================================================

var fitAssessor = require("../agents/fit-assessor");
var rewriter = require("../agents/rewriter");
var reviewer = require("../agents/reviewer");
var jobWriter = require("../agents/job-writer");
var score = require("./score");

var MAX_ROUNDS = 3;

// step 1: how well does this resume fit the job?
// answers and previous are optional, for "re-check my fit with my answers"
async function assess(resumeText, job, answers, previous) {
  var result = await fitAssessor.run(resumeText, job, answers, previous);

  // on a re-check, your answers only add information, so no category goes down.
  // the code makes sure of it, in case the ai drifts a few points.
  if (previous) {
    result.ratings.forEach(function (r) {
      var before = previous.find(function (p) { return p.category === r.category; });
      if (before) {
        r.before = before.rating;
        if (r.rating < before.rating) {
          r.rating = before.rating;
          r.change_reason = "No change: your answers didn't add anything new here.";
        }
      }
    });
  }
  var fit = score.calculateFit(result.ratings);
  return { fit: fit, ratings: result.ratings, gaps: result.gaps };
}

// new bullets (ids 1000+) have no original on the resume, so the reviewer is
// told their facts must come from the candidate's answers alone
var NEW_BULLET_START = 1000;

function originalsFor(bullets, rewrites) {
  var list = bullets.slice();
  rewrites.forEach(function (r) {
    if (r.id >= NEW_BULLET_START) {
      list.push({ id: r.id, text: "(new bullet, not on the resume: every fact must come from the candidate's answers)" });
    }
  });
  return list;
}

// step 2: rewrite the bullets, with the reviewer checking every round.
// onStep is optional. it reports each step as it happens, so the terminal test
// can print it and the page can show live progress.
// steps: "rewriter-start", "rewriter", "reviewer-start", "reviewer"
// jobs (optional) = the jobs on the resume, from docx.listJobs
async function tailor(bullets, job, userAnswers, onStep, jobs) {
  var feedback = "";
  var draft = null;
  var review = null;
  var history = []; // what the reviewer said each round, so the page can show the loop

  for (var round = 1; round <= MAX_ROUNDS; round++) {
    // rewriter drafts (on later rounds it gets the reviewer's feedback)
    if (onStep) onStep("rewriter-start", round);
    draft = await rewriter.run(bullets, job, userAnswers, feedback, jobs);
    if (onStep) onStep("rewriter", round, draft);

    // reviewer checks the draft
    if (onStep) onStep("reviewer-start", round);
    review = await reviewer.run(originalsFor(bullets, draft.rewrites), userAnswers, draft.rewrites);
    if (onStep) onStep("reviewer", round, review);
    history.push({ round: round, approved: review.approved, problems: review.problems });

    if (review.approved) break;

    // turn the problems into feedback for the next round
    feedback = review.problems.map(function (p) { return "Bullet " + p.id + ": " + p.issue; }).join("\n");
  }

  // sort the results into three groups:
  //   rewrites     changes to bullets already on the resume
  //   extraBullets new bullets for a job already on the resume
  //   newRoles     a job that isn't on the resume, with all its bullets together
  var jobIds = (jobs || []).map(function (j) { return j.id; });
  var rewrites = [];
  var extraBullets = [];
  var newRoles = [];

  draft.rewrites.forEach(function (r) {
    if (r.id < NEW_BULLET_START) {
      rewrites.push(r);
    } else if (r.place === "existing_job" && jobIds.indexOf(r.job_id) !== -1) {
      extraBullets.push(r);
    } else {
      var company = (r.new_role && r.new_role.company) || "";
      var role = newRoles.find(function (n) { return n.company.toLowerCase() === company.toLowerCase(); });
      if (!role) {
        role = { company: company, title: r.new_role ? r.new_role.title : "", dates: r.new_role ? r.new_role.dates : "", bullets: [] };
        newRoles.push(role);
      }
      role.bullets.push(r);
    }
  });

  // the rewriter only spots a new role. the job writer (its own agent) writes
  // the bullets, the same way as when you add a job yourself.
  if (newRoles.length > 0) {
    var role = newRoles[0];
    if (onStep) onStep("job-writer-start", 1);
    var written = await writeJob({
      company: role.company,
      title: role.title,
      dates: role.dates,
      description: aboutRole(userAnswers, role)
    }, job, bullets.slice(0, 4));
    role.bullets = written.bullets.map(function (b, i) { return { id: NEW_BULLET_START + 500 + i, rewrite: b.text, reason: b.reason }; });
    role.approved = written.approved;
    role.problems = written.problems;
    if (onStep) onStep("job-writer", 1, written);
  }

  return { rewrites: rewrites, extraBullets: extraBullets, newRoles: newRoles, approved: review.approved, problems: review.problems, history: history };
}

// the lines of your answers about one new role, e.g. every line that mentions "ford".
// falls back to the rewriter's bullets if no line names the company.
function aboutRole(userAnswers, role) {
  var name = (role.company.split(/[ ,]/)[0] || "").toLowerCase();
  var lines = (userAnswers || "").split(/\n+/).filter(function (line) {
    return name && line.toLowerCase().indexOf(name) !== -1;
  });
  if (lines.length) return lines.join("\n");
  return role.bullets.map(function (b) { return b.rewrite; }).join("\n");
}

// step 3: you ask for changes to one bullet.
// your note is added to your answers, so the reviewer treats it as true
// (e.g. "i did lead that team" makes "led" allowed). max 2 rounds.
var MAX_REVISE_ROUNDS = 2;

async function revise(bullet, job, userAnswers, currentRewrite, note) {
  var context = (userAnswers ? userAnswers + "\n" : "") + "Extra details from the candidate about this bullet: " + note;
  var feedback =
    "The candidate asked for changes to your draft of this bullet. Return exactly one rewrite for it.\n" +
    "Current draft: " + currentRewrite + "\n" +
    "Their request: " + note;
  var mine = null;
  var review = null;

  for (var round = 1; round <= MAX_REVISE_ROUNDS; round++) {
    var draft = await rewriter.run([bullet], job, context, feedback);
    // use the rewrite of THIS bullet (ignore any new-bullet ideas it added)
    mine = draft.rewrites.find(function (r) { return r.id === bullet.id; }) ||
      draft.rewrites.find(function (r) { return r.id < NEW_BULLET_START; });
    if (!mine) return { rewrite: currentRewrite, reason: "No change suggested.", approved: true, problems: [] };
    mine.id = bullet.id;

    review = await reviewer.run([bullet], context, [mine]);
    if (review.approved) break;

    feedback =
      "Return exactly one rewrite for this bullet.\n" +
      "Current draft: " + mine.rewrite + "\n" +
      "The candidate's request: " + note + "\n" +
      "Reviewer problems:\n" + review.problems.map(function (p) { return "- " + p.issue; }).join("\n");
  }

  return { rewrite: mine.rewrite, reason: mine.reason, approved: review.approved, problems: review.problems };
}

// step 4: bullets for a job you're adding. details = { company, title, dates, description }
// the reviewer checks each bullet against your description. max 2 rounds.
async function writeJob(details, job, styleBullets) {
  var feedback = "";
  var draft = null;
  var review = null;
  var history = [];

  for (var round = 1; round <= MAX_REVISE_ROUNDS; round++) {
    draft = await jobWriter.run(details, job, styleBullets, feedback);
    var asRewrites = draft.bullets.map(function (b, i) { return { id: i, rewrite: b.text }; });
    var originals = draft.bullets.map(function (b, i) {
      return { id: i, text: "(new job: every fact must come from this description) " + details.description };
    });
    review = await reviewer.run(originals, details.description, asRewrites);
    history.push({ round: round, approved: review.approved, problems: review.problems });
    if (review.approved) break;
    feedback = review.problems.map(function (p) { return "Bullet " + (p.id + 1) + ": " + p.issue; }).join("\n");
  }

  return { bullets: draft.bullets, approved: review.approved, problems: review.problems, history: history };
}

module.exports = { assess: assess, tailor: tailor, revise: revise, writeJob: writeJob };
