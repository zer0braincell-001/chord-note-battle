// Reconstructed regression suite for src/midi-chord.js + src/midi-detector.js.
// The originals lived in expired session scratchpads; rebuilt (G3b step 0)
// against the CURRENT interfaces and checked into the repo root so they
// survive sessions. Run: node midi-test.mjs
// Synthetic = necessary-not-sufficient; the real gate is live piano.

import { classifyChord, PITCH_NAMES } from "./src/midi-chord.js";
import { MidiDetector, CHORD_WINDOW_MS } from "./src/midi-detector.js";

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
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

console.log("midi-chord: classifyChord (pure)");
{
  const eq = (got, want) => got && got.name === want;
  assert(eq(classifyChord([60, 64, 67]), "C"), "C major root position -> C");
  assert(eq(classifyChord([59, 62, 66]), "Bm"), "B minor -> Bm (the audio-era litmus)");
  assert(eq(classifyChord([59, 62, 65]), "Bdim"), "B dim -> Bdim");
  assert(eq(classifyChord([60, 64, 68]), "Caug"), "C aug -> Caug (symmetric: lowest pc wins)");
  assert(eq(classifyChord([55, 59, 62, 65]), "G7"), "G dom7 -> G7");
  assert(eq(classifyChord([60, 64, 67, 71]), "Cmaj7"), "C maj7 -> Cmaj7");
  assert(eq(classifyChord([57, 60, 64, 67]), "Am7"), "A min7 -> Am7");
  assert(eq(classifyChord([64, 67, 72]), "C"), "first inversion C/E -> C (inversion-proof)");
  assert(classifyChord([60, 64]) === null, "2 notes -> null");
  assert(classifyChord([60, 72, 64]) === null, "octave duplicates fold: still <3 distinct -> null");
  assert(classifyChord([60, 61, 62]) === null, "unknown cluster -> null");
  assert(PITCH_NAMES[0] === "C" && PITCH_NAMES.length === 12, "PITCH_NAMES shape");
}

// --- midi-detector harness: fake Web MIDI access, drive onmidimessage ---

function makeDetector() {
  const input = { id: "in1", name: "Fake Piano", onmidimessage: null };
  // Node's own `navigator` global is getter-only — replace it wholesale.
  Object.defineProperty(globalThis, "navigator", {
    value: {
      requestMIDIAccess: async () => ({ inputs: new Map([["in1", input]]) }),
    },
    configurable: true,
  });
  const det = new MidiDetector();
  const noteOn = (note, t) =>
    input.onmidimessage({ data: [0x90, note, 100], timeStamp: t });
  const noteOff = (note, t) =>
    input.onmidimessage({ data: [0x80, note, 0], timeStamp: t });
  return { det, noteOn, noteOff };
}
const WAIT = CHORD_WINDOW_MS + 40; // let the cluster window close

console.log("midi-detector: chord window, onNotesChange, onNoteOn");
{
  const { det, noteOn, noteOff } = makeDetector();
  const status = await det.start();
  assert(
    status.running && status.device.name === "Fake Piano" &&
      status.devices.length === 1,
    "start() attaches to the first input",
  );

  const chords = [];
  const notesSeen = [];
  const noteOns = [];
  det.onChordDetected((e) => chords.push(e));
  det.onNotesChange((n) => notesSeen.push(n.join(",")));
  det.onNoteOn((note, t) => noteOns.push({ note, t }));

  noteOn(60, 1000);
  noteOn(64, 1005);
  noteOn(67, 1010);
  await sleep(WAIT);
  assert(chords.length === 1, "one cluster -> exactly one chord event");
  const e = chords[0];
  assert(
    e.name === "C" && e.chord === "C" && e.quality === "major" &&
      JSON.stringify(e.notes) === "[60,64,67]" && e.timestamp === 1000,
    "chord event shape { chord, quality, name, notes sorted, timestamp=first noteOn }",
  );
  assert(
    JSON.stringify(noteOns) ===
      JSON.stringify([
        { note: 60, t: 1000 }, { note: 64, t: 1005 }, { note: 67, t: 1010 },
      ]),
    "onNoteOn fires per noteOn with (note, timestamp)",
  );
  assert(
    notesSeen.join("|") === "60|60,64|60,64,67",
    "onNotesChange fires with sorted held notes",
  );

  noteOff(64, 1200);
  assert(notesSeen.at(-1) === "60,67", "noteOff removes from held notes");
  noteOff(60, 1210);
  noteOff(67, 1220);

  // Second cluster after release -> a fresh window.
  noteOn(59, 2000);
  noteOn(62, 2004);
  noteOn(66, 2008);
  await sleep(WAIT);
  assert(chords.length === 2 && chords[1].name === "Bm", "next cluster -> Bm");
  noteOff(59, 2100); noteOff(62, 2100); noteOff(66, 2100);

  det.stop();
  assert(!det.running, "stop() stops");
}

