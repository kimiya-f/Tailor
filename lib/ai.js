// =====================================================================
// lib/ai.js: the ONLY file that talks to the ai model
// =====================================================================
// every agent sends its request through askAI() below.
// that means the api key, the model name and the api call all live in one place.
// if the course gives us a different model, this is the only file to change.
//
// how an agent call works:
//   instructions  the agent's "job description" (from its file in agents/)
//   message       the material for this run (resume bullets, job description...)
//   schema        the exact shape the answer must come back in, so our code
//                 can read it (for example: a list of ratings with numbers)
// =====================================================================

var Anthropic = require("@anthropic-ai/sdk");
var { zodOutputFormat } = require("@anthropic-ai/sdk/helpers/zod");

// which ai model the agents use
var MODEL = "claude-opus-5-5";

// is there a key in the .env file? (see .env.example)
// if not, the agents use their sample answers instead of calling the ai.
// USE_SAMPLE=true in .env also forces sample answers, so you can practice
// and rehearse for free without spending credits.
function hasKey() {
  if (process.env.USE_SAMPLE === "true") return false;
  var key = process.env.ANTHROPIC_API_KEY;
  return Boolean(key) && key !== "paste-your-key-here";
}

// sends one request to the ai and returns its answer as a javascript object
async function askAI(instructions, message, schema) {
  // the client reads ANTHROPIC_API_KEY from the environment by itself
  var client = new Anthropic();

  // ======== THIS IS THE API CALL ========
  var response = await client.messages.parse({
    model: MODEL,
    max_tokens: 16000,
    system: instructions,                             // the agent's instructions
    messages: [{ role: "user", content: message }],   // this run's material
    output_config: { format: zodOutputFormat(schema) } // force the answer's shape
  });
  // ======================================

  if (response.stop_reason === "refusal" || !response.parsed_output) {
    throw new Error("The AI didn't return a usable answer.");
  }
  return response.parsed_output;
}

module.exports = { askAI: askAI, hasKey: hasKey };
