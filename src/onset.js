// Pure onset detection. No DOM, no Web Audio — the caller feeds per-frame
// short-window RMS levels (dB) with timestamps, same discipline as chroma.js.

export const DEFAULT_RISE_DB = 8;
// 250 ms let a single strike re-fire ~300 ms in as the note matured (live
// finding); 350 ms absorbs that while keeping ~400 ms double-strikes.
export const DEFAULT_REFRACTORY_MS = 350;
// After an onset, energy must fall this far below the post-onset peak
// before a NEW onset may fire: a held/maturing note never releases, a real
// second strike is preceded by decay and does.
export const DEFAULT_RELEASE_DB = 12;
export const DEFAULT_HISTORY_LEN = 6;

/**
 * Energy-rise onset detector.
 *
 * An onset fires when the frame level (a) clears the calibrated silence
 * gate, (b) rises >= riseDb above the minimum of the last historyLen frames
 * (scale-free: sensitive to strikes, immune to steady sustain and to decay,
 * which only falls), (c) is outside the refractory period, and (d) the
 * signal has RELEASED since the previous onset (dropped >= releaseDb below
 * the post-onset peak) — so one strike emits once even if the note swells.
 */
export class OnsetDetector {
  /**
   * @param {{ gateDb: number, riseDb?: number, refractoryMs?: number,
   *           releaseDb?: number, historyLen?: number }} opts - gateDb
   *   comes from calibration (the frame-energy silence threshold), never
   *   hardcoded.
   */
  constructor({
    gateDb,
    riseDb = DEFAULT_RISE_DB,
    refractoryMs = DEFAULT_REFRACTORY_MS,
    releaseDb = DEFAULT_RELEASE_DB,
    historyLen = DEFAULT_HISTORY_LEN,
  }) {
    this.gateDb = gateDb;
    this.riseDb = riseDb;
    this.refractoryMs = refractoryMs;
    this.releaseDb = releaseDb;
    this.historyLen = historyLen;
    this.recentDb = [];
    this.lastOnsetMs = -Infinity;
    this.peakSinceOnsetDb = -Infinity;
    this.released = true;
  }

  /** Update the gate when calibration changes. */
  setGate(gateDb) {
    this.gateDb = gateDb;
  }

  /**
   * @param {number} rmsDb - short-window frame level in dB
   * @param {number} tMs - frame timestamp in ms
   * @returns {{ isOnset: boolean, rise: number, rmsDb: number,
   *             gateDb: number, released: boolean }}
   */
  process(rmsDb, tMs) {
    if (rmsDb > this.peakSinceOnsetDb) this.peakSinceOnsetDb = rmsDb;
    if (!this.released && rmsDb <= this.peakSinceOnsetDb - this.releaseDb) {
      this.released = true;
    }

    const floor = this.recentDb.length ? Math.min(...this.recentDb) : rmsDb;
    const rise = rmsDb - floor;
    const isOnset =
      this.released &&
      rmsDb >= this.gateDb &&
      rise >= this.riseDb &&
      tMs - this.lastOnsetMs >= this.refractoryMs;
    if (isOnset) {
      this.lastOnsetMs = tMs;
      this.peakSinceOnsetDb = rmsDb;
      this.released = false;
    }

    this.recentDb.push(rmsDb);
    if (this.recentDb.length > this.historyLen) this.recentDb.shift();

    return { isOnset, rise, rmsDb, gateDb: this.gateDb, released: this.released };
  }
}
