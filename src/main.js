// Phase 0 — mic proof-of-life: level meter + waveform.
// Phase 1 — live 12-bin chromagram.
// Phase 4 — this UI is now the FIRST CLIENT of the detector module: all
// audio, calibration, onset, and classification live in src/detector.js;
// this file only renders.

import { PITCH_CLASSES } from "./chroma.js";
import { ChordDetector, DEFAULT_THRESHOLD_DB } from "./detector.js";
import { BeatClock } from "./game/beatclock.js";
import { Combat } from "./game/combat.js";
import { GameUi } from "./game/ui.js";
import { MidiDetector } from "./midi-detector.js";

// Diagnostic logging (~4x/sec) of energy, pre-normalization chroma and
// loudest FFT bins, plus per-onset chord scores. Set to false to silence.
const DEBUG = true;
const DEBUG_LOG_INTERVAL_MS = 250;
const FLASH_MS = 150;
const ZERO_CHROMA = new Float32Array(12);
let lastDebugLog = 0;

const startBtn = document.getElementById("start-btn");
const calibrateBtn = document.getElementById("calibrate-btn");
const resetCalBtn = document.getElementById("reset-cal-btn");
const calStatusEl = document.getElementById("cal-status");
const statusEl = document.getElementById("status");
const metersEl = document.getElementById("meters");
const levelFill = document.getElementById("level-fill");
const levelDb = document.getElementById("level-db");
const canvas = document.getElementById("waveform");
const canvasCtx = canvas.getContext("2d");
const chromaEl = document.getElementById("chroma");
const onsetChromaEl = document.getElementById("onset-chroma");
const onsetCountEl = document.getElementById("onset-count");
const onsetFlashEl = document.getElementById("onset-flash");
const chordNameEl = document.getElementById("chord-name");
const chordConfEl = document.getElementById("chord-confidence");
const chordRankedEl = document.getElementById("chord-ranked");
const levelZoneEl = document.getElementById("level-zone");
const clipCountEl = document.getElementById("clip-count");

const detector = new ChordDetector();
let chromaFills = [];
let onsetChromaFills = [];
let onsetCount = 0;

// --- Chord Combat G1 wiring (logic in src/game/, this file only wires).
// Game input = MIDI (src/midi-detector.js); the mic ChordDetector above
// remains as the legacy audio demo only. ---
const beatClock = new BeatClock();
const midiDetector = new MidiDetector();
const gameUi = new GameUi({ clock: beatClock, midi: midiDetector });
const combat = new Combat({
  // G3c: no judge — chords ARM the bar (no timing judgment); timing-cal
  // machinery in ui.js stays for the arm-timing roadmap.
  onEvent: (e) => gameUi.onCombatEvent(e),
});
gameUi.setCombat(combat);
midiDetector.onChordDetected((event) => {
  gameUi.notifyChord(event);
  if (DEBUG) {
    console.log(
      `[midi chord @${event.timestamp.toFixed(0)}ms] ${event.name} ` +
        `notes=[${event.notes.join(",")}]`,
    );
  }
});
midiDetector.onNoteDetected((event) => {
  gameUi.notifyNote(event); // G3b note-target (single held note)
  if (DEBUG) {
    console.log(
      `[midi note @${event.timestamp.toFixed(0)}ms] ${event.note} ` +
        `(midi ${event.midiNote})`,
    );
  }
});
midiDetector.onNotesChange((notes) => gameUi.renderMidiNotes(notes));
midiDetector.onNoteOn((note, t) => gameUi.notifyNoteOn(t)); // timing cal

startBtn.addEventListener("click", startMic);
calibrateBtn.addEventListener("click", runCalibration);
resetCalBtn.addEventListener("click", () => {
  detector.resetCalibration();
  renderCalStatus();
});
renderCalStatus();

