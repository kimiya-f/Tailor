// =====================================================================
// test/try-agents.js: run all three agents from the terminal
// =====================================================================
// run it with:
//   npm run test-agents -- ~/Desktop/"Resume 5.19.26.docx"
//
// what it does, step by step:
//   1. reads the bullets from your resume (lib/docx.js)
//   2. fit assessor agent rates you against test/sample-job.txt
//   3. score.js turns the ratings into a fit percent
//   4. rewriter and reviewer agents go back and forth until approved
//
// with no api key, every agent uses its sample answer, so you can see
// the whole flow without paying for or needing the ai.
// =====================================================================

var fs = require("fs");
var path = require("path");
var docx = require("../lib/docx");
var pipeline = require("../lib/pipeline");
var ai = require("../lib/ai");
var { WEIGHTS } = require("../lib/score");

async function main() {
  var file = process.argv[2];
  if (!file) {
    console.log('Give it a resume: npm run test-agents -- "/path/to/resume.docx"');
    return;
  }

  console.log("\nAI mode: " + (ai.hasKey() ? "REAL (api key found)" : "SAMPLE (no api key in .env, agents use sample answers)"));

  // 1. read the resume
  var bullets = await docx.extractBullets(fs.readFileSync(file));
  var resumeText = await docx.extractFullText(fs.readFileSync(file));
  var job = fs.readFileSync(path.join(__dirname, "sample-job.txt"), "utf8");
  console.log("\nRead " + bullets.length + " bullets from the resume.");

  // 2 + 3. fit assessor + score
  console.log("\n=== AGENT 1: FIT ASSESSOR ===");
  var assessment = await pipeline.assess(resumeText, job);
  assessment.ratings.forEach(function (r) {
    console.log("  " + r.category.padEnd(17) + String(r.rating).padStart(3) + "/100  (weight " + WEIGHTS[r.category] + "%)  " + r.evidence);
  });
  console.log("\n  FIT SCORE: " + assessment.fit.percent + "%  " + assessment.fit.label);
  console.log("\n  Questions for you about the gaps:");
  assessment.gaps.forEach(function (g) { console.log("   - " + g.question); });

  // in the app, this is where you'd decide to go ahead and answer by voice or typing
  var userAnswers = "I ran usability tests comparing two checkout designs during my internship.";
  console.log("\n  Your answer (pretend voice input): \"" + userAnswers + "\"");

  // 4. rewriter <-> reviewer loop
  console.log("\n=== AGENTS 2 + 3: REWRITER <-> REVIEWER ===");
  var result = await pipeline.tailor(bullets, job, userAnswers, function (agent, round, output) {
    if (agent.endsWith("-start")) return; // only print finished steps here
    if (agent === "rewriter") {
      console.log("\n  Round " + round + ", Rewriter drafted:");
      output.rewrites.forEach(function (r) { console.log("   [" + r.id + "] " + r.rewrite + "\n        why: " + r.reason); });
    } else {
      console.log("  Round " + round + ", Reviewer: " + (output.approved ? "APPROVED" : "REJECTED"));
      output.problems.forEach(function (p) { console.log("   [" + p.id + "] " + p.issue); });
    }
  });

  console.log("\nDone. " + result.rewrites.length + " rewrite(s) ready for you to accept, edit or reject.\n");
}

main().catch(function (err) {
  console.error("\nSomething went wrong: " + err.message + "\n");
});
