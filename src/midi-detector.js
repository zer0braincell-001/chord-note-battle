// MIDI chord detector — the game layer's detector (replaces src/detector.js
// there; the audio DSP files stay but are no longer consumed by the game).
// Web MIDI API (navigator.requestMIDIAccess), vanilla JS, zero dependency.
//
// Identity is exact and ~0 ms. A short window (CHORD_WINDOW_MS) after the
// first noteOn of a cluster collects the rest of the chord before
// classifying — the MIDI equivalent of the audio capture window, ~6x
// shorter and exact.
//
// CLOCK NOTE (on-beat judging): MIDIMessageEvent.timeStamp is already in
// performance.now() space. The one-time audio-clock reconciliation
// (performance.now() ↔ AudioContext.currentTime + outputLatency) lives in
// the game's BeatClock (built in G1, re-smoothed per scheduler tick), so
// beatClock.judge(event.timestamp) is already consistent — no extra offset
// is needed here.

import { classifyChord, PITCH_NAMES } from "./midi-chord.js";

export const CHORD_WINDOW_MS = 60;

export class MidiDetector {
  #access = null;
  #input = null;
  #active = new Set(); // MIDI note numbers currently held
  #chordListeners = new Set();
  #notesListeners = new Set();
  #noteOnListeners = new Set();
  #noteTargetListeners = new Set();
  // Open chord-collection window: { t0, union, ignoredAtOpen, timer }.
  // union = every note active at window open OR noteOn'd during the window
  // (G3c.3 fix: staccato notes released before the window closes still
  // count — resolution reads the UNION, not a close-time snapshot).
  #window = null;
  #ignored = new Set(); // MIDI notes excluded from cluster counting (G3c.1)
  #heldSince = new Map(); // midiNote -> noteOn t (G3e hold-duration tracking)
  #holdStartListeners = new Set();
  #holdEndListeners = new Set();

  constructor() {
    this.running = false;
  }