async function startMic() {
  startBtn.disabled = true;
  setStatus("Requesting microphone…");
  try {
    const { sampleRate, fftSize, binWidth } = await detector.start();
    chromaFills = buildChromaBars(chromaEl);
    onsetChromaFills = buildChromaBars(onsetChromaEl);
    metersEl.hidden = false;
    calibrateBtn.disabled = false;
    console.log(`FFT size ${fftSize}, bin width ${binWidth.toFixed(3)} Hz`);
    setStatus(
      `Mic live — ${sampleRate} Hz, FFT ${fftSize} ` +
        `(bin width ${binWidth.toFixed(2)} Hz). Play some notes.`,
    );
    detector.onFrame(handleFrame);
    detector.onChordDetected(handleChord);
    renderCalStatus();
  } catch (err) {
    startBtn.disabled = false;
    setStatus(`Mic error: ${err.name} — ${err.message}`);
  }
}

// statusEl owns the clip-count span; plain textContent writes would detach
// it, so re-append after every rewrite.
function setStatus(text) {
  statusEl.textContent = text;
  statusEl.appendChild(clipCountEl);
}

function runCalibration() {
  calibrateBtn.disabled = true;
  detector
    .calibrate()
    .then(() => renderCalStatus())
    .catch((err) => {
      calStatusEl.textContent = `Calibration failed: ${err.message}`;
    })
    .finally(() => {
      calibrateBtn.disabled = false;
    });
}

// --- detector event handlers (render only) ---

function handleFrame(frame) {
  updateLevelMeter(frame.rms);
  drawWaveform(frame.timeData);
  updateBars(chromaFills, frame.live ? frame.live.chroma : ZERO_CHROMA);
  updateLevelZoneUi(frame);
  if (frame.calibrating !== null) {
    calStatusEl.textContent =
      `Calibrating — stay silent… ${(frame.calibrating / 1000).toFixed(1)} s`;
  }
  if (frame.onset && frame.onset.isOnset) {
    onsetCount++;
    onsetCountEl.textContent = onsetCount;
    onsetFlashEl.classList.add("lit");
    setTimeout(() => onsetFlashEl.classList.remove("lit"), FLASH_MS);
    if (DEBUG) {
      const o = frame.onset;
      console.log(
        `[onset #${onsetCount}] t=${frame.timestamp.toFixed(0)}ms ` +
          `rms ${o.rmsDb.toFixed(1)}dB vs gate ${o.gateDb.toFixed(1)}dB ` +
          `rise +${o.rise.toFixed(1)}dB`,
      );
    }
  }
  if (DEBUG) logFrameDebug(frame);
}

function handleChord(event) {
  updateBars(onsetChromaFills, event.chroma);
  renderChordResult(event);
  if (DEBUG) {
    const vec = [...event.chroma]
      .map((v, i) => `${PITCH_CLASSES[i]}:${v.toFixed(3)}`)
      .join(" ");
    const scoreStr = event.ranked
      .map((s) => `${s.chord}${s.quality === "minor" ? "m" : ""}:${s.score.toFixed(3)}`)
      .join(" ");
    console.log(
      `[chord @${event.timestamp.toFixed(0)}ms] window ` +
        `+${event.captureWindow.startMs}..+${event.captureWindow.endMs}ms, ` +
        `avg chroma: ${vec}\n` +
        `[chord] ${event.name} — all 24: ${scoreStr}`,
    );
  }
}

function renderChordResult(event) {
  chordNameEl.textContent = event.name;
  chordNameEl.classList.toggle("uncertain", event.name === "uncertain");
  chordConfEl.textContent = `confidence ${event.confidence.toFixed(2)}`;
  chordRankedEl.replaceChildren(
    ...event.ranked.slice(0, 3).map((r) => {
      const li = document.createElement("li");
      li.textContent = `${r.name} — ${r.score.toFixed(3)}`;
      return li;
    }),
  );
}

function updateLevelZoneUi(frame) {
  if (frame.zone === "clipping") {
    setLevelZone("zone-high", "Too loud — move mic further away");
  } else if (frame.zone === "quiet") {
    setLevelZone("zone-low", "Too quiet — move mic closer");
  } else {
    setLevelZone("zone-good", "Input level OK");
  }
  clipCountEl.textContent = frame.clipCount > 0 ? ` — clips: ${frame.clipCount}` : "";
}

function setLevelZone(cls, text) {
  if (levelZoneEl.className === cls) return;
  levelZoneEl.className = cls;
  levelZoneEl.textContent = text;
}

