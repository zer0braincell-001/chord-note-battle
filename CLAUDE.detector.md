# CLAUDE.md — Piano Chord Reader + Training Games

## 0. How to use this file
- Read THIS file AND `progress.md` at the start of every task, before doing anything.
- This file is the single source of truth for goal, architecture, and rules.
- Do not restart planning. Continue from the current phase recorded in `progress.md`.
- Default to action, not explanation. Do not explain basics.

## 1. Project goal
A browser program that detects **piano/keyboard chords in real time from the microphone**, then training games built on top of the detector.
The chord detector must work and pass its accuracy gate (Phase 4) **before any game work begins**.

## 2. Locked architecture — do NOT redesign
- Platform: **Browser**, plain static site.
- Language: **Vanilla JavaScript** (ES modules). HTML + CSS + JS only.
- Audio: **Web Audio API** (`getUserMedia` + `AnalyserNode`). Built-in FFT.
- Runtime dependencies: **ZERO**. No npm packages, no frameworks, no bundler, no build step.
- Instrument target: **Piano / keyboard**.
- Detection model: **onset-triggered, windowed single-shot classification** (real-time feel — NOT free-running continuous guessing).

Rationale (do not relitigate): zero runtime deps satisfies the no-dependency rule; Web Audio gives real-time FFT natively; browser gives cross-platform game UI with no install.

## 3. Hard rules for Claude Code
- Do NOT redesign the architecture in section 2.
- Do NOT add runtime dependencies. No npm/frameworks/build tools.
  - Exception: a **dev-time localhost static server** is required (`getUserMedia` needs a secure context; `file://` will block the mic). This is not a runtime dependency. Use whatever is already installed — prefer `python -m http.server`, else `npx serve`, else VS Code Live Server. Report which one you used.
- Do NOT touch code outside the scope specified in the current prompt.
- Do NOT rewrite tests that are currently passing.
- Only ask the user for things only a human can do (allow mic permission, play notes/chords into the mic, judge subjective feel). Never ask what you can determine from the project.
- Keep functions small. Keep the detector isolated behind a clean interface so games consume events only.

## 4. Progress logging — MANDATORY
At the END of every phase, BEFORE reporting back, append an entry to `progress.md` (create it if missing):
- Phase number + name
- Date
- What was implemented
- Files added/changed
- How to run & verify (exact user steps from PowerShell)
- Results / metrics (e.g. detection accuracy)
- Known issues / limits
- Next phase

Append-only. Never delete past entries.

## 5. Report-back format — every task
End every task with:
1. Summary of what was done.
2. Files touched.
3. EXACT user steps to run/verify (assume the user starts from PowerShell).
4. Results/metrics or errors.
5. Blockers or decisions the user must make (if any).

## 6. Roadmap

### Phase 0 — Bootstrap + mic proof-of-life
- Minimal structure: `index.html`, `src/main.js`, `style.css`. No build step.
- `getUserMedia` mic access, served over localhost.
- Render a live input-level meter (or waveform) proving audio flows.
- Gate: user opens the localhost page, allows mic, sees the meter react to sound.

### Phase 1 — Chromagram
- From the mic `AnalyserNode`, compute a 12-bin **chroma** (pitch-class) vector per frame.
- Render the 12 chroma bins live as bars.
- Gate: playing single piano notes lights the correct pitch class.

### Phase 2 — Onset detection
- Detect chord onsets (spectral flux / energy rise).
- On each onset, capture a ~150–250 ms window and average its chroma.
- Gate: one clean strike → exactly one onset (threshold tuned; minimal false triggers).

### Phase 3 — Triad classification (major/minor only)
- Templates for 24 triads (12 major + 12 minor) as 12-d chroma profiles.
- Match onset-window chroma via cosine similarity; output best chord + confidence; below threshold → `"unknown"`.
- Render detected chord name + confidence per strike.
- Gate: measured accuracy on clean major/minor triads, **target ≥ 85%**. Report common confusions.

### Phase 4 — Detector module + interface — MILESTONE / GATE
- Wrap detection into ONE module exposing an event interface: `onChordDetected({ chord, confidence, timestamp })`.
- Add debounce so a single strike emits once.
- Minimal tests on a few pre-recorded chroma buffers.
- Gate: stable, reusable detector emitting chord events. **No game work starts before this passes.**

--- Games below start ONLY after Phase 4 passes. ---

### Phase 5 — Game Mode 1: Chord Combat
- N enemies; each requires a specific chord to defeat. Correct detected chord = hit.
- Consumes ONLY the detector event interface from Phase 4.

### Phase 6 — Game Mode 2: Key Trainer
- User picks a key (e.g. do = C). Only that key's diatonic chords appear/are used.
- Simple practice loop within the selected key.

### Phase 7 — Game Mode 3: Degree / Progression Trainer
- Train scale degrees (I ii iii IV V vi vii°) and common progressions (e.g. I–V–vi–IV, ii–V–I).
- Implement standard, well-documented progressions only.

## 7. Scope guardrails
- v1 = clean single-instrument input, low noise, major/minor triads, one chord at a time.
- 7ths, inversions, extended chords, noisy rooms = later, not now.
- Realistic detection floor: **~200–250 ms per chord**. Design game pacing around this, not against it.
