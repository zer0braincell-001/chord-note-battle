// Beat clock for Chord Combat (G1). Owns its own OUTPUT AudioContext — the
// detector's mic context is untouched. Drum hits are scheduled ahead on the
// audio clock; that SAME clock, mapped once to performance.now(), drives
// the visual indicator and on-beat judging. requestAnimationFrame is only
// ever a paint tick — never a time source (separate rAF timers drift).
// G-drums: the bare click was replaced by a minimal synthesized drum
// pattern (kick beats 1&3, snare 2&4, hi-hat every 8th) on the SAME grid —
// pure audio output; the beat grid and judging are untouched.

export const DEFAULT_BPM = 100;
export const ONBEAT_WINDOW_MS = 150; // on-beat tolerance, single source (tuning)
const LOOKAHEAD_MS = 25; // scheduler tick
const SCHEDULE_AHEAD_SEC = 0.12; // hits are queued this far ahead
const FIRST_BEAT_DELAY_SEC = 0.2;
const EPOCH_SMOOTH = 0.05; // per-tick audio->perf mapping re-estimation

// --- drum synth tuning (zero dependency, Web Audio only) ---
const KICK_GAIN = 0.5;
const KICK_FREQ_START_HZ = 150; // sine pitch-drop start
const KICK_FREQ_END_HZ = 48;
const KICK_DECAY_SEC = 0.16;
const SNARE_GAIN = 0.28;
const SNARE_TONE_HZ = 190; // body under the noise burst
const SNARE_DECAY_SEC = 0.12;
const HAT_GAIN = 0.12;
const HAT_OFFBEAT_GAIN = 0.07; // 8th between beats, slightly quieter
const HAT_HIGHPASS_HZ = 7000;
const HAT_DECAY_SEC = 0.04;
const NOISE_BUF_SEC = 0.25; // shared white-noise buffer (snare + hats)

/**
 * Pure: signed distance (ms) from t to the nearest beat on a grid.
 * Negative offset = early, positive = late.
 */
export function nearestBeatOffset(tMs, firstBeatMs, beatDurMs) {
  const beatsFloat = (tMs - firstBeatMs) / beatDurMs;
  const beatIndex = Math.round(beatsFloat);
  return { beatIndex, offsetMs: (beatsFloat - beatIndex) * beatDurMs };
}

export class BeatClock {
  constructor({ bpm = DEFAULT_BPM } = {}) {
    this.bpm = bpm;
    this.beatDurMs = 60000 / bpm;
    this.running = false;
    this.actx = null;
    this.epochPerfMs = 0; // performance.now() at actx.currentTime === 0
    this.outputLatencyMs = 0;
    this.t0Sec = 0; // audio time of beat 0
    this.nextBeatSec = 0;
    this.nextBeatIndex = 0;
    this.timer = null;
  }

  async start() {
    if (this.running) return;
    this.actx = new AudioContext();
    if (this.actx.state === "suspended") await this.actx.resume();
    // Map the audio clock to performance.now() — sampled together, once.
    this.epochPerfMs = performance.now() - this.actx.currentTime * 1000;
    this.outputLatencyMs =
      (this.actx.outputLatency || this.actx.baseLatency || 0) * 1000;
    this.t0Sec = this.actx.currentTime + FIRST_BEAT_DELAY_SEC;
    this.nextBeatSec = this.t0Sec;
    this.nextBeatIndex = 0;
    this.noiseBuf = this.#makeNoiseBuffer(); // shared by snare + hats
    this.running = true;
    this.timer = setInterval(() => this.#tick(), LOOKAHEAD_MS);
  }

  stop() {
    if (!this.running) return;
    this.running = false;
    clearInterval(this.timer);
    this.actx.close();
    this.actx = null;
  }

  #tick() {
    // Re-estimate the audio->perf mapping (smoothed) so the two hardware
    // clocks can't drift apart over long sessions.
    const sample = performance.now() - this.actx.currentTime * 1000;
    this.epochPerfMs += (sample - this.epochPerfMs) * EPOCH_SMOOTH;
    while (this.nextBeatSec < this.actx.currentTime + SCHEDULE_AHEAD_SEC) {
      this.#drumBeat(this.nextBeatSec, this.nextBeatIndex);
      this.nextBeatSec += this.beatDurMs / 1000;
      this.nextBeatIndex++;
    }
  }

