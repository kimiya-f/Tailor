// =====================================================================
// AGENT 1: FIT ASSESSOR
// =====================================================================
// job: decide how well the resume fits the job before any rewriting happens.
//
// gets:     the whole resume as text (titles, dates, degrees, skills) + job description
// returns:  a 0-100 rating for each category (with evidence),
//           plus questions about the gaps for the user to answer
//
// it does NOT calculate the final percent. lib/score.js does that with fixed
// weights, so the number is consistent and explainable.
//
// "training" this agent = editing INSTRUCTIONS below.
// the ai model is the same for every agent. the instructions are what make
// this one an assessor instead of a writer.
// =====================================================================

var { z } = require("zod");
var ai = require("../lib/ai");
var { WEIGHTS } = require("../lib/score");


// ---- the instructions (the agent's job description) -------------------
var INSTRUCTIONS = `You are a hiring screener. You compare one resume to one job description and judge fit honestly.

Rate the candidate from 0 to 100 on each of these categories:
- technical_skills: the must-have tools and technical skills in the posting
- experience: similar work, and years of experience compared to what's asked
- domain: experience in this industry or problem space
- soft_skills: leadership, collaboration, communication
- preferred_skills: the "nice to have" items in the posting
- education: degrees or certifications the posting lists

For each rating, quote the resume evidence you used. If there is no evidence, say so and rate low.
Be strict. A rating of 100 means the resume clearly shows everything the job asks for in that category.

Then list the gaps: requirements the resume doesn't show. For each gap, write one short, friendly question
asking the candidate about it, so they can explain experience that isn't on the resume yet.
Example: "The job asks for SQL. Have you done any data or database work?"

Leave change_reason empty ("") unless you are given previous ratings.`;

// extra rules for "re-check my fit with my answers"
var RECHECK_RULES = `This is a re-check. You are given your previous ratings and new answers from the candidate.
- Start from each previous rating. Change a rating only if the answers give new evidence for that category.
- The answers only add information, so a rating should not go down.
- For every category, fill change_reason in one short plain sentence: what in the answers raised it,
  or why it stayed the same (for example "No change: your answers didn't mention education.").
- Only list gaps the answers did not already cover.`;


// ---- the shape the answer must come back in --------------------------
var AnswerShape = z.object({
  ratings: z.array(z.object({
    category: z.enum(Object.keys(WEIGHTS)),
    rating: z.number(),
    evidence: z.string(),
    change_reason: z.string() // only filled on a re-check: why this rating changed or stayed the same
  })),
  gaps: z.array(z.object({
    requirement: z.string(),
    question: z.string()
  }))
});


// ---- sample answer (used when there's no api key) ---------------------
var SAMPLE = {
  ratings: [
    { category: "technical_skills", rating: 70, evidence: "SAMPLE: lists Python, SQL and AI tools, but no A/B testing tools." },
    { category: "experience", rating: 75, evidence: "SAMPLE: about 3 years as a technical product manager." },
    { category: "domain", rating: 50, evidence: "SAMPLE: consulting background, not this industry." },
    { category: "soft_skills", rating: 85, evidence: "SAMPLE: led teams of 8-10+ and ran stakeholder workshops." },
    { category: "preferred_skills", rating: 40, evidence: "SAMPLE: no mention of experimentation or growth metrics." },
    { category: "education", rating: 90, evidence: "SAMPLE: MS in Human-Computer Interaction in progress." }
  ],
  gaps: [
    { requirement: "A/B testing", question: "The job asks for A/B testing. Have you run or analyzed any experiments?" },
    { requirement: "Consumer product experience", question: "Have you worked on anything used directly by consumers?" }
  ]
};


// sample after answers: technical skills nudged up so you can see the score change
function sampleWithAnswers() {
  var copy = JSON.parse(JSON.stringify(SAMPLE));
  copy.ratings.forEach(function (r) { r.change_reason = "SAMPLE: No change: your answers didn't cover this."; });
  copy.ratings[0].rating = 80;
  copy.ratings[0].evidence = "SAMPLE: your answers added experience the resume didn't show.";
  copy.ratings[0].change_reason = "SAMPLE: you described A/B testing, which the job asks for.";
  return copy;
}


// ---- run the agent ------------------------------------------------------
// answers is optional: things you told tailor that aren't on the resume yet
// (used by "re-check my fit with my answers")
// previous is optional too: the ratings from your first fit check, so a
// re-check builds on them instead of starting over
async function run(resumeText, job, answers, previous) {
  if (!ai.hasKey()) return answers ? sampleWithAnswers() : SAMPLE;

  var message =
    "<resume>\n" + resumeText + "\n</resume>\n\n" +
    (answers ? "<candidate_answers>\nExtra experience the candidate described that isn't on the resume yet. Count it as real experience.\n" + answers + "\n</candidate_answers>\n\n" : "") +
    "<job_description>\n" + job + "\n</job_description>";

  if (previous) {
    message += "\n\n<previous_ratings>\n" + JSON.stringify(previous) + "\n</previous_ratings>";
    return ai.askAI(INSTRUCTIONS + "\n\n" + RECHECK_RULES, message, AnswerShape);
  }
  return ai.askAI(INSTRUCTIONS, message, AnswerShape);
}

module.exports = { run: run, INSTRUCTIONS: INSTRUCTIONS };