  /**
   * Request MIDI access and attach to the first available input.
   * @returns {{ running, device: {id,name}|null, devices: Array<{id,name}> }}
   */
  async start() {
    if (this.running) return this.getStatus();
    if (!navigator.requestMIDIAccess) {
      throw new Error("Web MIDI API not available (use Chrome)");
    }
    this.#access = await navigator.requestMIDIAccess();
    const inputs = [...this.#access.inputs.values()];
    if (inputs.length === 0) {
      throw new Error("no MIDI input devices found — plug in the piano");
    }
    this.#attach(inputs[0]);
    this.running = true;
    return this.getStatus();
  }

  stop() {
    if (!this.running) return;
    this.running = false;
    if (this.#input) this.#input.onmidimessage = null;
    this.#input = null;
    if (this.#window) clearTimeout(this.#window.timer);
    this.#window = null;
    this.#active.clear();
    this.#ignored.clear();
    this.#heldSince.clear();
  }

  listDevices() {
    if (!this.#access) return [];
    return [...this.#access.inputs.values()].map((i) => ({
      id: i.id,
      name: i.name,
    }));
  }

  /** Switch to another input by id (from listDevices). */
  setDevice(id) {
    const input = [...this.#access.inputs.values()].find((i) => i.id === id);
    if (!input) throw new Error(`unknown MIDI device: ${id}`);
    this.#active.clear();
    this.#emitNotes();
    this.#attach(input);
    return this.getStatus();
  }

  /** @returns {() => void} unsubscribe */
  onChordDetected(listener) {
    this.#chordListeners.add(listener);
    return () => this.#chordListeners.delete(listener);
  }

  /** Fires on every noteOn/noteOff with the held notes (UI feedback). */
  onNotesChange(listener) {
    this.#notesListeners.add(listener);
    return () => this.#notesListeners.delete(listener);
  }

  /** Fires per noteOn with (note, timestamp) — used by timing calibration. */
  onNoteOn(listener) {
    this.#noteOnListeners.add(listener);
    return () => this.#noteOnListeners.delete(listener);
  }

  /**
   * G3b note-target path: fires when a cluster window closes with EXACTLY
   * one note held — { note: "C", pitchClass, midiNote, timestamp }. Dyads
   * (2 notes) emit nothing at all; 3+ notes take the chord path above.
   */
  onNoteDetected(listener) {
    this.#noteTargetListeners.add(listener);
    return () => this.#noteTargetListeners.delete(listener);
  }

  /**
   * G3e hold tracking (additive — the note/chord/union paths are not
   * involved): fires on every noteOn of a NON-ignored note with
   * (midiNote, timestamp). Ignored notes (a comped arm-chord) never start
   * a hold.
   */
  onNoteHoldStart(listener) {
    this.#holdStartListeners.add(listener);
    return () => this.#holdStartListeners.delete(listener);
  }

  /** Fires on noteOff of a tracked hold with (midiNote, durationMs, t). */
  onNoteHoldEnd(listener) {
    this.#holdEndListeners.add(listener);
    return () => this.#holdEndListeners.delete(listener);
  }

  /** Current held duration (ms) of a tracked note, or null. */
  getHeldDuration(midiNote) {
    const t0 = this.#heldSince.get(midiNote);
    return t0 === undefined ? null : performance.now() - t0;
  }

  /**
   * G3c.1 generic ignore-set (game-agnostic — the detector only knows
   * "don't count these notes"): window resolution runs over the EFFECTIVE
   * cluster = active − ignored, so held-but-ignored notes (e.g. a comped
   * chord) don't inflate the count. An ignored note releases from the set
   * automatically on its noteOff. Replaces the whole set each call.
   */
  setIgnoredNotes(notes) {
    this.#ignored = new Set(notes);
  }

  /**
   * Clear the ignore-set. Purely forgets — does NOT re-evaluate held notes
   * (the G3c.1 re-evaluation window was removed in G3c.3: held notes must
   * never re-emit as a fresh event; re-arming requires a fresh strike).
   */
  clearIgnoredNotes() {
    this.#ignored.clear();
  }

  getStatus() {
    return {
      running: this.running,
      device: this.#input ? { id: this.#input.id, name: this.#input.name } : null,
      devices: this.listDevices(),
    };
  }

  #attach(input) {
    if (this.#input) this.#input.onmidimessage = null;
    this.#input = input;
    input.onmidimessage = (e) => this.#onMessage(e);
  }

  #onMessage(e) {
    const [status, note, velocity] = e.data;
    const cmd = status & 0xf0;
    const t = e.timeStamp || performance.now(); // performance-timeline ms
    if (cmd === 0x90 && velocity > 0) {
      this.#active.add(note);
      this.#emitNotes();
      for (const listener of [...this.#noteOnListeners]) listener(note, t);
      if (!this.#window) {
        this.#window = {
          t0: t,
          union: new Set(this.#active), // includes this note
          ignoredAtOpen: new Set(this.#ignored), // snapshot: releases during
          // the window must not "unhide" a comped note mid-cluster
          timer: setTimeout(() => this.#resolveWindow(), CHORD_WINDOW_MS),
        };
      } else {
        this.#window.union.add(note);
      }
      if (!this.#ignored.has(note)) {
        this.#heldSince.set(note, t);
        for (const l of [...this.#holdStartListeners]) l(note, t);
      }
    } else if (cmd === 0x80 || (cmd === 0x90 && velocity === 0)) {
      this.#active.delete(note);
      this.#ignored.delete(note); // released notes leave the ignore-set
      const heldT0 = this.#heldSince.get(note);
      if (heldT0 !== undefined) {
        this.#heldSince.delete(note);
        for (const l of [...this.#holdEndListeners]) l(note, t - heldT0, t);
      }
      this.#emitNotes();
    }
  }

  #resolveWindow() {
    const { t0, union, ignoredAtOpen } = this.#window;
    this.#window = null;
    // Effective cluster: the window's UNION (staccato-safe, G3c.3) minus
    // the ignore-set as it stood at window open (G3c.1 comping). The
    // 1/2/3+ rules below are unchanged — they just run on this set.
    const notes = [...union]
      .filter((n) => !ignoredAtOpen.has(n))
      .sort((a, b) => a - b);
    if (notes.length === 0) return;
    if (notes.length === 1) {
      // Note-target: disambiguation is the NOTE COUNT, not the time slot
      // (mode1.md §8d as revised for G3b).
      const midiNote = notes[0];
      const pitchClass = midiNote % 12;
      const event = {
        note: PITCH_NAMES[pitchClass],
        pitchClass,
        midiNote,
        timestamp: t0,
      };
      for (const listener of [...this.#noteTargetListeners]) listener(event);
      return;
    }
    if (notes.length === 2) return; // dyad: neither note nor chord — ignored
    const result = classifyChord(notes); // chord path — unchanged
    if (!result) return; // unknown shape — no event
    const event = { ...result, notes, timestamp: t0 };
    for (const listener of [...this.#chordListeners]) listener(event);
  }

  #emitNotes() {
    const notes = [...this.#active].sort((a, b) => a - b);
    for (const listener of [...this.#notesListeners]) listener(notes);
  }
}