  /**
   * One beat of the bar pattern, on the SAME grid the judging uses:
   * kick on beats 1 & 3, snare on 2 & 4, hi-hat on every 8th (the beat
   * itself + the off-beat halfway to the next).
   */
  #drumBeat(tSec, beatIndex) {
    const posInBar = beatIndex % 4;
    if (posInBar === 0 || posInBar === 2) this.#kick(tSec);
    else this.#snare(tSec);
    this.#hat(tSec, HAT_GAIN);
    this.#hat(tSec + this.beatDurMs / 2000, HAT_OFFBEAT_GAIN);
  }

  #kick(tSec) {
    const osc = this.actx.createOscillator();
    const gain = this.actx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(KICK_FREQ_START_HZ, tSec);
    osc.frequency.exponentialRampToValueAtTime(
      KICK_FREQ_END_HZ,
      tSec + KICK_DECAY_SEC * 0.6,
    );
    gain.gain.setValueAtTime(KICK_GAIN, tSec);
    gain.gain.exponentialRampToValueAtTime(0.001, tSec + KICK_DECAY_SEC);
    osc.connect(gain);
    gain.connect(this.actx.destination);
    osc.start(tSec);
    osc.stop(tSec + KICK_DECAY_SEC + 0.02);
  }

  #snare(tSec) {
    // Noise burst through a highpass...
    const noise = this.actx.createBufferSource();
    noise.buffer = this.noiseBuf;
    const filter = this.actx.createBiquadFilter();
    filter.type = "highpass";
    filter.frequency.value = 1500;
    const nGain = this.actx.createGain();
    nGain.gain.setValueAtTime(SNARE_GAIN, tSec);
    nGain.gain.exponentialRampToValueAtTime(0.001, tSec + SNARE_DECAY_SEC);
    noise.connect(filter);
    filter.connect(nGain);
    nGain.connect(this.actx.destination);
    noise.start(tSec);
    noise.stop(tSec + SNARE_DECAY_SEC + 0.02);
    // ...plus a short tonal body underneath.
    const osc = this.actx.createOscillator();
    const oGain = this.actx.createGain();
    osc.type = "triangle";
    osc.frequency.value = SNARE_TONE_HZ;
    oGain.gain.setValueAtTime(SNARE_GAIN * 0.6, tSec);
    oGain.gain.exponentialRampToValueAtTime(0.001, tSec + SNARE_DECAY_SEC * 0.7);
    osc.connect(oGain);
    oGain.connect(this.actx.destination);
    osc.start(tSec);
    osc.stop(tSec + SNARE_DECAY_SEC);
  }

  #hat(tSec, gainLevel) {
    const noise = this.actx.createBufferSource();
    noise.buffer = this.noiseBuf;
    const filter = this.actx.createBiquadFilter();
    filter.type = "highpass";
    filter.frequency.value = HAT_HIGHPASS_HZ;
    const gain = this.actx.createGain();
    gain.gain.setValueAtTime(gainLevel, tSec);
    gain.gain.exponentialRampToValueAtTime(0.001, tSec + HAT_DECAY_SEC);
    noise.connect(filter);
    filter.connect(gain);
    gain.connect(this.actx.destination);
    noise.start(tSec);
    noise.stop(tSec + HAT_DECAY_SEC + 0.01);
  }

  #makeNoiseBuffer() {
    const len = Math.floor(this.actx.sampleRate * NOISE_BUF_SEC);
    const buf = this.actx.createBuffer(1, len, this.actx.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    return buf;
  }

  /** performance.now()-time (ms) at which beat 0 is HEARD. */
  firstBeatPerfMs() {
    // Read outputLatency LIVE: Chrome reports 0 right after context
    // creation and only fills it in once audio is flowing, so the one-time
    // sample from start() judged against the SCHEDULED beat instead of the
    // heard one (player had to press early). Used by judge() only.
    const outMs =
      (this.actx.outputLatency || this.actx.baseLatency || 0) * 1000;
    return this.epochPerfMs + this.t0Sec * 1000 + outMs;
  }

  /**
   * Visual phase for the beat indicator — derived from the audio clock.
   * Call from a paint loop; the paint loop supplies no timing of its own.
   */
  getPhase() {
    if (!this.running) return { beatsFloat: -1, beatIndex: -1, phase: 0 };
    const beatsFloat =
      ((this.actx.currentTime - this.t0Sec) * 1000 - this.outputLatencyMs) /
      this.beatDurMs;
    const beatIndex = Math.floor(beatsFloat);
    return { beatsFloat, beatIndex, phase: beatsFloat - beatIndex };
  }

  /**
   * On-beat judgment for an onset timestamp (performance.now() ms — the
   * detector's clock). userOffsetMs comes from tap-to-beat calibration and
   * absorbs the perceptual residue on top of the clock mapping.
   */
  judge(tPerfMs, userOffsetMs = 0) {
    const { beatIndex, offsetMs } = nearestBeatOffset(
      tPerfMs,
      this.firstBeatPerfMs(),
      this.beatDurMs,
    );
    const adjustedMs = offsetMs - userOffsetMs;
    return {
      beatIndex,
      offsetMs: adjustedMs,
      rawOffsetMs: offsetMs,
      onBeat: Math.abs(adjustedMs) <= ONBEAT_WINDOW_MS,
    };
  }
}