function renderCalStatus() {
  const { calibration } = detector.getStatus();
  if (calibration) {
    calStatusEl.textContent =
      `Calibrated: silence threshold ${calibration.thresholdDb.toFixed(1)} dB ` +
      `(noise ${calibration.meanDb.toFixed(1)} ± ${calibration.stdDb.toFixed(1)} dB` +
      `${calibration.noiseFloorDb ? ", per-bin floor active" : ""}).`;
  } else {
    calStatusEl.textContent =
      `Not calibrated — using conservative default threshold ` +
      `${DEFAULT_THRESHOLD_DB} dB. Start the mic, stay silent, click Calibrate.`;
  }
}

function logFrameDebug(frame) {
  const now = performance.now();
  if (now - lastDebugLog < DEBUG_LOG_INTERVAL_MS) return;
  lastDebugLog = now;

  const margin = frame.rmsDb - frame.thresholdDb;
  const energyLine =
    `[energy] ${frame.rmsDb.toFixed(1)}dB vs thr ${frame.thresholdDb.toFixed(1)}dB ` +
    `${margin >= 0 ? "PASS(+" : "FAIL("}${margin.toFixed(1)}dB)`;

  if (!frame.live) {
    console.log(`${energyLine} — silent, chroma zeroed`);
    return;
  }

  const { raw, topBins, loBin, hiBin, binWidth, gateDb } = frame.live;
  const rawStr = [...raw]
    .map((v, i) => `${PITCH_CLASSES[i]}:${v.toFixed(3)}`)
    .join(" ");
  const binLines = topBins.map((b) => {
    const m = b.db - b.gateDb;
    return (
      `  ${b.freq.toFixed(1)}Hz ${b.db.toFixed(1)}dB→${b.pitchClass}` +
      ` peak=${b.isPeak ? "yes" : "no"}` +
      ` gate=${b.passedGate ? "PASS" : "FAIL"}` +
      `(${m >= 0 ? "+" : ""}${m.toFixed(1)}dB)`
    );
  });
  console.log(
    `${energyLine}\n[chroma raw] ${rawStr}\n` +
      `[range] bins ${loBin}-${hiBin} = ` +
      `${(loBin * binWidth).toFixed(1)}-${(hiBin * binWidth).toFixed(1)} Hz, ` +
      `base gate ${gateDb.toFixed(1)} dB\n` +
      binLines.join("\n"),
  );
}

// --- rendering helpers ---

function buildChromaBars(container) {
  return PITCH_CLASSES.map((name) => {
    const col = document.createElement("div");
    col.className = "chroma-col";
    const track = document.createElement("div");
    track.className = "chroma-track";
    const fill = document.createElement("div");
    fill.className = "chroma-fill";
    track.appendChild(fill);
    const label = document.createElement("span");
    label.textContent = name;
    col.append(track, label);
    container.appendChild(col);
    return fill;
  });
}

function updateBars(fills, chroma) {
  for (let i = 0; i < 12; i++) {
    fills[i].style.height = `${chroma[i] * 100}%`;
  }
}

function updateLevelMeter(rms) {
  const db = 20 * Math.log10(rms || 1e-8);
  // Map -60 dB..0 dB onto 0..100% of the meter track.
  const pct = Math.min(100, Math.max(0, ((db + 60) / 60) * 100));
  levelFill.style.width = `${pct}%`;
  levelDb.textContent = db <= -60 ? "-∞ dB" : `${db.toFixed(1)} dB`;
}

function drawWaveform(buf) {
  const { width, height } = canvas;
  canvasCtx.fillStyle = "#111827";
  canvasCtx.fillRect(0, 0, width, height);
  canvasCtx.strokeStyle = "#34d399";
  canvasCtx.lineWidth = 2;
  canvasCtx.beginPath();
  const step = width / buf.length;
  for (let i = 0; i < buf.length; i++) {
    const y = (1 - buf[i]) * (height / 2);
    if (i === 0) canvasCtx.moveTo(0, y);
    else canvasCtx.lineTo(i * step, y);
  }
  canvasCtx.stroke();
}
