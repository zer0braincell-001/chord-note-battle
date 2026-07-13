// G3a greybox UI — DOM only. Logic lives in beatclock.js / combat.js /
// midi-detector.js. Radial layout (mode1.md §8b): player at the center,
// ring = beat reference, enemies approach from random angles; their
// distance to the ring IS the timer (combat keeps it in beats, this file
// maps beats -> pixels). Labels never rotate — always upright for scanning.
// The paint loop is rAF but takes ALL timing from the beat clock.
// G3a chrome: player HP pips, score counter, director phase label,
// game-over overlay + restart.
// G3b: note-enemies (bare pitch label, distinct shape); chord labels get
// an EXPLICIT suffix (Cmaj/Amin) so a bare letter always means a note.
// G3c PIVOT: chords are the per-bar ARM indicator (prominent #bar-chord,
// dim=unarmed / lit=armed), not enemies — chord-enemy rendering removed;
// note-enemies are the only arena enemies; minimal "locked" feedback
// teaches the gate. judgeBeat/gridBeatOffset/ONBEAT_WINDOW_MS left intact
// (unused by the game since G3c; timing-cal machinery still uses
// gridBeatOffset).

import { PITCH_NAMES } from "../midi-chord.js";
import { NOTE_TIMER_BEATS } from "./combat.js"; // render-only: urgency ramp scale

// --- UI-1 pitch-class color map (render only — never used for logic). ---
// 12 entries, enharmonics share a color; key-agnostic so multi-key later
// changes nothing here. ONLY enemies get full chroma; ring/HUD/bg/chord
// indicator stay desaturated so the colored sprites pop.
// Colorblind: alt palettes plug into PITCH_COLOR_MODES (luminance-order +
// the letter label are the real backup, not hue alone). "deutan"/"protan"
// slots fall back to normal until designed — one table, no scattered hues.
const PITCH_COLOR_MODES = {
  normal: [
    "#FF5757", "#F5792A", "#FFC93A", "#A9DE3F", "#46E06A", "#23C79A",
    "#33CFE0", "#3D8CF0", "#7A78FF", "#B268FF", "#E85CD6", "#FF5C9E",
  ],
};

/** Render-only: pitch class (0..11 or letter) -> display color. */
export function getPitchColor(pc, mode = "normal") {
  const idx = typeof pc === "number" ? pc : PITCH_NAMES.indexOf(pc);
  const palette = PITCH_COLOR_MODES[mode] || PITCH_COLOR_MODES.normal;
  return palette[((idx % 12) + 12) % 12];
}

// Urgency ramp (continuous, redundant with position): closer to the ring
// -> bigger, brighter, slightly warmer. Pure render, driven per frame.
const URGENCY_SCALE_MIN = 0.8;
const URGENCY_SCALE_MAX = 1.3;
const URGENCY_BRIGHT_MIN = 0.85;
const URGENCY_BRIGHT_MAX = 1.4;
const URGENCY_WARM_DEG = -12; // slight hue shift toward warm at the ring

const FLASH_MS = 450;
const PROJECTILE_TRAVEL_MS = 200; // aesthetics only — identity is instant
const HIT_FLASH_MS = 200;
const DEATH_ANIM_MS = 250;
const RING_RADIUS_PX = 85;
const PX_PER_BEAT = 16; // beats-to-pixels mapping (render-only concern)
const URGENT_BEATS = 2; // closer than this -> urgency styling

// On-beat tolerance — single source of truth for judging. Deliberately
// generous: this is a chord trainer, not Guitar Hero.
export const ONBEAT_WINDOW_MS = 150;

// Timing-offset calibration: MIDI removed INPUT latency, not OUTPUT — the
// beat reaches the player's ears/eyes ~100-200 ms after the AudioContext
// grid (~179 ms measured live). Measured by playing along; median of hits;
// persisted per device. (mode1.md §7)
const TIMING_CAL_KEY = "pcg-timing-cal-v1";
const CAL_HITS = 12;
const CAL_MIN_GAP_MS = 200; // one sample per strike, not per chord note
export const FINE_TUNE_RANGE_MS = 100; // manual slider range, ± ms

