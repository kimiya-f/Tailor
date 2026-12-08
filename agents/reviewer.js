// =====================================================================
// AGENT 3: REVIEWER
// =====================================================================
// job: check the rewriter's work before the user ever sees it.
//
// gets:     the original bullets + the user's own answers + the rewrites
// returns:  approved (true/false) and a list of problems
//
// if it finds problems, the rewriter tries again with this feedback.
// that back-and-forth is the agent loop (see lib/pipeline.js).
//
// "training" this agent = editing INSTRUCTIONS below.
// =====================================================================

var { z } = require("zod");
var ai = require("../lib/ai");


// ---- the instructions (the agent's job description) -------------------
var INSTRUCTIONS = `You are a strict resume fact-checker. You review rewritten resume bullets.

For each rewrite, compare it to the original bullet and the candidate's own answers. Flag it if:
- it adds any number, tool, title, team size or result that isn't in the original bullet or the answers
- it overstates the candidate's role. Swapping in a stronger action verb counts:
  "managed" → "led", "helped" → "led", "supported" → "owned", "contributed to" → "drove", "worked on" → "shipped".
  Only allow a stronger verb if the original bullet or the candidate's answers clearly support it.
- it is much longer than the original
- it reads worse or vaguer than the original

Approve only if every rewrite passes. For each problem, give the bullet id and a short, specific explanation
the writer can act on.`;


// ---- the shape the answer must come back in --------------------------
var AnswerShape = z.object({
  approved: z.boolean(),
  problems: z.array(z.object({
    id: z.number(),
    issue: z.string()
  }))
});


// ---- sample answer (used when there's no api key) ---------------------
// a simple stand-in check: flag any number in a rewrite that isn't in the
// original bullet or the user's answers. the real reviewer judges much more.
function sample(bullets, userAnswers, rewrites) {
  var problems = [];

  rewrites.forEach(function (r) {
    var original = bullets.find(function (b) { return b.id === r.id; });
    var allowed = (original ? original.text : "") + " " + (userAnswers || "");
    var numbers = r.rewrite.match(/\d+%?/g) || [];

    numbers.forEach(function (n) {
      if (allowed.indexOf(n) === -1) {
        problems.push({ id: r.id, issue: "SAMPLE: '" + n + "' isn't in the original bullet or your answers." });
      }
    });
  });

  return { approved: problems.length === 0, problems: problems };
}


// ---- run the agent ------------------------------------------------------
async function run(bullets, userAnswers, rewrites) {
  if (!ai.hasKey()) return sample(bullets, userAnswers, rewrites);

  var message =
    "<original_bullets>\n" + bullets.map(function (b) { return "[" + b.id + "] " + b.text; }).join("\n") + "\n</original_bullets>\n\n" +
    "<candidate_answers>\n" + (userAnswers || "none") + "\n</candidate_answers>\n\n" +
    "<rewrites>\n" + rewrites.map(function (r) { return "[" + r.id + "] " + r.rewrite; }).join("\n") + "\n</rewrites>";

  return ai.askAI(INSTRUCTIONS, message, AnswerShape);
}

module.exports = { run: run, INSTRUCTIONS: INSTRUCTIONS };
