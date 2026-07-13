// Pure ambient-noise calibration math. No DOM, no Web Audio, no storage —
// callers feed measured frame energies / spectra and persist the result.

// Threshold = noise mean + max(3*std, 6 dB).
// 3 sigma clears ~99.7% of noise frames if the noise is roughly stationary;
// the 6 dB floor covers very steady noise (std ≈ 0) where 3 sigma alone
// would sit inside normal flicker.
const SIGMA_FACTOR = 3;
const MIN_MARGIN_DB = 6;

/** @param {number[]} energiesDb - per-frame RMS levels in dB */
export function summarizeEnergiesDb(energiesDb) {
  const n = energiesDb.length;
  if (n === 0) return { meanDb: -Infinity, stdDb: 0 };
  let sum = 0;
  for (const e of energiesDb) sum += e;
  const meanDb = sum / n;
  let sq = 0;
  for (const e of energiesDb) sq += (e - meanDb) * (e - meanDb);
  return { meanDb, stdDb: Math.sqrt(sq / n) };
}

export function deriveThresholdDb(meanDb, stdDb) {
  return meanDb + Math.max(SIGMA_FACTOR * stdDb, MIN_MARGIN_DB);
}

export function isSilent(rmsDb, thresholdDb) {
  return rmsDb < thresholdDb;
}

/**
 * Per-bin mean of accumulated dB sums (caller adds one spectrum per frame,
 * clamping -Infinity readings before summing).
 * @param {Float32Array} binSumsDb
 * @param {number} frameCount
 */
export function meanPerBin(binSumsDb, frameCount) {
  const out = new Float32Array(binSumsDb.length);
  if (frameCount > 0) {
    for (let i = 0; i < binSumsDb.length; i++) out[i] = binSumsDb[i] / frameCount;
  }
  return out;
}
