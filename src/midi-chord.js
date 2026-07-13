// Pure interval-set chord classifier for MIDI. No DOM, Node-testable.
// Input: octave-folded pitch classes (any iterable of numbers; folded mod
// 12 here). Inversion-proof by construction — the bass note is irrelevant
// once notes are folded to pitch classes.
//
// Unlike the audio-era template matcher (24 fixed vectors + cosine), this
// detects by interval PATTERN from a candidate root, so new qualities are
// one table row, not a redesign.

export const PITCH_NAMES = [
  "C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B",
];

// Interval sets are exact (set equality) — a 4-note set never matches a
// 3-note pattern. Display suffix follows mode1.md labels (C, Bm, Bdim,
// Caug, G7, Cmaj7, Am7).
export const QUALITIES = [
  { quality: "major", intervals: [0, 4, 7], suffix: "" },
  { quality: "minor", intervals: [0, 3, 7], suffix: "m" },
  { quality: "dim", intervals: [0, 3, 6], suffix: "dim" },
  { quality: "aug", intervals: [0, 4, 8], suffix: "aug" },
  { quality: "dom7", intervals: [0, 4, 7, 10], suffix: "7" },
  { quality: "maj7", intervals: [0, 4, 7, 11], suffix: "maj7" },
  { quality: "min7", intervals: [0, 3, 7, 10], suffix: "m7" },
];

/**
 * @param {Iterable<number>} pitchClasses - pitch classes (or MIDI notes;
 *   folded mod 12 internally)
 * @returns {{ chord: string, quality: string, name: string } | null}
 *   null when fewer than 3 distinct pitch classes or no known shape.
 *   Symmetric shapes (aug) resolve to the lowest matching pitch class.
 */
export function classifyChord(pitchClasses) {
  const pcs = [
    ...new Set([...pitchClasses].map((p) => ((p % 12) + 12) % 12)),
  ].sort((a, b) => a - b);
  if (pcs.length < 3) return null;
  const pcSet = new Set(pcs);

  for (const root of pcs) {
    for (const q of QUALITIES) {
      if (q.intervals.length !== pcs.length) continue;
      if (q.intervals.every((iv) => pcSet.has((root + iv) % 12))) {
        return {
          chord: PITCH_NAMES[root],
          quality: q.quality,
          name: PITCH_NAMES[root] + q.suffix,
        };
      }
    }
  }
  return null;
}
