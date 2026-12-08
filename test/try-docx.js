// =====================================================================
// test/try-docx.js: try the backend from the terminal, no page needed
// =====================================================================
// run it with:
//   npm run test-docx -- ~/Desktop/"Resume 5.19.26.docx"
//
// what it does:
//   1. reads your resume and prints every bullet it finds
//   2. adds "TEST REWRITE: " to the front of the first bullet
//   3. saves the result as output/test-resume.docx so you can open it in word
//
// it calls lib/docx.js directly, the same functions server.js uses.
// no server, no browser, no ai and no api key needed.
// =====================================================================

var fs = require("fs");      // built into node: reads and writes files
var path = require("path");  // built into node: builds file paths
var docx = require("../lib/docx");

async function main() {
  // process.argv holds what you typed after the command. [2] is the file path.
  var file = process.argv[2];
  if (!file) {
    console.log('Give it a resume: npm run test-docx -- "/path/to/resume.docx"');
    return;
  }

  // read the file and pull out the bullets
  var buffer = fs.readFileSync(file);
  var bullets = await docx.extractBullets(buffer);

  console.log("\nFound " + bullets.length + " bullets:\n");
  bullets.forEach(function (b) {
    // show the first 90 characters of each bullet so it fits on one line
    console.log("  [" + b.id + "] " + b.text.slice(0, 90) + (b.text.length > 90 ? "..." : ""));
  });

  // pretend edit. later, this text will come from the ai's suggestions
  var edits = { 0: "TEST REWRITE: " + bullets[0].text };
  var newFile = await docx.replaceBullets(buffer, edits);

  // save into an output/ folder (it gets created if it doesn't exist)
  fs.mkdirSync("output", { recursive: true });
  var out = path.join("output", "test-resume.docx");
  fs.writeFileSync(out, newFile);
  console.log("\nWrote " + out + " with bullet [0] changed. Open it in Word to check the formatting.\n");
}

main();
