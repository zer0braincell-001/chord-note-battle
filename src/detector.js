// Phase 4 — THE detector module. Wraps the full pipeline (mic capture,
// calibration, onset detection, windowed chroma capture, chord
// classification) behind one interface. Games consume ONLY this module.
//
// DetectorCore is pure (no DOM, no Web Audio) so event dispatch and the
// one-strike-one-event guarantee are testable in Node. ChordDetector is
// the browser wrapper adding Web Audio, calibration persistence, and
// input-level/clip state.

import { analyzeChroma, computeChroma, averageChroma } from "./chroma.js";
import {
  summarizeEnergiesDb,
  deriveThresholdDb,
  isSilent,
  meanPerBin,
} from "./calibration.js";
import { OnsetDetector } from "./onset.js";
import { classifyChord } from "./chord.js";

export const DEFAULT_THRESHOLD_DB = -45;
const CAL_DURATION_MS = 2000;
const CAL_STORAGE_KEY = "pcg-calibration-v1";
const DISPLAY_FFT_SIZE = 32768;
const DISPLAY_FFT_FALLBACK = 16384;
const CAPTURE_FFT_SIZE = 8192;
const ONSET_TAIL_SAMPLES = 2048;
// Capture window offsets from the onset. Live finding: chroma during the
// attack swell (~first 150 ms) is unreliable (harmonic-dominated) and only
// matures ~200-300 ms in — so average over the mature region, not the
// attack. Costs latency (~340 ms strike->result); correctness wins.
const CAPTURE_START_MS = 160;
const CAPTURE_MS = 180;
const CLIP_HOLD_MS = 1000;

/**
 * Pure detection state machine: feed per-frame levels, get chord events.
 * Debounce guarantee: the onset refractory period plus single-completion
 * capture means one strike emits exactly one onChordDetected event.
 */
export class DetectorCore {
  #listeners = new Set();
  #capture = null; // { t0, frames: Float32Array[] }
  #onset;

  constructor({ gateDb, captureStartMs = CAPTURE_START_MS, captureMs = CAPTURE_MS }) {
    this.#onset = new OnsetDetector({ gateDb });
    this.captureStartMs = captureStartMs;
    this.captureMs = captureMs;
  }

  setGate(gateDb) {
    this.#onset.setGate(gateDb);
  }

