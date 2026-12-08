// =====================================================================
// AGENT 2: REWRITER
// =====================================================================
// job: reword resume bullets so they speak the job's language.
//
// gets:     resume bullets + job description + the user's own answers
//           (from voice or typing) + any feedback from the reviewer
// returns:  suggested rewrites, each tied to a bullet by its id
//
// it only writes words. it never touches the word file.
// lib/docx.js puts the approved words into the resume later.
//
// "training" this agent = editing INSTRUCTIONS below.
// =====================================================================

var { z } = require("zod");
var ai = require("../lib/ai");


// ---- the instructions (the agent's job description) -------------------
var INSTRUCTIONS = `You are a resume writer. You reword a candidate's bullets so they match one job description.

Rules:
- Only rewrite bullets that relate to the job. Skip the rest.
- Use the job's own words where they honestly fit.
- You may only use facts from two places: the original bullet, and the candidate's own answers.
  Never invent numbers, tools, titles, team sizes or results.
- Keep each rewrite about the same length as the original.
- If the reviewer sent feedback, fix every problem it lists.

New information:
- The candidate's answers may describe experience that is NOT in the bullets yet.
  Never squeeze those facts into an unrelated existing bullet. Write them as NEW bullets instead.
- Give new bullets ids starting at 1000 (1000, 1001, ...). Every fact in a new bullet must come from the candidate's answers.
- The resume's jobs are listed in <resume_jobs>. Decide where each bullet goes with "place":
  - "existing_bullet": a rewrite of a bullet already on the resume. job_id = -1.
  - "existing_job": a new bullet about a job that IS in <resume_jobs> (match by company name,
    e.g. "At Edelman: ..." or "at PwC"). Set job_id to that job's number.
  - "new_role": ONLY for a company or job that is NOT in <resume_jobs> at all. job_id = -1.
    Fill new_role with the company (and location if given), title and dates from the answers.
    Use an empty string for anything the candidate didn't say. Use the exact same company text
    for every bullet of the same new role.
- For anything that isn't a new role, fill new_role with empty strings.

For each rewrite, give the bullet id, the new text, its place, job_id, new_role, and one short reason.`;


// ---- the shape the answer must come back in --------------------------
var AnswerShape = z.object({
  rewrites: z.array(z.object({
    id: z.number(),
    rewrite: z.string(),
    place: z.enum(["existing_bullet", "existing_job", "new_role"]),
    job_id: z.number(), // which job a new bullet goes under, -1 if none
    new_role: z.object({ company: z.string(), title: z.string(), dates: z.string() }),
    reason: z.string()
  }))
});


// ---- sample answers (used when there's no api key) --------------------
// round 1 sneaks in a made-up number so you can watch the reviewer catch it.
// round 2 fixes it. this is fake text, just to show how the loop works.
// if you gave answers, it also suggests one new bullet from them.
var NO_ROLE = { company: "", title: "", dates: "" };

function sample(bullets, feedback, userAnswers, jobs) {
  var first = bullets[0];
  var rewrites = [];
  if (!feedback) {
    rewrites.push({ id: first.id, rewrite: first.text.replace(/\.$/, "") + ", improving delivery speed by 40%", place: "existing_bullet", job_id: -1, new_role: NO_ROLE, reason: "SAMPLE: added an impact metric." });
  } else {
    rewrites.push({ id: first.id, rewrite: first.text, place: "existing_bullet", job_id: -1, new_role: NO_ROLE, reason: "SAMPLE: removed the 40% claim the reviewer flagged." });
  }
  if (userAnswers && userAnswers.trim() && bullets.length > 1) {
    // one extra bullet for the last job on the resume, and a two-bullet new role
    var lastJob = jobs && jobs.length ? jobs[jobs.length - 1].id : -1;
    var said = userAnswers.trim().split(/\n/)[0].slice(0, 160);
    if (lastJob >= 0) rewrites.push({ id: 1000, rewrite: "SAMPLE extra bullet: " + said, place: "existing_job", job_id: lastJob, new_role: NO_ROLE, reason: "SAMPLE: a detail you gave about a job already on your resume." });
    var role = { company: "Sample Company, Detroit, MI", title: "Sample Role", dates: "2022" };
    rewrites.push({ id: 1001, rewrite: "SAMPLE new-role bullet one: " + said, place: "new_role", job_id: -1, new_role: role, reason: "SAMPLE: a job that isn't on your resume." });
    rewrites.push({ id: 1002, rewrite: "SAMPLE new-role bullet two.", place: "new_role", job_id: -1, new_role: role, reason: "SAMPLE: a job that isn't on your resume." });
  }
  return { rewrites: rewrites };
}


// ---- run the agent ------------------------------------------------------
// jobs is optional: the jobs on the resume, so new bullets can go under the right one
async function run(bullets, job, userAnswers, feedback, jobs) {
  if (!ai.hasKey()) return sample(bullets, feedback, userAnswers, jobs);

  // e.g. "[job 4] Product Management Intern, Edelman Financial Engines (bullets 17, 18)"
  var jobList = (jobs || []).map(function (j) {
    return "[job " + j.id + "] " + j.title + ", " + j.company + " (bullets " + j.bulletIds.join(", ") + ")";
  }).join("\n");

  var message =
    "<resume_bullets>\n" + bullets.map(function (b) { return "[" + b.id + "] " + b.text; }).join("\n") + "\n</resume_bullets>\n\n" +
    "<resume_jobs>\n" + (jobList || "not given") + "\n</resume_jobs>\n\n" +
    "<job_description>\n" + job + "\n</job_description>\n\n" +
    "<candidate_answers>\n" + (userAnswers || "none") + "\n</candidate_answers>\n\n" +
    "<reviewer_feedback>\n" + (feedback || "none yet, this is the first draft") + "\n</reviewer_feedback>";

  return ai.askAI(INSTRUCTIONS, message, AnswerShape);
}

module.exports = { run: run, INSTRUCTIONS: INSTRUCTIONS };
