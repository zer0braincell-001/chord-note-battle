import { PITCH_NAMES, QUALITIES } from "../midi-chord.js";

// G3c combat logic — no DOM, no audio. PIVOT: chords are no longer enemies.
// Each bar (4 beats) shows ONE diatonic chord; playing it ARMS the bar
// (hit-and-release: armed is game state, independent of held keys).
// Note-enemies are the ONLY enemies; while unarmed they cannot be killed
// (soft gate — no instant punishment, their timers just keep running).
// Enemies are DATA; their timer IS their distance to the ring, in BEATS
// (geometry-agnostic — rendering maps beats->pixels, the engine never sees
// axes). Note-vs-chord disambiguation stays in the detector (1 note ->
// note event, 3+ -> chord event, dyad ignored) — only the chord event's
// MEANING changed here (kill -> arm).

export const PLAYER_MAX_HP = 5; // mode1.md §11

// Single fixed key per session (named constant, easy to change).
// Modulation between stages = roadmap.
export const GAME_KEY = "C";

// Diatonic triad pool per key: I ii iii IV V vi (no vii° — major/minor
// only). Since G3c this is the ARM pool: barChord is drawn from it.
export const KEYS = {
  C: [
    { chord: "C", quality: "major" },
    { chord: "D", quality: "minor" },
    { chord: "E", quality: "minor" },
    { chord: "F", quality: "major" },
    { chord: "G", quality: "major" },
    { chord: "A", quality: "minor" },
  ],
};

// Note-enemies: killed by identity alone (mode B: no timing judgment),
// 1 HP, tap. Since G3c they are the only enemy kind — the currency (§5).
export const NOTE_KEYS = {
  C: ["C", "D", "E", "F", "G", "A", "B"], // 7 diatonic notes of the key
};
// G3f balancing: give TIME, don't cut numbers. Travel-time is the main
// lever — enemies start further out (distance is in beats, so a bigger
// value = slower arrival = breathing room to read + triage). Raise/lower
// this first before touching density or caps.
export const NOTE_TIMER_BEATS = 12; // was 8 (G3f: longer travel)
// G3e hold-enemies: hold the pitch for HOLD_BEATS without releasing to
// kill; releasing early resets progress to 0. Armed-gated like taps.
export const HOLD_BEATS = 1.5; // was 2 (G3f: holds shouldn't drag)
export const HOLD_CHANCE = 0.18; // was 0.25 (G3f: fewer stacked holds)
// Anti-spam lever, PREPARED BUT DEFAULT OFF (pure mode B first): when ON,
// the same pitch cannot count two note-kills within one off-beat window.
// Turn on only if live play feels spammy.
export const NOTE_ANTISPAM = false;

// Director phase descriptors (§13) — a TABLE so the intensity source can be
// swapped later (per-song section map) without touching the engine. Phases
// cycle in order, PHASE_BARS bars each. noteEveryOffBeats: a note spawn is
// only attempted on every Nth off-beat. Since G3c the difficulty ramp is
// PURELY note density + concurrent cap (chords are the per-bar arm
// indicator, not spawns — no chord cadence column anymore).
export const BEATS_PER_BAR = 4;
export const PHASE_BARS = 4; // bars per phase (tuning)
// G3c.3 arm rules (hold variant): the barChord IDENTITY persists
// CHORD_CHANGE_BARS bars (never repeating the previous block's chord).
// armed PERSISTS with it — one strike arms the whole block; armed only
// drops when the identity changes. Held/released notes never affect
// armed (no auto re-arm, no per-bar reset, no held-note rescans).
export const CHORD_CHANGE_BARS = 2;
// G3f.2: live verdict after the travel-time pass — it WAS about count.
// The spare lever is now pulled: caps cut (2/3/4 -> 2/2/3) and calm made
// sparser so the calm<build<peak ramp survives the flatter caps.
export const PHASES = [
  { name: "calm", maxConcurrent: 2, noteEveryOffBeats: 3 },
  { name: "build", maxConcurrent: 2, noteEveryOffBeats: 2 },
  { name: "peak", maxConcurrent: 3, noteEveryOffBeats: 2 }, // hard cap 3
];

export function chordLabel({ chord, quality }) {
  return quality === "minor" ? `${chord}m` : chord;
}

/**
 * Pitch-class letters of a chord (root letter + quality), from the
 * classifier's own interval table (midi-chord.js QUALITIES — read-only
 * import, no duplication). E.g. ("D","minor") -> ["D","F","A"].
 */
