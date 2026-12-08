// =====================================================================
// AGENT 4: JOB WRITER
// =====================================================================
// job: write bullets for a job you're ADDING to your resume (or swapping in),
//      like a role you forgot to list.
//
// gets:     the company, title and dates you typed, your own description of
//           what you did (voice or typing), the job posting, and a few of your
//           existing bullets so the new ones match your style
// returns:  2 to 4 bullets, each with a short reason
//
// the reviewer checks these bullets against your description, the same way it
// checks rewrites against your resume. lib/docx.js copies one of your existing
// jobs' formatting to put them in the word file.
//
// "training" this agent = editing INSTRUCTIONS below.
// =====================================================================

var { z } = require("zod");
var ai = require("../lib/ai");


// ---- the instructions (the agent's job description) -------------------
var INSTRUCTIONS = `You write resume bullets for a job the candidate is adding to their resume.

You get the company, title and dates, the candidate's own description of what they did, the job posting
they are applying to, and a few of their existing bullets as a style example.

Rules:
- Write 2 to 5 bullets, depending on how much the candidate described. Fewer is better than padding.
- Only use facts from the candidate's description. Never invent numbers, tools, team sizes or results.
- Match the style of their existing bullets: one sentence each, starting with an accurate past-tense verb,
  about the same length.
- Use the job posting's language where it honestly fits.
- If the reviewer sent feedback, fix every problem it lists.

For each bullet, give the text and one short reason.`;


// ---- the shape the answer must come back in --------------------------
var AnswerShape = z.object({
  bullets: z.array(z.object({
    text: z.string(),
    reason: z.string()
  }))
});


// ---- sample answer (used when there's no api key) ---------------------
// turns the first sentences of your description into bullets, so you can
// see how the flow works without the ai
function sample(details) {
  var sentences = details.description.split(/[.\n]+/).map(function (s) { return s.trim(); }).filter(Boolean).slice(0, 2);
  if (sentences.length === 0) sentences = ["Described work at " + details.company];
  return {
    bullets: sentences.map(function (s) {
      return { text: s.charAt(0).toUpperCase() + s.slice(1) + ".", reason: "SAMPLE: taken straight from your description." };
    })
  };
}


// ---- run the agent ------------------------------------------------------
// details = { company, title, dates, description }
async function run(details, job, styleBullets, feedback) {
  if (!ai.hasKey()) return sample(details);

  var message =
    "<new_role>\nCompany: " + details.company + "\nTitle: " + details.title + "\nDates: " + (details.dates || "not given") + "\n</new_role>\n\n" +
    "<candidate_description>\n" + details.description + "\n</candidate_description>\n\n" +
    "<style_examples>\n" + styleBullets.map(function (b) { return "- " + b.text; }).join("\n") + "\n</style_examples>\n\n" +
    "<job_description>\n" + job + "\n</job_description>\n\n" +
    "<reviewer_feedback>\n" + (feedback || "none yet, this is the first draft") + "\n</reviewer_feedback>";

  return ai.askAI(INSTRUCTIONS, message, AnswerShape);
}

module.exports = { run: run, INSTRUCTIONS: INSTRUCTIONS };
