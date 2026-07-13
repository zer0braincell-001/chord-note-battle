// G3 synthetic tests — src/game/combat.js.
// G3c PIVOT: chord = per-bar ARM (not an enemy); note-enemies are the only
// enemies, gated by armed. Chord-enemy assertions from G3a/G3b were REPLACED
// by arm/gate assertions (their locked behavior was deliberately removed by
// the pivot); surviving invariants (diatonic pools, no-2-note-sama, breach
// -> -1 HP, game over, restart, director caps, anti-spam lever) carried
// over intact. Run: node g3-test.mjs
// Synthetic = necessary-not-sufficient; the real gate is live piano.

import {
  Combat,
  KEYS,
  GAME_KEY,
  PHASES,
  PHASE_BARS,
  BEATS_PER_BAR,
  PLAYER_MAX_HP,
  chordLabel,
  NOTE_KEYS,
  NOTE_TIMER_BEATS,
  CHORD_CHANGE_BARS,
  chordTones,
  HOLD_BEATS,
} from "./src/game/combat.js";

let passed = 0;
let failed = 0;
function assert(cond, name) {
  if (cond) {
    passed++;
    console.log(`  ok - ${name}`);
  } else {
    failed++;
    console.error(`  FAIL - ${name}`);
  }
}

// Deterministic PRNG (mulberry32) so spawn rolls are reproducible.
function mulberry32(seed) {
  return function () {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeCombat(opts = {}) {
  const events = [];
  const combat = new Combat({
    onEvent: (e) => events.push(e),
    random: mulberry32(opts.seed ?? 42),
    ...opts.combatOpts,
  });
  return { combat, events };
}

/** Arm the current bar directly (helper for gate-dependent sections). */
function arm(combat) {
  combat.handleChord({ name: combat.barChord.name, timestamp: 0 });
}

const BEATS_PER_PHASE = PHASE_BARS * BEATS_PER_BAR;
const POOL_LABELS = KEYS[GAME_KEY].map(chordLabel);

console.log("pool data (diatonic, key of " + GAME_KEY + ")");
assert(
  JSON.stringify(POOL_LABELS) === JSON.stringify(["C", "Dm", "Em", "F", "G", "Am"]),
  `KEYS.${GAME_KEY} = C Dm Em F G Am (I ii iii IV V vi, no vii°)`,
);
assert(
  KEYS[GAME_KEY].every((p) => p.quality === "major" || p.quality === "minor"),
  "arm pool has major/minor qualities only",
);
assert(
  JSON.stringify(NOTE_KEYS[GAME_KEY]) ===
    JSON.stringify(["C", "D", "E", "F", "G", "A", "B"]),
  `NOTE_KEYS.${GAME_KEY} = the 7 diatonic notes`,
);
assert(
  PHASES.every((p) => !("spawnEveryBeats" in p)),
  "pivot lock: PHASES has no chord spawn cadence (chords are not spawns)",
);

console.log("G3c arm: barChord per bar, correct chord arms, soft otherwise");
{
  let judgeCalls = 0;
  const { combat, events } = makeCombat({
    seed: 5,
    combatOpts: { judge: () => judgeCalls++ }, // ignored key — arm has no judge
  });
  combat.beatTick(0); // bar 0 starts
  const bc1 = events.find((e) => e.type === "barchord");
  assert(
    !!bc1 && POOL_LABELS.includes(bc1.chord) &&
      bc1.chord === combat.barChord.name,
    "bar boundary draws barChord from the diatonic pool + emits barchord event",
  );
  assert(combat.armed === false, "a new bar starts UNARMED");
  const wrong = POOL_LABELS.find((n) => n !== combat.barChord.name);
  combat.handleChord({ name: wrong, timestamp: 0 });
  assert(
    combat.armed === false && combat.playerHp === PLAYER_MAX_HP,
    "wrong chord = soft no-op: still unarmed, no punishment",
  );
  combat.handleChord({ name: combat.barChord.name, notes: [60, 64, 67], timestamp: 0 });
  const armedEv = events.find((e) => e.type === "armed");
  assert(
    combat.armed === true && !!armedEv,
    "playing the bar chord arms the bar + emits armed event",
  );
  assert(
    JSON.stringify(armedEv.notes) === "[60,64,67]",
    "armed event carries the chord's MIDI notes (feeds the ignore-set)",
  );
  combat.handleChord({ name: combat.barChord.name, notes: [48, 52, 55], timestamp: 1 });
  const armedEvs = events.filter((e) => e.type === "armed");
  assert(
    combat.armed === true && armedEvs.length === 2 &&
      JSON.stringify(armedEvs[1].notes) === "[48,52,55]",
    "re-striking the chord while armed re-emits with fresh notes (idempotent re-arm)",
  );
  combat.beatTick(1);
  combat.beatTick(2);
  combat.beatTick(3);
  assert(combat.armed === true, "armed persists within the bar (hit-and-release)");
  const identityBar0 = combat.barChord.name;
  combat.beatTick(4); // beat 4 = bar 1 boundary — same identity block
  const barEvents = events.filter((e) => e.type === "barchord");
  assert(
    barEvents.length === 2 && barEvents[1].changed === false &&
      combat.barChord.name === identityBar0,
    `bar 1: barchord event fires but identity holds (CHORD_CHANGE_BARS bars per chord)`,
  );
  assert(
    combat.armed === true,
    "armed PERSISTS across the mid-block bar boundary (no per-bar reset)",
  );
  // Note events (held or released keys) never touch armed.
  combat.handleNote({ note: "B" });
  assert(combat.armed === true, "note events never change armed");
  combat.beatTick(5);
  combat.beatTick(6);
  combat.beatTick(7);
  assert(combat.armed === true, "armed still true late in the block");
  combat.beatTick(8); // bar 2 boundary = identity change slot
  const barEvents2 = events.filter((e) => e.type === "barchord");
  assert(
    barEvents2.length === 3 && barEvents2[2].changed === true,
    "bar 2: identity re-drawn (changed=true) every CHORD_CHANGE_BARS bars",
  );
  assert(
    combat.armed === false && combat.barChord.name !== identityBar0,
    "block change: armed drops + new chord differs from the previous block",
  );
  combat.handleChord({ name: combat.barChord.name, notes: [50, 53, 57], timestamp: 2 });
  assert(combat.armed === true, "striking the NEW block's chord arms again");
  let inPool = true;
  let changePattern = true;
  for (let b = 9; b <= BEATS_PER_BAR * 24; b++) combat.beatTick(b);
  events.filter((e) => e.type === "barchord").forEach((e, i) => {
    if (!POOL_LABELS.includes(e.chord)) inPool = false;
    if (e.changed !== (i % CHORD_CHANGE_BARS === 0)) changePattern = false;
  });
  assert(inPool, "barChord stays diatonic across many bars");
  assert(
    changePattern,
    "identity changes exactly every CHORD_CHANGE_BARS bars (armed persists in between)",
  );
  const draws = events
    .filter((e) => e.type === "barchord" && e.changed)
    .map((e) => e.chord);
  let noRepeat = true;
  for (let i = 1; i < draws.length; i++) {
    if (draws[i] === draws[i - 1]) noRepeat = false;
  }
  assert(
    draws.length >= 10 && noRepeat,
    "a block's chord never repeats the previous block's chord (no-repeat)",
  );
  assert(judgeCalls === 0, "arm path never calls any judge (no timing judgment)");
}

console.log("G3c.3 fix B: combat bars align with the clock's beat index");
{
  const { combat, events } = makeCombat({ combatOpts: { playerMaxHp: 9999 } });
  // Mid-run (re)start: clock is already at beat 37 when combat starts.
  combat.beatTick(37);
  assert(
    events.some((e) => e.type === "barchord") && combat.armed === false,
    "first tick after reset draws a barChord immediately (mid-bar re-entry)",
  );
  assert(combat.phase.name === "calm", "director restarts from calm after reset");
  events.length = 0;
  combat.beatTick(38);
  combat.beatTick(39);
  assert(
    !events.some((e) => e.type === "barchord"),
    "no bar boundary mid-bar (beats 38, 39)",
  );
  combat.beatTick(40); // clock bar line (multiple of BEATS_PER_BAR)
  assert(
    events.some((e) => e.type === "barchord"),
    "bar boundary lands exactly on the clock's bar line (beat 40)",
  );
  // Skipped ticks (calibration mode): jump 40 -> 52 = exactly one boundary.
  events.length = 0;
  combat.beatTick(52);
  assert(
    events.filter((e) => e.type === "barchord").length === 1,
    "a jump across bars fires exactly one bar boundary (no stale bar)",
  );
  // reset re-anchors to wherever the clock is, still bar-aligned.
  combat.reset();
  events.length = 0;
  combat.beatTick(53); // mid-bar re-entry: epoch 52, effective beat 1
  assert(
    combat.beatCounter === 1 && combat.phase.name === "calm",
    "reset re-anchors bar-aligned to the running clock (no drift)",
  );
  combat.beatTick(54);
  combat.beatTick(55);
  events.length = 0;
  combat.beatTick(56); // next clock bar line
  assert(
    events.some((e) => e.type === "barchord"),
    "post-reset boundaries stay on the clock's bar lines (beat 56)",
  );
}

console.log("G3c gate: note-kills locked until armed (soft gate, mode B)");
{
  const { combat, events } = makeCombat({
    // pool pinned to Cmaj (tones C,E,G) so notePool "D" stays spawnable
    // under the G3c.2 chord-tone exclusion.
    combatOpts: {
      pool: [{ chord: "C", quality: "major" }],
      notePool: ["D"],
      playerMaxHp: 9999,
      holdChance: 0, // this section audits the TAP path
    },
  });
  combat.beatTick(0); // bar starts (unarmed)
  combat.offBeatTick(0); // spawns note D
  assert(
    combat.enemies.length === 1 && combat.enemies[0].note === "D",
    "note-enemy spawned for the gate test",
  );
  const r0 = combat.handleNote({ note: "D" });
  assert(
    r0 === null && combat.enemies.length === 1 && combat.kills === 0,
    "UNARMED: matching note is a no-op — enemy survives",
  );
  assert(
    events.some((e) => e.type === "locked" && e.got === "D"),
    "locked event emitted (UI gate feedback)",
  );
  arm(combat);
  const r1 = combat.handleNote({ note: "D" });
  assert(
    r1 !== null && combat.enemies.length === 0 &&
      combat.kills === 1 && combat.score === 1,
    "ARMED: note-kill works, identity only; score = note-kills",
  );
  combat.handleNote({ note: "E" });
  assert(
    events.some((e) => e.type === "notemiss" && e.got === "E") &&
      combat.kills === 1,
    "armed + unmatched note -> notemiss, damages nobody",
  );
  assert(
    events.filter((e) => e.type === "notekill").length === 1,
    "notekill event emitted",
  );
}

console.log("director: note spawns in-key, no-2-note-sama, caps; beatTick never spawns");
{
  const { combat, events } = makeCombat({
    seed: 11,
    combatOpts: { playerMaxHp: 9999, holdChance: 0 }, // tap-path audit
  });
  const NOTE_LABELS = NOTE_KEYS[GAME_KEY];
  let inKey = true;
  let dupOk = true;
  const HARD_CAP = Math.max(...PHASES.map((p) => p.maxConcurrent));
  let spawnCapOk = true; // spawns never push count above the ACTIVE cap
  let hardCapOk = true; // global hard cap (peak) never exceeded
  let onlyNotes = true; // pivot: nothing but note-enemies ever spawns
  let noChordTone = true; // G3c.2: spawns never use active barChord tones
  let noteSpawns = 0;
  for (let beat = 0; beat < BEATS_PER_PHASE * 3 * 2; beat++) {
    combat.beatTick(beat);
    combat.offBeatTick(beat);
    combat.advance(beat + 0.5);
    let spawnedThisTick = false;
    for (const e of events.splice(0)) {
      if (e.type === "spawn") {
        spawnedThisTick = true;
        noteSpawns++;
        if (e.enemy.kind !== "note") onlyNotes = false;
        if (!NOTE_LABELS.includes(e.enemy.note)) inKey = false;
        if (combat.barChord && combat.barChord.tones.includes(e.enemy.note)) {
          noChordTone = false;
        }
      }
    }
    const notes = combat.enemies
      .filter((e) => e.kind === "note")
      .map((e) => e.note);
    if (new Set(notes).size !== notes.length) dupOk = false;
    // Carry-over across a downward phase boundary (peak 4 -> calm 2) decays
    // naturally — the cap is a SPAWN gate, so it's enforced on spawn ticks.
    if (
      spawnedThisTick &&
      combat.enemies.length > combat.phaseAt(combat.beatCounter).maxConcurrent
    ) {
      spawnCapOk = false;
    }
    if (combat.enemies.length > HARD_CAP) hardCapOk = false;
  }
  assert(noteSpawns > 0, "note-enemies actually spawn (off-beat ticks)");
  assert(onlyNotes, "every spawn is a note-enemy (chord-enemies are gone)");
  assert(inKey, "every note-enemy pitch is diatonic in-key");
  assert(dupOk, "no two living note-enemies ever share a pitch");
  assert(spawnCapOk, "spawner never pushes count above the active phase cap");
  assert(hardCapOk, `hard cap ${HARD_CAP} never exceeded`);
  assert(noChordTone, "no spawn ever uses a chord tone of the active barChord");
}

console.log("G3c.2: melody = non-chord-tones of the active arm chord");
{
  assert(
    JSON.stringify(chordTones("D", "minor")) === '["D","F","A"]' &&
      JSON.stringify(chordTones("C", "major")) === '["C","E","G"]' &&
      JSON.stringify(chordTones("A", "minor")) === '["A","C","E"]',
    "chordTones from the classifier's interval table (Dmin=DFA, Cmaj=CEG, Amin=ACE)",
  );
  // Pinned Cmaj: many spawns, never C/E/G — effective pool = D F A B.
  const cmaj = makeCombat({
    seed: 9,
    combatOpts: { pool: [{ chord: "C", quality: "major" }], playerMaxHp: 9999 },
  });
  cmaj.combat.beatTick(0); // barChord = Cmaj
  const seen = new Set();
  for (let i = 0; i < 60; i++) {
    cmaj.combat.offBeatTick(i);
    cmaj.combat.advance(i + 0.5); // let enemies breach so pitches rotate
  }
  for (const e of cmaj.events.filter((e) => e.type === "spawn")) {
    seen.add(e.enemy.note);
  }
  assert(
    seen.size > 0 && ["C", "E", "G"].every((t) => !seen.has(t)),
    "Cmaj active: C/E/G never spawn (melody pool = D F A B)",
  );

  // barChord change re-computes the pool; leftovers stay alive.
  const sw = makeCombat({
    combatOpts: { pool: [{ chord: "C", quality: "major" }], notePool: ["D"] },
  });
  sw.combat.beatTick(0); // Cmaj active — "D" spawnable
  sw.combat.offBeatTick(0);
  const leftover = sw.combat.enemies[0];
  assert(!!leftover && leftover.note === "D", "note D spawned under Cmaj");
  sw.combat.pool = [{ chord: "D", quality: "minor" }]; // next redraw = Dmin
  for (let b = 1; b <= BEATS_PER_BAR * CHORD_CHANGE_BARS; b++) sw.combat.beatTick(b);
  assert(
    sw.combat.barChord.name === "Dm" &&
      JSON.stringify(sw.combat.barChord.tones) === '["D","F","A"]',
    "identity redraw recomputes the effective pool (Dmin: D/F/A excluded)",
  );
  assert(
    sw.combat.enemies.some((e) => e.id === leftover.id),
    "enemy from the previous chord stays alive (no sudden despawn)",
  );
  const before = sw.combat.enemies.length;
  for (let i = 0; i < 8; i++) sw.combat.offBeatTick(100 + i);
  assert(
    sw.combat.enemies.length === before,
    "Dmin active: notePool [D] is fully chord-tone -> no new spawn (cap = min(cap, |effective pool|))",
  );

  // Effective pool smaller than the phase cap: never duplicate to fill.
  const tight = makeCombat({
    combatOpts: {
      pool: [{ chord: "C", quality: "major" }],
      notePool: ["C", "E", "G", "D"], // effective = {D} under Cmaj
      playerMaxHp: 9999,
    },
  });
  tight.combat.beatTick(0);
  let never2 = true;
  for (let i = 0; i < 12; i++) {
    tight.combat.offBeatTick(i);
    if (tight.combat.enemies.length > 1) never2 = false;
    if (!tight.combat.enemies.every((e) => e.note === "D")) never2 = false;
  }
  assert(never2, "cap 2 but |effective pool| 1 -> at most one enemy, no duplicates");
}

console.log("director: phase cycle calm -> build -> peak -> calm at bar bounds");
{
  const { combat, events } = makeCombat({ combatOpts: { playerMaxHp: 9999 } });
  const phaseSeq = [];
  for (let beat = 0; beat <= BEATS_PER_PHASE * 3; beat++) {
    combat.beatTick(beat);
    for (const e of events.splice(0)) {
      if (e.type === "phase") phaseSeq.push({ beat, name: e.phase });
    }
  }
  assert(
    JSON.stringify(phaseSeq) ===
      JSON.stringify([
        { beat: 0, name: "calm" },
        { beat: BEATS_PER_PHASE, name: "build" },
        { beat: BEATS_PER_PHASE * 2, name: "peak" },
        { beat: BEATS_PER_PHASE * 3, name: "calm" },
      ]),
    `phase events at beats 0/${BEATS_PER_PHASE}/${BEATS_PER_PHASE * 2}/${BEATS_PER_PHASE * 3}: calm/build/peak/calm`,
  );
  assert(combat.phase.name === "calm", "phase getter cycles back to calm");
}

console.log("player HP: breach costs 1 HP, enemy dies");
{
  const { combat, events } = makeCombat();
  combat.offBeatTick(0); // first off-beat -> one note spawn
  const spawned = events.find((e) => e.type === "spawn").enemy;
  combat.advance(0);
  combat.advance(spawned.distanceToRing + 0.1); // walk it past the ring
  const breach = events.find((e) => e.type === "breach");
  assert(!!breach && breach.enemy.id === spawned.id, "breach event fires when timer runs out");
  assert(combat.playerHp === PLAYER_MAX_HP - 1, "player loses exactly 1 HP");
  assert(breach.playerHp === PLAYER_MAX_HP - 1, "breach event carries remaining HP");
  assert(combat.enemies.length === 0, "breaching enemy is removed");
  assert(!combat.gameOver, "one breach is not game over");
  assert(
    spawned.distanceToRing <= NOTE_TIMER_BEATS,
    "note timer const sanity: " + NOTE_TIMER_BEATS,
  );
}

console.log("game over: HP 0 freezes spawn/advance/chords/notes; reset restores");
{
  const { combat, events } = makeCombat({ seed: 3 });
  let beat = 0;
  while (!combat.gameOver && beat < 500) {
    combat.beatTick(beat);
    combat.offBeatTick(beat);
    combat.advance(beat + 0.5);
    beat++;
  }
  const breaches = events.filter((e) => e.type === "breach").length;
  const gameovers = events.filter((e) => e.type === "gameover");
  assert(combat.gameOver, "game over reached");
  assert(combat.playerHp === 0, "player HP is 0 at game over");
  assert(breaches === PLAYER_MAX_HP, `exactly ${PLAYER_MAX_HP} breaches until game over`);
  assert(gameovers.length === 1, "gameover event fires exactly once");

  // Frozen: no new events, no movement, chords and notes ignored.
  const enemyCount = combat.enemies.length;
  const distances = combat.enemies.map((e) => e.distanceToRing);
  const armedBefore = combat.armed;
  const before = events.length;
  combat.beatTick(beat);
  combat.offBeatTick(beat);
  combat.advance(beat + 10);
  const armTry = combat.handleChord({ name: combat.barChord?.name ?? "C", timestamp: 0 });
  const noteTry = combat.handleNote({ note: "C" });
  assert(
    events.length === before && armTry === null && noteTry === null &&
      combat.armed === armedBefore,
    "beatTick/offBeatTick/advance/handleChord/handleNote are no-ops after game over",
  );
  assert(
    combat.enemies.length === enemyCount &&
      combat.enemies.every((e, i) => e.distanceToRing === distances[i]),
    "enemies frozen after game over",
  );

  combat.reset();
  assert(
    combat.playerHp === PLAYER_MAX_HP &&
      combat.score === 0 &&
      combat.kills === 0 &&
      combat.enemies.length === 0 &&
      !combat.gameOver &&
      combat.lastPhaseName === null &&
      combat.barChord === null &&
      combat.armed === false,
    "reset restores HP/score/enemies/phase/gameOver/barChord/armed",
  );
  const afterReset = events.length;
  combat.beatTick(0);
  combat.offBeatTick(0);
  const postResetEvents = events.slice(afterReset);
  assert(
    postResetEvents.some((e) => e.type === "phase" && e.phase === "calm") &&
      postResetEvents.some((e) => e.type === "barchord") &&
      postResetEvents.some((e) => e.type === "spawn"),
    "after reset the director runs again from calm with a fresh barChord",
  );
}

console.log("G3d: note accuracy — armed attempts/hits only, restart resets");
{
  const { combat } = makeCombat({
    combatOpts: {
      pool: [{ chord: "C", quality: "major" }],
      notePool: ["D"],
      playerMaxHp: 9999,
      holdChance: 0, // accuracy section audits the TAP path
    },
  });
  combat.beatTick(0);
  combat.offBeatTick(0); // spawns note D
  combat.handleNote({ note: "D" }); // unarmed -> locked
  assert(
    combat.noteAttempts === 0 && combat.noteHits === 0 &&
      combat.noteAccuracy === 0,
    "unarmed/locked note is NOT an attempt (accuracy 0 with 0 attempts)",
  );
  arm(combat);
  combat.handleNote({ note: "D" }); // kill
  assert(
    combat.noteAttempts === 1 && combat.noteHits === 1,
    "armed note that kills: attempts +1 and hits +1",
  );
  combat.handleNote({ note: "E" }); // notemiss
  assert(
    combat.noteAttempts === 2 && combat.noteHits === 1 &&
      combat.noteAccuracy === 0.5,
    "armed note that misses: attempts only -> accuracy 1/2",
  );
  combat.reset();
  assert(
    combat.noteAttempts === 0 && combat.noteHits === 0 &&
      combat.noteAccuracy === 0,
    "restart resets accuracy counters",
  );
}

console.log("anti-spam guard — prepared lever, default OFF (armed context)");
{
  const inject = (combat) =>
    combat.enemies.push({
      id: 999, kind: "note", archetype: "note", note: "C",
      hp: 1, maxHp: 1, angle: 0, distanceToRing: 8, spawnTime: 0,
    });
  // Pool pinned to Dmin (tones D,F,A) so notePool "C" stays spawnable
  // under the G3c.2 chord-tone exclusion.
  const DMIN_POOL = [{ chord: "D", quality: "minor" }];
  // OFF (default): consecutive same-pitch kills in one window both count.
  const off = makeCombat({
    combatOpts: {
      pool: DMIN_POOL, notePool: ["C"], playerMaxHp: 9999, holdChance: 0,
    },
  });
  assert(off.combat.noteAntispam === false, "guard defaults OFF (pure mode B)");
  off.combat.beatTick(0); // bar starts -> barChord available
  arm(off.combat);
  off.combat.offBeatTick(0);
  off.combat.handleNote({ note: "C" });
  inject(off.combat); // second C in the SAME window (unit-level manipulation)
  const r1 = off.combat.handleNote({ note: "C" });
  assert(r1 !== null && off.combat.kills === 2, "OFF: same pitch kills twice in one window");
  // ON: the second same-pitch kill in one window is swallowed.
  const on = makeCombat({
    combatOpts: {
      pool: DMIN_POOL, notePool: ["C"], playerMaxHp: 9999,
      noteAntispam: true, holdChance: 0,
    },
  });
  on.combat.beatTick(0);
  arm(on.combat);
  on.combat.offBeatTick(0);
  on.combat.handleNote({ note: "C" });
  inject(on.combat);
  const r2 = on.combat.handleNote({ note: "C" });
  assert(
    r2 === null && on.combat.kills === 1 && on.combat.enemies.length === 1,
    "ON: same pitch can't score twice in one off-beat window",
  );
  on.combat.offBeatTick(1); // next off-beat opens a fresh window
  const r3 = on.combat.handleNote({ note: "C" });
  assert(r3 !== null && on.combat.kills === 2, "ON: next window re-arms the pitch");
}

console.log("G3e: hold-enemy — hold to kill, release resets, armed-gated");
{
  const CMAJ = [{ chord: "C", quality: "major" }];
  const { combat, events } = makeCombat({
    combatOpts: { pool: CMAJ, notePool: ["D"], holdChance: 1, playerMaxHp: 9999 },
  });
  combat.beatTick(0);
  combat.offBeatTick(0);
  const hold = combat.enemies[0];
  assert(
    !!hold && hold.kind === "hold" && hold.note === "D" &&
      hold.holdProgress === 0,
    "holdChance=1 spawns a hold-enemy (non-chord-tone pitch)",
  );
  // Unarmed: holding does nothing.
  combat.noteHoldStart("D");
  combat.advance(0);
  combat.advance(1);
  assert(hold.holdProgress === 0, "hold progress does NOT accrue while unarmed");
  arm(combat);
  combat.advance(2); // +1 beat, armed + held
  assert(
    hold.holdProgress > 0.99 && combat.enemies.length === 1,
    "armed + held accrues progress in beats",
  );
  combat.noteHoldEnd("D");
  assert(hold.holdProgress === 0, "release before full resets progress to 0");
  combat.noteHoldStart("D");
  combat.advance(2 + HOLD_BEATS + 0.05);
  assert(
    combat.enemies.length === 0 &&
      events.filter((e) => e.type === "holdkill").length === 1,
    `held ${HOLD_BEATS} beats without releasing -> hold-enemy dies`,
  );
  assert(
    combat.kills === 1 && combat.noteAttempts === 1 && combat.noteHits === 1,
    "hold success = one attempt + one hit",
  );
}

console.log("G3e: hold breach = attempt without hit; tap on hold pitch = hint");
{
  const CMAJ = [{ chord: "C", quality: "major" }];
  const { combat, events } = makeCombat({
    combatOpts: { pool: CMAJ, notePool: ["D"], holdChance: 1, playerMaxHp: 9999 },
  });
  combat.beatTick(0);
  combat.offBeatTick(0);
  arm(combat);
  // Tap (note-event) on the hold pitch: a hint, NOT an accuracy attempt.
  combat.handleNote({ note: "D" });
  assert(
    events.some((e) => e.type === "holdhint") && combat.noteAttempts === 0,
    "tapping a hold-enemy's pitch -> holdhint, no attempt counted",
  );
  // Let it breach without holding.
  combat.advance(0);
  combat.advance(NOTE_TIMER_BEATS + 0.1);
  assert(
    events.some((e) => e.type === "breach") &&
      combat.noteAttempts === 1 && combat.noteHits === 0,
    "hold-enemy breach = one attempt, zero hits",
  );
}

console.log("G3e: pitch never serves two kinds (cross-kind uniqueness, both ways)");
{
  const CMAJ = [{ chord: "C", quality: "major" }];
  // hold alive -> no tap spawn on the same pitch
  const a = makeCombat({
    combatOpts: { pool: CMAJ, notePool: ["D"], holdChance: 1, playerMaxHp: 9999 },
  });
  a.combat.beatTick(0);
  a.combat.offBeatTick(0); // hold D
  a.combat.offBeatTick(2); // next spawn slot: pool exhausted (D in use)
  assert(
    a.combat.enemies.length === 1,
    "living hold-enemy blocks any spawn on its pitch",
  );
  // tap alive -> no hold spawn on the same pitch (reverse direction)
  const b = makeCombat({
    combatOpts: { pool: CMAJ, notePool: ["D"], holdChance: 0, playerMaxHp: 9999 },
  });
  b.combat.beatTick(0);
  b.combat.offBeatTick(0); // tap D
  b.combat.holdChance = 1; // future spawns would be holds
  b.combat.offBeatTick(2);
  assert(
    b.combat.enemies.length === 1 && b.combat.enemies[0].kind === "note",
    "living tap-enemy blocks a hold spawn on its pitch",
  );
  // mixed sim: pitches unique across kinds, spawns stay non-chord-tone
  const m = makeCombat({
    seed: 13,
    combatOpts: { playerMaxHp: 9999, holdChance: 0.5 },
  });
  let uniqueOk = true;
  let inKeyOk = true;
  for (let i = 0; i < 96; i++) {
    m.combat.beatTick(i);
    m.combat.offBeatTick(i);
    m.combat.advance(i + 0.5);
    const pitches = m.combat.enemies.map((e) => e.note);
    if (new Set(pitches).size !== pitches.length) uniqueOk = false;
    for (const e of m.events.splice(0)) {
      if (e.type === "spawn" && m.combat.barChord.tones.includes(e.enemy.note)) {
        inKeyOk = false;
      }
    }
  }
  assert(uniqueOk, "mixed tap+hold sim: no pitch ever duplicated across kinds");
  assert(inKeyOk, "mixed sim: hold spawns also respect the non-chord-tone pool");
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