console.log("midi-detector: sub-chord clusters emit no CHORD event");
{
  const { det, noteOn, noteOff } = makeDetector();
  await det.start();
  const chords = [];
  det.onChordDetected((e) => chords.push(e));

  noteOn(60, 1000); // single note
  await sleep(WAIT);
  assert(chords.length === 0, "1 held note at window close -> no chord event");
  noteOff(60, 1100);

  noteOn(60, 2000);
  noteOn(64, 2005); // dyad
  await sleep(WAIT);
  assert(chords.length === 0, "2 held notes at window close -> no chord event");
  noteOff(60, 2100); noteOff(64, 2100);

  noteOn(60, 3000);
  noteOn(61, 3005);
  noteOn(62, 3010); // unknown cluster
  await sleep(WAIT);
  assert(chords.length === 0, "unknown 3-note cluster -> no chord event");
  det.stop();
}

console.log("midi-detector G3b: note-target path (1 note), dyad ignored");
{
  const { det, noteOn, noteOff } = makeDetector();
  await det.start();
  const chords = [];
  const noteTargets = [];
  const noteOns = [];
  det.onChordDetected((e) => chords.push(e));
  det.onNoteDetected((e) => noteTargets.push(e));
  det.onNoteOn((n) => noteOns.push(n));

  noteOn(62, 1000); // single D3
  await sleep(WAIT);
  assert(noteTargets.length === 1, "1 held note at window close -> note event");
  const e = noteTargets[0];
  assert(
    e.note === "D" && e.pitchClass === 2 && e.midiNote === 62 &&
      e.timestamp === 1000,
    "note event shape { note, pitchClass, midiNote, timestamp=first noteOn }",
  );
  assert(chords.length === 0, "single note emits no chord event");
  noteOff(62, 1100);

  noteOn(60, 2000);
  noteOn(64, 2005); // dyad
  await sleep(WAIT);
  assert(
    noteTargets.length === 1 && chords.length === 0,
    "dyad -> neither note nor chord event (ignored)",
  );
  noteOff(60, 2100); noteOff(64, 2100);

  noteOn(60, 3000);
  noteOn(64, 3004);
  noteOn(67, 3008);
  await sleep(WAIT);
  assert(
    chords.length === 1 && chords[0].name === "C" && noteTargets.length === 1,
    "3+ notes -> chord path unchanged, no note event",
  );
  assert(noteOns.length === 6, "onNoteOn behavior unchanged (fires per noteOn)");
  det.stop();
}

console.log("midi-detector G3c.1: ignore-set (comping — hold chord + play notes)");
{
  const { det, noteOn, noteOff } = makeDetector();
  await det.start();
  const chords = [];
  const noteTargets = [];
  det.onChordDetected((e) => chords.push(e));
  det.onNoteDetected((e) => noteTargets.push(e));

  // Hold a C chord, then ignore its notes (as the game does on arm).
  noteOn(60, 1000); noteOn(64, 1005); noteOn(67, 1010);
  await sleep(WAIT);
  assert(chords.length === 1 && chords[0].name === "C", "held chord detected normally");
  det.setIgnoredNotes(new Set([60, 64, 67]));

  // Chord still held + ONE new note -> note event for the new note.
  noteOn(74, 2000); // D5
  await sleep(WAIT);
  assert(
    noteTargets.length === 1 && noteTargets[0].note === "D" &&
      noteTargets[0].midiNote === 74,
    "ignored chord held + 1 new note -> note event (comping works)",
  );
  assert(chords.length === 1, "no spurious chord event from the 4-note cluster");
  noteOff(74, 2100);

  // Chord held + TWO new notes -> effective dyad -> nothing (old rule).
  noteOn(74, 2500); noteOn(76, 2505);
  await sleep(WAIT);
  assert(
    noteTargets.length === 1 && chords.length === 1,
    "effective dyad over ignore-set -> no event",
  );
  noteOff(74, 2600); noteOff(76, 2600);

  // noteOff releases a note from the ignore-set: release+re-press E4.
  noteOff(64, 3000);
  noteOn(64, 3100);
  await sleep(WAIT);
  assert(
    noteTargets.length === 2 && noteTargets[1].note === "E",
    "noteOff frees the note from the ignore-set (re-press reads as a note)",
  );

  // G3c.3: clearIgnoredNotes purely forgets — held notes must NOT re-emit
  // (no auto re-arm; re-arming requires a fresh strike).
  const chordsBefore = chords.length;
  const notesBefore = noteTargets.length;
  det.clearIgnoredNotes();
  await sleep(WAIT);
  assert(
    chords.length === chordsBefore && noteTargets.length === notesBefore,
    "clearIgnoredNotes emits nothing (held notes never re-emit, G3c.3)",
  );
  det.stop();
}

