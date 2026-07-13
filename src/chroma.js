// Pure chroma (pitch-class) computation. No DOM access and no Web Audio
// objects — takes raw FFT data so later phases can unit-test it offline.

export const PITCH_CLASSES = [
  "C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B",
];

// 50 Hz: below this, adjacent semitones fall inside one FFT bin.
// 4200 Hz: covers all piano fundamentals up to C8 (4186 Hz).
const MIN_FREQ = 50;
const MAX_FREQ = 4200;

// Power-law compression of linear magnitude (exponent < 1) so weak
// low-note fundamentals survive next to strong high-note partials:
// a 20 dB level gap shrinks from 10x to 10^0.4 ≈ 2.5x.
const COMPRESSION_EXP = 0.4;

// Compression also inflates the noise floor, so bins below the louder of an
// absolute floor and (frame peak - dynamic range) are gated out. When a
// calibrated per-bin noise floor is supplied, each bin must additionally
// stand CAL_BIN_MARGIN_DB above its measured ambient level (~3x amplitude).
const NOISE_FLOOR_DB = -80;
const DYNAMIC_RANGE_DB = 40;
const CAL_BIN_MARGIN_DB = 10;

// Gentle low-frequency tilt on the bin -> pitch-class fold: played
// fundamentals sit an octave+ BELOW the 3rd harmonics that contaminate
// other pitch classes (e.g. F#3's 3rd harmonic at ~555 Hz lands on C#),
// so each bin's contribution is scaled by (F_REF / f)^OCTAVE_TILT.
// Raise OCTAVE_TILT to favor fundamentals harder (risk: starves high
// notes); set it to 0 to disable the tilt and restore the untilted fold.
const F_REF = 220;
const OCTAVE_TILT = 0.5;

/**
 * Detailed variant for diagnostics. Only local spectral peaks (bins louder
 * than both immediate neighbors) that pass the noise gate are folded into
 * the chroma vector — accumulating every in-range bin smears broadband
 * noise and harmonic skirts across all 12 classes.
 *
 * @param {Float32Array} freqData - AnalyserNode.getFloatFrequencyData output (dB)
 * @param {number} sampleRate
 * @param {number} fftSize
 * @param {Float32Array|null} noiseFloorDb - optional calibrated per-bin
 *   ambient floor (dB, same bin indexing as freqData)
 * @returns {{
 *   chroma: Float32Array, raw: Float32Array,
 *   topBins: Array<{bin:number, freq:number, db:number, pitchClass:string,
 *                   isPeak:boolean, passedGate:boolean, gateDb:number}>,
 *   loBin: number, hiBin: number, binWidth: number, gateDb: number
 * }}
 */
export function analyzeChroma(freqData, sampleRate, fftSize, noiseFloorDb = null) {
  const chroma = new Float32Array(12);
  const binWidth = sampleRate / fftSize;
  const loBin = Math.max(1, Math.ceil(MIN_FREQ / binWidth));
  const hiBin = Math.min(freqData.length - 2, Math.floor(MAX_FREQ / binWidth));

  let maxDb = -Infinity;
  for (let i = loBin; i <= hiBin; i++) {
    if (freqData[i] > maxDb) maxDb = freqData[i];
  }
  const gateDb = Math.max(NOISE_FLOOR_DB, maxDb - DYNAMIC_RANGE_DB);

  const topBins = []; // 5 loudest in-range bins (gated or not), descending dB

  for (let i = loBin; i <= hiBin; i++) {
    const db = freqData[i];
    const isPeak = db > freqData[i - 1] && db >= freqData[i + 1];
    let binGateDb = gateDb;
    if (noiseFloorDb && Number.isFinite(noiseFloorDb[i])) {
      binGateDb = Math.max(binGateDb, noiseFloorDb[i] + CAL_BIN_MARGIN_DB);
    }
    const passedGate = db >= binGateDb;

    const freq = i * binWidth;
    const midi = 69 + 12 * Math.log2(freq / 440);
    const pc = ((Math.round(midi) % 12) + 12) % 12; // MIDI 60 = C -> 0

    if (isPeak && passedGate) {
      // 10^(dB * exp / 20) == (linear magnitude)^exp
      chroma[pc] +=
        Math.pow(10, (db * COMPRESSION_EXP) / 20) *
        Math.pow(F_REF / freq, OCTAVE_TILT);
    }

    if (topBins.length < 5 || db > topBins[4].db) {
      const entry = {
        bin: i, freq, db, pitchClass: PITCH_CLASSES[pc],
        isPeak, passedGate, gateDb: binGateDb,
      };
      if (topBins.length < 5) topBins.push(entry);
      else topBins[4] = entry;
      topBins.sort((a, b) => b.db - a.db);
    }
  }

  const raw = Float32Array.from(chroma);
  let max = 0;
  for (let i = 0; i < 12; i++) if (chroma[i] > max) max = chroma[i];
  if (max > 0) for (let i = 0; i < 12; i++) chroma[i] /= max;

  return { chroma, raw, topBins, loBin, hiBin, binWidth, gateDb };
}

/**
 * @returns {Float32Array} length-12 chroma vector, index 0 = C … 11 = B,
 *   max-normalized to [0, 1] (all zeros on silence)
 */
export function computeChroma(freqData, sampleRate, fftSize, noiseFloorDb = null) {
  return analyzeChroma(freqData, sampleRate, fftSize, noiseFloorDb).chroma;
}

/**
 * Mean of several length-12 chroma vectors, re-normalized to max 1.
 * @param {Float32Array[]} vectors
 * @returns {Float32Array} all zeros if vectors is empty
 */
export function averageChroma(vectors) {
  const out = new Float32Array(12);
  if (vectors.length === 0) return out;
  for (const v of vectors) {
    for (let i = 0; i < 12; i++) out[i] += v[i];
  }
  let max = 0;
  for (let i = 0; i < 12; i++) if (out[i] > max) max = out[i];
  if (max > 0) for (let i = 0; i < 12; i++) out[i] /= max;
  return out;
}