/**
 * Pure: display label for a chord — ALWAYS an explicit suffix ("Cmaj",
 * "Amin"), never a bare letter, so bare letters are reserved for notes.
 * Internal names in combat.js stay "C"/"Am"; this is render-only remapping.
 */
export function chordDisplayName(name, quality) {
  if (quality === "major") return `${name}maj`;
  if (quality === "minor") return `${name.slice(0, -1)}min`; // "Am" -> "Amin"
  return name; // dim/aug/7th already carry explicit suffixes
}

/** Display label for any enemy: note/hold = bare pitch, chord = suffix. */
export function enemyLabel(enemy) {
  return enemy.note ?? chordDisplayName(enemy.chord, enemy.quality);
}

/** Pure: median (input unchanged). */
export function median(values) {
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/**
 * Pure: offset (ms) from a performance.now()-space timestamp to the NEAREST
 * beat on the AudioContext scheduling grid (converted via epochPerfMs, the
 * same mapping the scheduler uses), folded to [-beatDur/2, +beatDur/2].
 */
export function gridBeatOffset(tPerfMs, epochPerfMs, t0Sec, beatDurMs) {
  const audioMs = tPerfMs - epochPerfMs;
  const sinceFirstBeat = audioMs - t0Sec * 1000;
  let offset = sinceFirstBeat % beatDurMs;
  if (offset < 0) offset += beatDurMs;
  if (offset > beatDurMs / 2) offset -= beatDurMs;
  return offset;
}

export class GameUi {
  constructor({ clock, midi }) {
    this.clock = clock;
    this.midi = midi;
    this.combat = null;
    this.lastBeatIndex = -1;
    this.lastOffBeatIndex = -1;
    this.colorMode = "normal"; // pitch palette mode (alt = colorblind slot)
    const storedCal = loadTimingCal();
    this.calMedianMs = storedCal.medianMs;
    this.calFineMs = storedCal.fineMs;
    this.calibrated = storedCal.medianMs !== 0; // stored cal counts
    this.cal = null; // { samples: number[], lastSampleMs } while calibrating
    this.enemyEls = new Map(); // enemy id -> DOM element
    // UI-2 flow: SETUP (chrome visible, must finish MIDI + calibration) ->
    // READY (chrome collapsed, ghosted arena, big Start) -> PLAYING.
    // Pure UI state — setup logic itself is unchanged, just grouped.
    this.flow = "setup";
    document.body.dataset.flow = "setup";

    this.gameEl = document.getElementById("game");
    this.midiConnectBtn = document.getElementById("midi-connect");
    this.midiDeviceSel = document.getElementById("midi-device");
    this.midiStatusEl = document.getElementById("midi-status");
    this.midiNotesEl = document.getElementById("midi-notes");
    this.startBtn = document.getElementById("game-start");
    this.timingCalBtn = document.getElementById("timing-cal");
    this.timingCalLabel = document.getElementById("timing-cal-label");
    this.fineTuneEl = document.getElementById("fine-tune");
    this.beatLamp = document.getElementById("beat-lamp");
    this.beatCount = document.getElementById("beat-count");
    this.arenaEl = document.getElementById("arena");
    this.ringEl = document.getElementById("ring");
    this.projectileEl = document.getElementById("projectile");
    this.resultFlashEl = document.getElementById("result-flash");
    this.gameHintEl = document.getElementById("game-hint");
    this.barChordEl = document.getElementById("bar-chord");
    this.playerHpEl = document.getElementById("player-hp");
    this.scoreEl = document.getElementById("game-score");
    this.noteAccEl = document.getElementById("note-acc");
    this.gameoverEl = document.getElementById("gameover-overlay");
    this.gameoverScoreEl = document.getElementById("gameover-score");
    this.restartBtn = document.getElementById("restart-btn");
    this.restartBtn.addEventListener("click", () => this.restart());
    this.setupDoneBtn = document.getElementById("setup-done");
    this.setupDoneBtn.addEventListener("click", () => this.#setFlow("ready"));
    this.playBtn = document.getElementById("play-btn");
    this.playBtn.addEventListener("click", () => this.#startPlaying());
    this.settingsBtn = document.getElementById("settings-btn");
    this.settingsBtn.addEventListener("click", () => this.#toSetup());
    document
      .getElementById("gameover-settings")
      .addEventListener("click", () => this.#toSetup());
    this.fullscreenBtn = document.getElementById("fullscreen-btn");
    this.fullscreenBtn.addEventListener("click", () => {
      // User-gesture toggle only — starting the game never forces it.
      if (document.fullscreenElement) document.exitFullscreen();
      else document.documentElement.requestFullscreen().catch(() => {});
    });
    document.addEventListener("fullscreenchange", () => {
      // Esc-exit lands here too — label sync only, no state to repair.
      this.fullscreenBtn.textContent = document.fullscreenElement
        ? "exit fullscreen"
        : "fullscreen";
    });

    this.ringEl.style.width = `${RING_RADIUS_PX * 2}px`;
    this.ringEl.style.height = `${RING_RADIUS_PX * 2}px`;

    this.midiConnectBtn.addEventListener("click", () => this.connectMidi());
    this.midiDeviceSel.addEventListener("change", () => {
      const status = this.midi.setDevice(this.midiDeviceSel.value);
      this.midiStatusEl.textContent = `MIDI: ${status.device.name}`;
    });
    this.startBtn.addEventListener("click", () => this.toggleBeat());
    this.timingCalBtn.addEventListener("click", () => this.startTimingCal());
    this.fineTuneEl.value = String(this.calFineMs);
    this.fineTuneEl.addEventListener("input", () => {
      this.calFineMs = Number(this.fineTuneEl.value);
      saveTimingCal(this.calMedianMs, this.calFineMs);
      this.renderCalLabel();
    });
    this.renderCalLabel();
    this.#updateReadiness();

    // G3e hold wiring: physical key state -> combat, as pitch letters.
    // Starts are gated like other inputs; ends always flow so a release
    // during calibration can't leave a pitch stuck "held".
    this.midi.onNoteHoldStart((midiNote) => {
      if (this.clock.running && this.combat && !this.cal && this.#playing) {
        this.combat.noteHoldStart(PITCH_NAMES[midiNote % 12]);
      }
    });
    this.midi.onNoteHoldEnd((midiNote) => {
      if (this.combat) this.combat.noteHoldEnd(PITCH_NAMES[midiNote % 12]);
    });

    requestAnimationFrame(() => this.#paint());
  }

  setCombat(combat) {
    this.combat = combat;
    this.renderHud();
  }

  restart() {
    this.combat.reset();
    this.#clearEnemies();
    this.gameoverEl.hidden = true;
    this.renderHud();
    this.gameHintEl.textContent = "Restarted. Defend the ring.";
  }

  // --- UI-2 flow state (render/visibility only; setup logic unchanged) ---

  #setFlow(flow) {
    this.flow = flow;
    this.gameEl.dataset.flow = flow;
    // Mirrored on <body> so page-level chrome OUTSIDE #game (title, mic
    // demo remnants, separators) can collapse per state too (UI-3b).
    document.body.dataset.flow = flow;
  }

  get #playing() {
    return this.flow === "playing";
  }

  /** Ready gate: MIDI connected + timing calibrated (stored counts). */
  #updateReadiness() {
    const ready = this.midi.running && this.calibrated;
    this.setupDoneBtn.disabled = !ready;
    this.setupDoneBtn.textContent = ready
      ? "Ready →"
      : "Ready (connect MIDI + calibrate first)";
  }

  async #startPlaying() {
    if (!this.clock.running) {
      await this.clock.start();
      this.startBtn.textContent = "Stop beat";
    }
    if (this.combat) this.combat.reset(); // fresh run, re-anchored to clock
    this.#clearEnemies();
    this.gameoverEl.hidden = true;
    this.renderHud();
    this.#setFlow("playing");
  }

  #toSetup() {
    if (this.combat) this.combat.reset();
    this.#clearEnemies();
    this.gameoverEl.hidden = true;
    this.renderHud();
    this.#setFlow("setup");
    this.#updateReadiness();
  }

  /** @param lostPip index of a pip that was JUST lost (animates out). */
  renderHud(lostPip = -1) {
    if (!this.combat) return;
    const c = this.combat;
    const hp = Math.max(0, c.playerHp);
    this.playerHpEl.replaceChildren(
      ...Array.from({ length: c.playerMaxHp }, (_, i) => {
        const pip = document.createElement("span");
        pip.textContent = i < hp ? "●" : "○";
        pip.className = i < hp ? "pip" : "pip pip-empty";
        if (i === lostPip) pip.classList.add("pip-lost");
        return pip;
      }),
    );
    this.scoreEl.textContent = `score ${c.score}`;
    this.noteAccEl.textContent =
      `acc ${c.noteHits}/${c.noteAttempts} (${Math.round(c.noteAccuracy * 100)}%)`;
    // Phase has no text label — it's encoded in arena bg / ring temperature.
    this.arenaEl.dataset.phase = c.lastPhaseName || "calm";
    this.barChordEl.textContent = c.barChord
      ? chordDisplayName(c.barChord.name, c.barChord.quality)
      : "—";
    this.barChordEl.classList.toggle("armed", c.armed);
    this.barChordEl.classList.toggle("unarmed", !c.armed);
  }

  async connectMidi() {
    this.midiConnectBtn.disabled = true;
    try {
      const status = await this.midi.start();
      this.midiStatusEl.textContent = `MIDI: ${status.device.name}`;
      if (status.devices.length > 1) {
        this.midiDeviceSel.replaceChildren(
          ...status.devices.map((d) => {
            const opt = document.createElement("option");
            opt.value = d.id;
            opt.textContent = d.name;
            return opt;
          }),
        );
        this.midiDeviceSel.hidden = false;
      }
      this.gameHintEl.textContent =
        "MIDI connected (release the sustain pedal). Start the beat, " +
        "calibrate timing, then hit Ready.";
      this.#updateReadiness();
    } catch (err) {
      this.midiConnectBtn.disabled = false;
      this.midiStatusEl.textContent = `MIDI: ${err.message}`;
    }
  }

  async toggleBeat() {
    if (this.clock.running) {
      this.clock.stop();
      this.startBtn.textContent = "Start beat";
      this.gameHintEl.textContent = "Beat stopped.";
      this.lastBeatIndex = -1;
      this.lastOffBeatIndex = -1;
      if (this.combat) this.combat.reset();
      this.#clearEnemies();
      this.gameoverEl.hidden = true;
      this.renderHud();
      return;
    }
    if (this.combat) this.combat.reset();
    this.#clearEnemies();
    this.gameoverEl.hidden = true;
    this.renderHud();
    await this.clock.start();
    this.startBtn.textContent = "Stop beat";
    this.gameHintEl.textContent =
      "Beat running. Play an enemy's chord to strike it — on the click.";
  }

  // --- timing-offset calibration (play-along, mode1.md §7) ---

  startTimingCal() {
    if (!this.clock.running || !this.midi.running) {
      this.gameHintEl.textContent =
        "Connect MIDI and start the beat first, then calibrate timing.";
      return;
    }
    this.cal = { samples: [], lastSampleMs: -Infinity };
    this.timingCalBtn.disabled = true;
    this.gameHintEl.textContent =
      `Timing calibration: play any note/chord ON each beat — 0/${CAL_HITS}`;
  }

  /** Per noteOn (from MidiDetector) — only consumed while calibrating. */
  notifyNoteOn(tPerfMs) {
    if (!this.cal || !this.clock.running) return;
    if (tPerfMs - this.cal.lastSampleMs < CAL_MIN_GAP_MS) return;
    this.cal.lastSampleMs = tPerfMs;
    const { epochPerfMs, t0Sec, beatDurMs } = this.clock;
    const raw = gridBeatOffset(tPerfMs, epochPerfMs, t0Sec, beatDurMs);
    this.cal.samples.push(raw);
    const n = this.cal.samples.length;
    this.gameHintEl.textContent =
      `Timing calibration: ${n}/${CAL_HITS} ` +
      `(last raw ${raw >= 0 ? "+" : ""}${raw.toFixed(0)} ms)`;
    if (n >= CAL_HITS) this.#finishTimingCal();
  }

  #finishTimingCal() {
    this.calMedianMs = median(this.cal.samples);
    this.cal = null;
    this.calibrated = true;
    this.timingCalBtn.disabled = false;
    saveTimingCal(this.calMedianMs, this.calFineMs);
    this.renderCalLabel();
    this.#updateReadiness();
    this.gameHintEl.textContent =
      "Timing calibrated. Play at the beat you FEEL — it should read ~0 ms.";
  }

  effectiveCalMs() {
    return this.calMedianMs + this.calFineMs;
  }

  renderCalLabel() {
    const med = this.calMedianMs;
    this.timingCalLabel.textContent =
      (med === 0
        ? "timing: not calibrated"
        : `timing: cal ${med >= 0 ? "+" : ""}${med.toFixed(0)} ms`) +
      ` · fine ${this.calFineMs >= 0 ? "+" : ""}${this.calFineMs} ms`;
  }

  /** On-beat judgment on the AudioContext grid, calibration applied. */
  judgeBeat(tPerfMs) {
    if (!this.clock.running) {
      return { offsetMs: 0, rawOffsetMs: 0, onBeat: false, beatIndex: -1 };
    }
    const { epochPerfMs, t0Sec, beatDurMs } = this.clock;
    const rawOffsetMs = gridBeatOffset(tPerfMs, epochPerfMs, t0Sec, beatDurMs);
    const offsetMs = rawOffsetMs - this.effectiveCalMs();
    const beatIndex = Math.round(
      (tPerfMs - epochPerfMs - t0Sec * 1000) / beatDurMs,
    );
    return {
      offsetMs,
      rawOffsetMs,
      onBeat: Math.abs(offsetMs) <= ONBEAT_WINDOW_MS,
      beatIndex,
    };
  }

  // --- detector entry points (wired from main.js) ---

  notifyChord(event) {
    if (this.clock.running && this.combat && !this.cal && this.#playing) {
      this.combat.handleChord(event);
    }
  }

  notifyNote(event) {
    // Same guards as chords: ignored while calibrating (single notes are
    // the calibration input), while the clock is stopped, and outside the
    // PLAYING flow state (setup/ready screens must not touch the game).
    if (this.clock.running && this.combat && !this.cal && this.#playing) {
      this.combat.handleNote(event);
    }
  }

  renderMidiNotes(notes) {
    this.midiNotesEl.textContent = notes.length
      ? `notes: ${notes.map(noteName).join(" ")}`
      : "";
  }

  // --- combat event rendering (enemies are data; this is just skin) ---

  onCombatEvent(e) {
    switch (e.type) {
      case "spawn":
        this.#createEnemyEl(e.enemy);
        break;
      case "barchord":
        // armed persists across mid-block bars and drops only when the
        // identity changes (e.changed) — combat handles that; this is pure
        // render. The comping ignore-set is never cleared here — held
        // notes stay excluded and drain naturally on their noteOffs.
        this.renderHud();
        break;
      case "armed":
        // Comping fix (G3c.1): exclude the still-held arm-chord notes from
        // cluster counting so single melody notes read as note events.
        this.midi.setIgnoredNotes(new Set(e.notes));
        this.renderHud();
        // Juice 1/3 — arm-confirm: the indicator "clicks" to armed (snap
        // pulse); the old text flash is gone.
        this.#retrigger(this.barChordEl, "arm-snap");
        break;
      case "locked": {
        // Minimal "there is a gate" feedback: dim-pulse the matching enemy
        // (if any, tap or hold) + a hint naming the bar chord.
        const target = this.combat.enemies.find(
          (en) => en.note === e.got,
        );
        if (target) {
          const el = this.enemyEls.get(target.id);
          if (el) this.#pulseClass(el, "locked-flash");
        }
        const bc = this.combat.barChord;
        this.#flash(
          this.resultFlashEl,
          `locked — play ${bc ? chordDisplayName(bc.name, bc.quality) : "the bar chord"} first`,
          "meh",
        );
        break;
      }
      case "notekill": {
        // Mode B: identity only — no on/off verdict to show, by design.
        this.#fireProjectile(e.enemy.id);
        this.#killPop(e.enemy.id); // juice 2/3: short pop (scale+fade)
        this.#flash(this.resultFlashEl, `${e.enemy.note} down!`, "good");
        this.renderHud();
        break;
      }
      case "notemiss":
        this.#flash(
          this.resultFlashEl,
          `miss — note ${e.got} matches no enemy`,
          "bad",
        );
        this.renderHud(); // attempts moved (G3d accuracy)
        break;
      case "holdkill": {
        this.#fireProjectile(e.enemy.id);
        this.#killPop(e.enemy.id);
        this.#flash(this.resultFlashEl, `${e.enemy.note} held — down!`, "good");
        this.renderHud();
        break;
      }
      case "holdhint":
        this.#flash(this.resultFlashEl, `hold ${e.enemy.note}!`, "meh");
        break;
      case "breach": {
        const el = this.enemyEls.get(e.enemy.id);
        this.enemyEls.delete(e.enemy.id);
        if (el) {
          el.classList.add("breach");
          setTimeout(() => el.remove(), DEATH_ANIM_MS);
        }
        this.#flash(
          this.resultFlashEl,
          `breach — ${enemyLabel(e.enemy)} got through (−1 HP)`,
          "bad",
        );
        // Juice 3/3 — HP loss: the lost pip animates out + a short red
        // flash along the arena edge.
        this.renderHud(e.playerHp); // index of the pip just lost
        this.#retrigger(this.arenaEl, "hp-flash");
        break;
      }
      case "phase":
        this.renderHud();
        break;
      case "gameover": {
        const c = this.combat;
        this.gameoverScoreEl.textContent =
          `score ${e.score} · acc ${c.noteHits}/${c.noteAttempts} ` +
          `(${Math.round(c.noteAccuracy * 100)}%)`;
        this.gameoverEl.hidden = false;
        this.renderHud();
        break;
      }
    }
  }

  #createEnemyEl(enemy) {
    // Notation-convention sprites (UI-1): tap = FILLED note-head + stem,
    // hold = HOLLOW note-head (+ the conic progress ring). Fill/outline =
    // pitch-class color via one CSS var; label letter carries a dark halo.
    const el = document.createElement("div");
    el.className = enemy.kind === "hold" ? "enemy kind-hold" : "enemy kind-note";
    el.style.setProperty("--pc", getPitchColor(enemy.note, this.colorMode));
    const label = document.createElement("span");
    label.className = "enemy-label"; // never rotated — always upright
    label.textContent = enemyLabel(enemy);
    const head = document.createElement("div");
    head.className = "note-head";
    const stem = document.createElement("div");
    stem.className = "stem";
    head.append(stem);
    if (enemy.kind === "hold") {
      const ring = document.createElement("div");
      ring.className = "hold-ring"; // progress fill, updated per frame
      head.append(ring);
    }
    el.append(label, head);
    this.arenaEl.appendChild(el);
    this.enemyEls.set(enemy.id, el);
    this.#positionEnemy(enemy, el);
  }

  // beats -> pixels happens HERE only; the combat engine never sees axes.
  #positionEnemy(enemy, el) {
    const cx = this.arenaEl.clientWidth / 2;
    const cy = this.arenaEl.clientHeight / 2;
    const r = RING_RADIUS_PX + Math.max(0, enemy.distanceToRing) * PX_PER_BEAT;
    el.style.left = `${cx + Math.cos(enemy.angle) * r}px`;
    el.style.top = `${cy + Math.sin(enemy.angle) * r}px`;
    el.classList.toggle("urgent", enemy.distanceToRing <= URGENT_BEATS);
    // Continuous urgency ramp: scale + brightness + slight warmth.
    const u = Math.max(
      0,
      Math.min(1, 1 - enemy.distanceToRing / NOTE_TIMER_BEATS),
    );
    const scale = URGENCY_SCALE_MIN + (URGENCY_SCALE_MAX - URGENCY_SCALE_MIN) * u;
    const bright =
      URGENCY_BRIGHT_MIN + (URGENCY_BRIGHT_MAX - URGENCY_BRIGHT_MIN) * u;
    el.style.transform = `translate(-50%, -50%) scale(${scale.toFixed(3)})`;
    el.style.filter =
      `brightness(${bright.toFixed(3)}) saturate(${(1 + 0.3 * u).toFixed(3)}) ` +
      `hue-rotate(${(URGENCY_WARM_DEG * u).toFixed(1)}deg)`;
    if (enemy.kind === "hold") {
      const ring = el.querySelector(".hold-ring");
      if (ring) {
        const frac = Math.min(1, enemy.holdProgress / enemy.holdBeats);
        const color = getPitchColor(enemy.note, this.colorMode);
        ring.style.background =
          `conic-gradient(${color} ${frac * 360}deg, rgba(255,255,255,0.12) 0)`;
      }
    }
  }

  #clearEnemies() {
    for (const el of this.enemyEls.values()) el.remove();
    this.enemyEls.clear();
    this.projectileEl.hidden = true;
  }

  #fireProjectile(targetId) {
    const targetEl = this.enemyEls.get(targetId);
    if (!targetEl) return;
    const p = this.projectileEl;
    p.hidden = false;
    p.className = "";
    p.style.transitionDuration = "0ms";
    p.style.left = "50%";
    p.style.top = "50%";
    void p.offsetWidth;
    p.style.transitionDuration = `${PROJECTILE_TRAVEL_MS}ms`;
    p.style.left = targetEl.style.left;
    p.style.top = targetEl.style.top;
    p.classList.add("fly");
  }

  #pulseClass(el, cls) {
    el.classList.add(cls);
    setTimeout(() => el.classList.remove(cls), HIT_FLASH_MS);
  }

  /** Restart a CSS animation class even if it's already applied. */
  #retrigger(el, cls) {
    el.classList.remove(cls);
    void el.offsetWidth;
    el.classList.add(cls);
  }

  /** Kill juice: detach the enemy element with a short pop (scale+fade). */
  #killPop(enemyId) {
    const el = this.enemyEls.get(enemyId);
    this.enemyEls.delete(enemyId);
    if (!el) return;
    el.classList.add("pop");
    setTimeout(() => el.remove(), DEATH_ANIM_MS);
  }

  #flash(el, text, cls) {
    el.textContent = text;
    el.className = `flash ${cls}`;
    clearTimeout(el._t);
    el._t = setTimeout(() => {
      el.className = "flash";
    }, FLASH_MS);
  }

  // Paint loop: rAF repaints, the audio clock supplies all timing.
  #paint() {
    if (this.clock.running) {
      const { beatsFloat, beatIndex, phase } = this.clock.getPhase();
      const pulsing = beatIndex >= 0 && phase < 0.2;
      this.beatLamp.classList.toggle("pulse", pulsing);
      this.beatLamp.classList.toggle(
        "accent",
        beatIndex >= 0 && beatIndex % 4 === 0,
      );
      this.ringEl.classList.toggle("ring-pulse", pulsing); // ring marks the beat
      if (beatIndex >= 0) {
        this.beatCount.textContent =
          `bar ${Math.floor(beatIndex / 4) + 1} · beat ${(beatIndex % 4) + 1}`;
        const gameActive = this.combat && !this.cal && this.#playing;
        while (this.lastBeatIndex < beatIndex) {
          this.lastBeatIndex++;
          if (gameActive) {
            // Clock beat index = the single source of bars (G3c.3 fix B).
            this.combat.beatTick(this.lastBeatIndex, performance.now());
          }
        }
        // Off-beat k lives at beatsFloat = k + 0.5 — note-enemy spawn slots.
        const offBeatIndex = Math.floor(beatsFloat - 0.5);
        while (this.lastOffBeatIndex < offBeatIndex) {
          this.lastOffBeatIndex++;
          if (gameActive) {
            this.combat.offBeatTick(this.lastOffBeatIndex, performance.now());
          }
        }
        if (gameActive) {
          this.combat.advance(beatsFloat); // frozen while calibrating/setup
          for (const enemy of this.combat.enemies) {
            const el = this.enemyEls.get(enemy.id);
            if (el) this.#positionEnemy(enemy, el);
          }
        }
      }
    }
    requestAnimationFrame(() => this.#paint());
  }
}

function noteName(n) {
  return `${PITCH_NAMES[n % 12]}${Math.floor(n / 12) - 1}`;
}

function loadTimingCal() {
  try {
    const stored = JSON.parse(localStorage.getItem(TIMING_CAL_KEY));
    return {
      medianMs: Number.isFinite(stored?.medianMs) ? stored.medianMs : 0,
      fineMs: Number.isFinite(stored?.fineMs) ? stored.fineMs : 0,
    };
  } catch {
    return { medianMs: 0, fineMs: 0 };
  }
}

function saveTimingCal(medianMs, fineMs) {
  try {
    localStorage.setItem(TIMING_CAL_KEY, JSON.stringify({ medianMs, fineMs }));
  } catch (err) {
    console.warn("Could not persist timing calibration:", err);
  }
}