console.log("midi-detector G3c.3: UNION resolve — staccato within the window counts");
{
  const { det, noteOn, noteOff } = makeDetector();
  await det.start();
  const chords = [];
  const noteTargets = [];
  det.onChordDetected((e) => chords.push(e));
  det.onNoteDetected((e) => noteTargets.push(e));

  // Staccato chord: first note released BEFORE the window closes.
  noteOn(60, 1000);
  noteOff(60, 1010); // released within the 60 ms window
  noteOn(64, 1015);
  noteOn(67, 1020);
  await sleep(WAIT);
  assert(
    chords.length === 1 && chords[0].name === "C" &&
      JSON.stringify(chords[0].notes) === "[60,64,67]",
    "staccato chord: released-in-window note still counts (union) -> C",
  );
  noteOff(64, 1100); noteOff(67, 1100);

  // Staccato single note: pressed AND released inside the window.
  noteOn(62, 2000);
  noteOff(62, 2005);
  await sleep(WAIT);
  assert(
    noteTargets.length === 1 && noteTargets[0].note === "D",
    "staccato note (press+release < window) still emits a note event",
  );

  // Comping edge: armed chord held+ignored, melody note played, and one
  // chord note released DURING that window — the ignore snapshot at window
  // open keeps the released chord note excluded (melody stays a note).
  noteOn(48, 3000); noteOn(52, 3005); noteOn(55, 3010);
  await sleep(WAIT); // chord event (C) -> game would ignore these
  det.setIgnoredNotes(new Set([48, 52, 55]));
  noteOn(74, 4000); // melody D
  noteOff(52, 4010); // release a chord note mid-window
  await sleep(WAIT);
  assert(
    noteTargets.length === 2 && noteTargets[1].note === "D",
    "release of an ignored note mid-window can't pollute the cluster (snapshot)",
  );
  det.stop();
}

console.log("midi-detector G3e: hold-duration tracking (additive)");
{
  const { det, noteOn, noteOff } = makeDetector();
  await det.start();
  const starts = [];
  const ends = [];
  const noteTargets = [];
  det.onNoteHoldStart((n, t) => starts.push({ n, t }));
  det.onNoteHoldEnd((n, dur) => ends.push({ n, dur }));
  det.onNoteDetected((e) => noteTargets.push(e));

  noteOn(60, 1000);
  assert(
    starts.length === 1 && starts[0].n === 60 && starts[0].t === 1000,
    "noteOn starts a hold (midiNote + timestamp)",
  );
  assert(det.getHeldDuration(60) !== null, "getHeldDuration tracks while held");
  await sleep(WAIT); // window closes -> note event too
  noteOff(60, 1450);
  assert(
    ends.length === 1 && ends[0].n === 60 && ends[0].dur === 450,
    "noteOff ends the hold with noteOn->noteOff duration",
  );
  assert(det.getHeldDuration(60) === null, "released note is no longer tracked");
  assert(
    noteTargets.length === 1 && noteTargets[0].note === "C",
    "AUDIT: hold tracking does not eat the note-event path",
  );

  // Ignored notes never start a hold (defensive: stale ignore entry).
  det.setIgnoredNotes(new Set([62]));
  noteOn(62, 2000);
  noteOff(62, 2300);
  assert(
    starts.length === 1 && ends.length === 1,
    "ignored note fires neither holdStart nor holdEnd",
  );
  det.stop();
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