  /** @returns {() => void} unsubscribe function */
  onChordDetected(listener) {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  /**
   * Feed one frame. captureChroma() is invoked only during an active
   * capture window and must return a 12-d chroma Float32Array.
   * @returns onset info for this frame ({ isOnset, rise, rmsDb, gateDb })
   */
  processFrame(rmsDb, tMs, captureChroma) {
    const info = this.#onset.process(rmsDb, tMs);
    if (info.isOnset) this.#capture = { t0: tMs, frames: [] };
    if (this.#capture) {
      const elapsed = tMs - this.#capture.t0;
      if (elapsed >= this.captureStartMs) {
        if (elapsed <= this.captureStartMs + this.captureMs) {
          this.#capture.frames.push(captureChroma());
        } else {
          this.#finishCapture();
        }
      }
    }
    return info;
  }

  #finishCapture() {
    const { t0, frames } = this.#capture;
    this.#capture = null;
    const chroma = averageChroma(frames);
    const result = classifyChord(chroma);
    const event = {
      chord: result.chord,
      quality: result.quality,
      name: result.name,
      confidence: result.confidence,
      ranked: result.scores, // full sorted list of { name, score, ... }
      chroma, // averaged onset-window chroma (12-d)
      timestamp: t0, // onset time, ms
      captureWindow: {
        // offsets from the onset, ms — for timing inspection
        startMs: this.captureStartMs,
        endMs: this.captureStartMs + this.captureMs,
      },
    };
    for (const listener of [...this.#listeners]) listener(event);
  }
}

/**
 * Browser detector. Lifecycle: start() / stop() / calibrate() /
 * resetCalibration(). Events: onChordDetected(cb) and onFrame(cb), both
 * returning unsubscribe functions. Level/clip state via getLevelState().
 */
export class ChordDetector {
  #chordListeners = new Set();
  #frameListeners = new Set();
  #core = null;
  #audioCtx = null;
  #stream = null;
  #analyser = null;
  #captureAnalyser = null;
  #timeBuf = null;
  #freqBuf = null;
  #capFreqBuf = null;
  #clipBuf = null;
  #calibrating = null;
  #rafId = null;
  #wasClipping = false;
  #lastClipMs = -Infinity;
  #lastLevel = null;

  constructor() {
    this.running = false;
    this.clipCount = 0;
    this.calibration = this.#loadCalibration();
  }

  get thresholdDb() {
    return this.calibration ? this.calibration.thresholdDb : DEFAULT_THRESHOLD_DB;
  }

  /** @returns {{ sampleRate:number, fftSize:number, binWidth:number }} */
  async start() {
    if (this.running) return this.getStatus();
    this.#stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
    });
    this.#audioCtx = new AudioContext();
    const source = this.#audioCtx.createMediaStreamSource(this.#stream);

    this.#analyser = this.#audioCtx.createAnalyser();
    try {
      this.#analyser.fftSize = DISPLAY_FFT_SIZE;
    } catch {
      this.#analyser.fftSize = DISPLAY_FFT_FALLBACK;
    }
    this.#analyser.smoothingTimeConstant = 0;
    source.connect(this.#analyser);
    this.#timeBuf = new Float32Array(this.#analyser.fftSize);
    this.#freqBuf = new Float32Array(this.#analyser.frequencyBinCount);

    this.#captureAnalyser = this.#audioCtx.createAnalyser();
    this.#captureAnalyser.fftSize = CAPTURE_FFT_SIZE;
    this.#captureAnalyser.smoothingTimeConstant = 0;
    source.connect(this.#captureAnalyser);
    this.#capFreqBuf = new Float32Array(this.#captureAnalyser.frequencyBinCount);
    this.#clipBuf = new Uint8Array(this.#captureAnalyser.fftSize);

    this.#core = new DetectorCore({ gateDb: this.thresholdDb });
    this.#core.onChordDetected((event) => {
      for (const listener of [...this.#chordListeners]) listener(event);
    });

    this.running = true;
    this.#rafId = requestAnimationFrame(this.#frame);
    return this.getStatus();
  }

  stop() {
    if (!this.running) return;
    this.running = false;
    cancelAnimationFrame(this.#rafId);
    for (const track of this.#stream.getTracks()) track.stop();
    this.#audioCtx.close();
    this.#calibrating = null;
    this.#core = null;
  }

  /**
   * Sample ambient noise for ~2 s (caller must keep the room silent).
   * Progress is reported via onFrame ({ calibrating: remainingMs }).
   * @returns {Promise<object>} resolves with the stored calibration
   */
  calibrate() {
    if (!this.running) return Promise.reject(new Error("detector not running"));
    if (this.#calibrating) return this.#calibrating.promise;
    let resolve;
    const promise = new Promise((res) => (resolve = res));
    this.#calibrating = {
      startTime: performance.now(),
      energies: [],
      binSums: new Float32Array(this.#analyser.frequencyBinCount),
      frames: 0,
      promise,
      resolve,
    };
    return promise;
  }

  resetCalibration() {
    localStorage.removeItem(CAL_STORAGE_KEY);
    this.calibration = null;
    this.#calibrating = null;
    if (this.#core) this.#core.setGate(this.thresholdDb);
  }

  /** @returns {() => void} unsubscribe function */
  onChordDetected(listener) {
    this.#chordListeners.add(listener);
    return () => this.#chordListeners.delete(listener);
  }

  /** @returns {() => void} unsubscribe function */
  onFrame(listener) {
    this.#frameListeners.add(listener);
    return () => this.#frameListeners.delete(listener);
  }

  getStatus() {
    return {
      running: this.running,
      calibration: this.calibration,
      thresholdDb: this.thresholdDb,
      sampleRate: this.#audioCtx ? this.#audioCtx.sampleRate : null,
      fftSize: this.#analyser ? this.#analyser.fftSize : null,
      binWidth: this.#audioCtx
        ? this.#audioCtx.sampleRate / this.#analyser.fftSize
        : null,
    };
  }

  /** Latest input level/clip state, for setup-screen level guidance. */
  getLevelState() {
    return this.#lastLevel
      ? { ...this.#lastLevel }
      : { rmsDb: -Infinity, thresholdDb: this.thresholdDb, zone: "quiet", clipCount: 0 };
  }

  #frame = () => {
    if (!this.running) return;
    const now = performance.now();
    this.#analyser.getFloatTimeDomainData(this.#timeBuf);
    this.#analyser.getFloatFrequencyData(this.#freqBuf);
    const rms = rmsOf(this.#timeBuf);
    const rmsDb = toDb(rms);
    const clipActive = this.#updateClipState(now);
    const thresholdDb = this.thresholdDb;
    const zone = clipActive ? "clipping" : rmsDb < thresholdDb ? "quiet" : "ok";

    let live = null;
    let onset = null;
    let calibratingMs = null;
    let silent = true;
    if (this.#calibrating) {
      calibratingMs = this.#stepCalibration(rmsDb, now);
    } else {
      silent = isSilent(rmsDb, thresholdDb);
      if (!silent) {
        live = analyzeChroma(
          this.#freqBuf,
          this.#audioCtx.sampleRate,
          this.#analyser.fftSize,
          this.#usableNoiseFloor(),
        );
      }
      const tail = this.#timeBuf.subarray(this.#timeBuf.length - ONSET_TAIL_SAMPLES);
      onset = this.#core.processFrame(toDb(rmsOf(tail)), now, () => {
        this.#captureAnalyser.getFloatFrequencyData(this.#capFreqBuf);
        return computeChroma(
          this.#capFreqBuf,
          this.#audioCtx.sampleRate,
          this.#captureAnalyser.fftSize,
        );
      });
    }

    this.#lastLevel = { rmsDb, thresholdDb, zone, clipCount: this.clipCount };
    const frame = {
      timestamp: now,
      rms,
      rmsDb,
      thresholdDb,
      silent,
      zone,
      clipCount: this.clipCount,
      timeData: this.#timeBuf,
      live, // analyzeChroma result or null (silent / calibrating)
      onset, // { isOnset, rise, rmsDb, gateDb } or null (calibrating)
      calibrating: calibratingMs, // remaining ms or null
      calibration: this.calibration,
    };
    for (const listener of [...this.#frameListeners]) listener(frame);
    this.#rafId = requestAnimationFrame(this.#frame);
  };

  #updateClipState(now) {
    this.#captureAnalyser.getByteTimeDomainData(this.#clipBuf);
    let clipped = false;
    for (let i = 0; i < this.#clipBuf.length; i++) {
      if (this.#clipBuf[i] === 0 || this.#clipBuf[i] === 255) {
        clipped = true;
        break;
      }
    }
    if (clipped) {
      if (!this.#wasClipping) this.clipCount++;
      this.#lastClipMs = now;
    }
    this.#wasClipping = clipped;
    return now - this.#lastClipMs < CLIP_HOLD_MS;
  }

  #stepCalibration(rmsDb, now) {
    const cal = this.#calibrating;
    cal.energies.push(rmsDb);
    for (let i = 0; i < this.#freqBuf.length; i++) {
      cal.binSums[i] += Math.max(this.#freqBuf[i], -120); // clamp -Infinity
    }
    cal.frames++;
    const remaining = CAL_DURATION_MS - (now - cal.startTime);
    if (remaining > 0) return remaining;

    const { meanDb, stdDb } = summarizeEnergiesDb(cal.energies);
    this.calibration = {
      thresholdDb: deriveThresholdDb(meanDb, stdDb),
      meanDb,
      stdDb,
      noiseFloorDb: meanPerBin(cal.binSums, cal.frames),
      fftSize: this.#analyser.fftSize,
      sampleRate: this.#audioCtx.sampleRate,
    };
    this.#calibrating = null;
    this.#core.setGate(this.thresholdDb);
    this.#saveCalibration();
    cal.resolve(this.calibration);
    return null;
  }

  // Per-bin floor is only valid for the FFT geometry it was measured with.
  #usableNoiseFloor() {
    const cal = this.calibration;
    if (
      cal &&
      cal.noiseFloorDb &&
      cal.fftSize === this.#analyser.fftSize &&
      cal.sampleRate === this.#audioCtx.sampleRate
    ) {
      return cal.noiseFloorDb;
    }
    return null;
  }

  #saveCalibration() {
    const compact = {
      ...this.calibration,
      noiseFloorDb: Array.from(
        this.calibration.noiseFloorDb, (v) => Math.round(v * 10) / 10,
      ),
    };
    try {
      localStorage.setItem(CAL_STORAGE_KEY, JSON.stringify(compact));
    } catch (err) {
      console.warn("Could not persist calibration:", err);
    }
  }

  #loadCalibration() {
    try {
      const stored = JSON.parse(localStorage.getItem(CAL_STORAGE_KEY));
      if (!stored || typeof stored.thresholdDb !== "number") return null;
      if (Array.isArray(stored.noiseFloorDb)) {
        stored.noiseFloorDb = Float32Array.from(stored.noiseFloorDb);
      } else {
        stored.noiseFloorDb = null;
      }
      return stored;
    } catch {
      return null;
    }
  }
}

function rmsOf(buf) {
  let sum = 0;
  for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
  return Math.sqrt(sum / buf.length);
}

function toDb(x) {
  return 20 * Math.log10(x || 1e-8);
}
