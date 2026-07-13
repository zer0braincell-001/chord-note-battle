// Pure triad classification. No DOM — consumes a 12-d chroma vector and
// matches it against 24 templates via cosine similarity.

import { PITCH_CLASSES } from "./chroma.js";

// Below this best-match score the result is "uncertain".
export const CONFIDENCE_THRESHOLD = 0.7;
// At or above this best-match score the top chord is returned immediately —
// gap ambiguity is irrelevant when one template already dominates.
export const HIGH_CONFIDENCE_THRESHOLD = 0.85;
// Between the two thresholds: if best and 2nd-best are closer than this,
// the match is ambiguous.
export const MIN_GAP = 0.03;

// Template building kept explicit so tone weights can be tuned later
// (e.g. boost the root, damp the fifth) without touching the classifier.
const MAJOR_INTERVALS = [0, 4, 7]; // root, major third, perfect fifth
const MINOR_INTERVALS = [0, 3, 7]; // root, minor third, perfect fifth

// removed: caused false matches between chords sharing 2 tones. The input
// chroma already contains the piano's natural harmonics (Phase 1 signal
// processing), so modeling them again in the templates double-counted them
// and collapsed discrimination — e.g. A# minor's A# harmonic lands on F
// (+7), inflating F# major's score above the true chord. Binary templates
// let the signal's harmonics do the work. Kept for reference:
// const HARMONIC_WEIGHTS = [
//   [0, 1.0],  // harmonics 1/2/4: fundamental + octaves
//   [7, 0.5],  // harmonic 3: octave + perfect fifth
//   [4, 0.33], // harmonic 5: two octaves + major third
// ];

function buildTemplate(root, intervals) {
  const vec = new Float32Array(12);
  for (const semis of intervals) vec[(root + semis) % 12] = 1;
  // L2-normalize; cosine is scale-invariant, but unit templates are easier
  // to inspect and compare.
  const norm = Math.sqrt(intervals.length);
  for (let i = 0; i < 12; i++) vec[i] /= norm;
  return vec;
}

export const TEMPLATES = (() => {
  const list = [];
  for (let root = 0; root < 12; root++) {
    list.push({
      chord: PITCH_CLASSES[root],
      quality: "major",
      name: `${PITCH_CLASSES[root]} major`,
      vector: buildTemplate(root, MAJOR_INTERVALS),
    });
    list.push({
      chord: PITCH_CLASSES[root],
      quality: "minor",
      name: `${PITCH_CLASSES[root]} minor`,
      vector: buildTemplate(root, MINOR_INTERVALS),
    });
  }
  return list;
})();

export function cosineSimilarity(a, b) {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < 12; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (na === 0 || nb === 0) return 0;
  return dot / Math.sqrt(na * nb);
}

/**
 * @param {Float32Array|number[]} chroma - 12-d chroma vector (index 0 = C)
 * @returns {{
 *   chord: string, quality: "major"|"minor", name: string,
 *   confidence: number,
 *   ranked: Array<{chord:string, quality:string, name:string, score:number}>,
 *   scores: Array<{chord:string, quality:string, name:string, score:number}>
 * }} name is "uncertain" when confidence is below CONFIDENCE_THRESHOLD, or
 *   in [CONFIDENCE_THRESHOLD, HIGH_CONFIDENCE_THRESHOLD) with the top two
 *   closer than MIN_GAP; ranked/scores stay populated either way.
 */
export function classifyChord(chroma) {
  const scores = TEMPLATES.map((t) => ({
    chord: t.chord,
    quality: t.quality,
    name: t.name,
    score: cosineSimilarity(chroma, t.vector),
  })).sort((a, b) => b.score - a.score);

  const best = scores[0];
  const confident =
    best.score >= HIGH_CONFIDENCE_THRESHOLD ||
    (best.score >= CONFIDENCE_THRESHOLD &&
      best.score - scores[1].score >= MIN_GAP);

  return {
    chord: best.chord,
    quality: best.quality,
    name: confident ? best.name : "uncertain",
    confidence: best.score,
    ranked: scores.slice(0, 3),
    scores,
  };
}