export function chordTones(root, quality) {
  const rootPc = PITCH_NAMES.indexOf(root);
  const q = QUALITIES.find((x) => x.quality === quality);
  return q.intervals.map((iv) => PITCH_NAMES[(rootPc + iv) % 12]);
}

export class Combat {
  /**
   * @param {{
   *   onEvent: (e: object) => void,
   *   pool?: Array<{chord: string, quality: string}>,
   *   notePool?: string[],
   *   phases?: Array<{name: string, maxConcurrent: number, noteEveryOffBeats: number}>,
   *   phaseBars?: number,
   *   playerMaxHp?: number,
   *   noteAntispam?: boolean,
   *   random?: () => number,
   * }} opts
   * (No judge since G3c — arming has no timing judgment; a `judge` key in
   * opts is silently ignored. Arm-timing/downbeat reward = roadmap.)
   */
  constructor({
    onEvent,
    pool = KEYS[GAME_KEY],
    notePool = NOTE_KEYS[GAME_KEY],
    phases = PHASES,
    phaseBars = PHASE_BARS,
    playerMaxHp = PLAYER_MAX_HP,
    noteAntispam = NOTE_ANTISPAM,
    holdChance = HOLD_CHANCE,
    random = Math.random,
  }) {
    this.onEvent = onEvent;
    this.pool = pool;
    this.notePool = notePool;
    this.phases = phases;
    this.phaseBars = phaseBars;
    this.playerMaxHp = playerMaxHp;
    this.noteAntispam = noteAntispam;
    this.holdChance = holdChance;
    this.random = random;
    this.nextId = 1; // never reset — stale DOM keyed by id must not collide
    this.reset();
  }

  reset() {
    this.enemies = [];
    this.lastBeatsFloat = null;
    this.beatCounter = -1; // set from the clock's beat index per tick
    this.offBeatCounter = -1;
    this.beatEpoch = null; // bar-aligned at the first tick after reset
    this.lastBarIndex = -1;
    this.notesKilledThisWindow = new Set(); // anti-spam window state
    this.heldPitchCount = new Map(); // pitch letter -> held key count (G3e)
    this.playerHp = this.playerMaxHp;
    this.gameOver = false;
    this.kills = 0;
    this.noteAttempts = 0; // armed note-events (G3d accuracy; locked ≠ attempt)
    this.noteHits = 0; // armed note-events that killed a living enemy
    this.lastPhaseName = null;
    this.barChord = null; // { name: "Am", quality: "minor" } — set per bar
    this.armed = false;
  }

  get score() {
    return this.kills; // §12 post-pivot: score = note-kills, arming scores 0
  }

  /** Melody accuracy over ARMED note-events only (0 when no attempts). */
  get noteAccuracy() {
    return this.noteAttempts === 0 ? 0 : this.noteHits / this.noteAttempts;
  }

  /** Phase descriptor for a given absolute beat (phases cycle, §13). */
  phaseAt(beat) {
    const beatsPerPhase = this.phaseBars * BEATS_PER_BAR;
    const idx =
      Math.floor(Math.max(0, beat) / beatsPerPhase) % this.phases.length;
    return this.phases[idx];
  }

  get phase() {
    return this.phaseAt(this.beatCounter);
  }

  /**
   * Spawn one note-enemy on a pitch no living note-enemy uses. G3c.2: the
   * effective pool also excludes the ACTIVE barChord's chord tones (melody
   * = non-chord-tones of the current arm chord — for key C that leaves ~4
   * pitches per chord). Only NEW spawns are restricted: enemies left over
   * from the previous chord stay alive (no sudden despawn). The real cap
   * is thus min(phase cap, |effective pool|) — never duplicate to fill.
   */
  spawnNote(nowMs = 0) {
    // Cross-kind pitch uniqueness (G3e): no living enemy of ANY kind may
    // share a pitch — a pitch never serves tap and hold at once.
    const used = new Set(
      this.enemies.filter((e) => e.note).map((e) => e.note),
    );
    const tones = this.barChord ? this.barChord.tones : [];
    const candidates = this.notePool.filter(
      (n) => !used.has(n) && !tones.includes(n),
    );
    if (candidates.length === 0) return null;
    const note = candidates[Math.floor(this.random() * candidates.length)];
    const isHold = this.random() < this.holdChance;
    const enemy = {
      id: this.nextId++,
      kind: isHold ? "hold" : "note",
      archetype: isHold ? "hold" : "note",
      note, // bare pitch letter, e.g. "D"
      hp: 1,
      maxHp: 1,
      holdProgress: 0, // beats held so far (hold kind only)
      holdBeats: HOLD_BEATS,
      angle: this.random() * Math.PI * 2,
      distanceToRing: NOTE_TIMER_BEATS,
      spawnTime: nowMs,
    };
    this.enemies.push(enemy);
    this.onEvent({ type: "spawn", enemy });
    return enemy;
  }

