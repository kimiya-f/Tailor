// =====================================================================
// lib/score.js: turns the fit assessor's ratings into one fit percent
// =====================================================================
// this is plain math, not ai, on purpose:
//   - the same ratings always give the same percent
//   - you can explain exactly how the number was made
//   - changing a weight is a one-line edit below
// =====================================================================

// how much each category counts. these must add up to 100.
var WEIGHTS = {
  technical_skills: 30,
  experience: 25,
  domain: 15,
  soft_skills: 15,
  preferred_skills: 10,
  education: 5
};

// cutoffs for the label shown to the user
var STRONG_FIT = 75;
var PARTIAL_FIT = 50;

// ratings looks like [{ category: "technical_skills", rating: 80 }, ...]
// each rating is 0 to 100 and comes from the fit assessor agent
function calculateFit(ratings) {
  var total = 0;

  ratings.forEach(function (r) {
    var weight = WEIGHTS[r.category] || 0;
    // e.g. technical_skills rated 80, weight 30 → adds 24 points
    total += (r.rating * weight) / 100;
  });

  var percent = Math.round(total);
  var label = "Stretch";
  if (percent >= STRONG_FIT) label = "Strong fit";
  else if (percent >= PARTIAL_FIT) label = "Partial fit";

  return { percent: percent, label: label };
}

module.exports = { WEIGHTS: WEIGHTS, calculateFit: calculateFit };