  /** G3e: physical key state per pitch letter (wired from the detector). */
  noteHoldStart(pitch) {
    this.heldPitchCount.set(pitch, (this.heldPitchCount.get(pitch) || 0) + 1);
  }

  noteHoldEnd(pitch) {
    const n = (this.heldPitchCount.get(pitch) || 0) - 1;
    if (n > 0) {
      this.heldPitchCount.set(pitch, n);
      return;
    }
    this.heldPitchCount.delete(pitch);
    // Released before full: progress snaps back to 0 (all-or-nothing).
    for (const enemy of this.enemies) {
      if (enemy.kind === "hold" && enemy.note === pitch) {
        enemy.holdProgress = 0;
      }
    }
  }

  #pitchHeld(pitch) {
    return (this.heldPitchCount.get(pitch) || 0) > 0;
  }

  /**
   * Per beat, driven by the CLOCK's beat index — the single source of
   * bars (G3c.3 fix B: combat bar boundaries always align with the bar
   * the player hears/sees). The epoch is bar-aligned at the first tick
   * after reset(), so a mid-run restart re-anchors to the current clock
   * bar with the director back at calm — no drift. Bar boundaries are
   * detected by bar-index CHANGE, so ticks skipped while calibrating
   * can't leave a stale bar behind.
   */
  beatTick(clockBeatIndex, nowMs = 0) {
    if (this.gameOver) return;
    if (this.beatEpoch === null) {
      this.beatEpoch =
        Math.floor(clockBeatIndex / BEATS_PER_BAR) * BEATS_PER_BAR;
    }
    this.beatCounter = clockBeatIndex - this.beatEpoch;
    const phase = this.phaseAt(this.beatCounter);
    if (phase.name !== this.lastPhaseName) {
      this.lastPhaseName = phase.name;
      this.onEvent({ type: "phase", phase: phase.name });
    }
    const barIndex = Math.floor(this.beatCounter / BEATS_PER_BAR);
    if (barIndex !== this.lastBarIndex) {
      this.lastBarIndex = barIndex;
      this.#newBar(barIndex);
    }
  }

  /**
   * Bar boundary bookkeeping. The chord IDENTITY is only re-drawn every
   * CHORD_CHANGE_BARS bars, never repeating the previous block's chord.
   * armed PERSISTS across mid-block bars and only drops when the identity
   * actually changes (`changed`) — one strike arms the whole block; a new
   * block waits for a fresh chord-event.
   */
  #newBar(barIndex) {
    let changed = false;
    if (!this.barChord || barIndex % CHORD_CHANGE_BARS === 0) {
      // No-repeat across blocks: exclude the current chord from the draw.
      const candidates = this.pool.filter(
        (p) => !this.barChord || chordLabel(p) !== this.barChord.name,
      );
      if (candidates.length > 0) {
        const pick =
          candidates[Math.floor(this.random() * candidates.length)];
        this.barChord = {
          name: chordLabel(pick),
          quality: pick.quality,
          // Chord-tone letters — the note spawner excludes these (G3c.2):
          // a held piano key never re-triggers (live-probed), so a held
          // chord-tone could never arrive as a note event.
          tones: chordTones(pick.chord, pick.quality),
        };
        changed = true;
        this.armed = false; // new block: arm must be re-earned
      }
    }
    this.onEvent({
      type: "barchord",
      chord: this.barChord.name,
      quality: this.barChord.quality,
      changed,
    });
  }

  /**
   * Per OFF-beat (halfway between quarters, from the audio clock):
   * note-enemy spawner. The off-beat slot is groove/visual placement only —
   * it carries NO disambiguation or judging duty. Also opens a fresh
   * anti-spam window (see NOTE_ANTISPAM).
   */
  offBeatTick(clockOffBeatIndex, nowMs = 0) {
    if (this.gameOver) return;
    if (this.beatEpoch === null) {
      // Same bar-aligned epoch rule as beatTick (whichever ticks first).
      this.beatEpoch =
        Math.floor(clockOffBeatIndex / BEATS_PER_BAR) * BEATS_PER_BAR;
    }
    this.offBeatCounter = clockOffBeatIndex - this.beatEpoch;
    this.notesKilledThisWindow.clear();
    const phase = this.phaseAt(this.beatCounter); // phase follows the beat grid
    if (
      this.offBeatCounter % phase.noteEveryOffBeats === 0 &&
      this.enemies.length < phase.maxConcurrent
    ) {
      this.spawnNote(nowMs);
    }
  }

  /**
   * Advance movement by continuous beat time (constant in-tempo speed).
   * distanceToRing hits 0 => the enemy reaches the ring = attacks: the
   * player loses 1 HP and the enemy dies (§11). HP 0 => game over — spawn
   * and movement freeze until reset().
   */
  advance(beatsFloat) {
    if (this.gameOver) return;
    if (this.lastBeatsFloat === null) {
      this.lastBeatsFloat = beatsFloat;
      return;
    }
    const dtBeats = beatsFloat - this.lastBeatsFloat;
    this.lastBeatsFloat = beatsFloat;
    if (dtBeats <= 0) return;
    for (const enemy of [...this.enemies]) {
      if (enemy.kind === "hold") {
        // Hold accrual (armed-gated like taps): progress in beats while
        // the pitch is physically held; anything else resets to 0.
        if (this.armed && this.#pitchHeld(enemy.note)) {
          enemy.holdProgress += dtBeats;
          if (enemy.holdProgress >= enemy.holdBeats) {
            this.#remove(enemy);
            this.kills += 1;
            this.noteAttempts += 1; // completed hold = one attempt...
            this.noteHits += 1; // ...that hit
            this.onEvent({ type: "holdkill", enemy });
            continue; // dead — no movement, no breach
          }
        } else if (enemy.holdProgress !== 0) {
          enemy.holdProgress = 0;
        }
      }
      enemy.distanceToRing -= dtBeats;
      if (enemy.distanceToRing <= 0) {
        this.#remove(enemy);
        if (enemy.kind === "hold") this.noteAttempts += 1; // failed hold: no hit
        this.playerHp -= 1;
        this.onEvent({ type: "breach", enemy, playerHp: this.playerHp });
        if (this.playerHp <= 0) {
          this.gameOver = true;
          this.onEvent({
            type: "gameover",
            score: this.score,
            kills: this.kills,
          });
          return;
        }
      }
    }
  }

  /**
   * G3c: a chord is an ARM, not an attack. Playing this bar's chord arms
   * the bar (unlocks note-kills until the next bar boundary). Wrong chord
   * = soft no-op: no punishment, no un-arm. Hit-and-release — armed is
   * game state, independent of which keys are still held. No timing
   * judgment (arm-timing = roadmap).
   * A matching chord while ALREADY armed re-emits (idempotent re-arm) so
   * the armed event's `notes` always reflect the latest held chord — the
   * UI feeds them to the detector's ignore-set (comping fix, G3c.1).
   */
  handleChord(event) {
    if (this.gameOver || !this.barChord) return null;
    if (event.name === this.barChord.name) {
      this.armed = true;
      this.onEvent({
        type: "armed",
        chord: this.barChord.name,
        quality: this.barChord.quality,
        notes: event.notes ?? [], // MIDI notes to ignore while held
      });
      return true;
    }
    return null;
  }

  /**
   * Note-hit, mode B (loose): identity only — the matching note-enemy dies
   * with NO timing judgment. G3c gate: while UNARMED notes cannot die at
   * all (soft gate — enemies survive, timers keep running; the only
   * punishment is the breach they were already heading toward).
   */
  handleNote(event) {
    if (this.gameOver) return null;
    if (!this.armed) {
      this.onEvent({ type: "locked", got: event.note, event });
      return null; // locked notes are NOT accuracy attempts (G3d)
    }
    const target =
      this.enemies.find(
        (e) => e.kind === "note" && e.note === event.note,
      ) || null;
    if (!target) {
      const holdTarget = this.enemies.find(
        (e) => e.kind === "hold" && e.note === event.note,
      );
      if (holdTarget) {
        // Tapping a hold-enemy's pitch isn't a whiff — it needs holding.
        // Not an accuracy attempt; holds are scored on completion (G3e).
        this.onEvent({ type: "holdhint", enemy: holdTarget, event });
        return null;
      }
      this.noteAttempts += 1;
      this.onEvent({ type: "notemiss", got: event.note, event });
      return null;
    }
    this.noteAttempts += 1;
    if (this.noteAntispam && this.notesKilledThisWindow.has(event.note)) {
      return null; // guard ON: same pitch can't score twice in one window
    }
    this.#remove(target);
    this.kills += 1;
    this.noteHits += 1;
    this.notesKilledThisWindow.add(event.note);
    this.onEvent({ type: "notekill", enemy: target, event });
    return target;
  }

  #remove(enemy) {
    this.enemies = this.enemies.filter((e) => e.id !== enemy.id);
  }
}
