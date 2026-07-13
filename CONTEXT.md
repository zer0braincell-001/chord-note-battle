# CONTEXT.md — Piano Chord Game (Handoff to Game-Design Chat)

Purpose: orient a fresh chat on the FINISHED chord detector so game design starts from reality.
Authority note: this file is a human-written summary. The SOURCE OF TRUTH is `progress.md` in the project folder (written by Claude Code from the actual code). Bring BOTH files to the new chat. If they ever conflict, progress.md wins — especially for the exact detector interface shape.

## Project in one line
Browser app (vanilla JS, Web Audio, ZERO runtime dependencies) that detects piano chords from a microphone. The detector is DONE (Phases 0–4 complete). Games are NEXT and are NOT designed yet.

## Locked architecture — do NOT redesign
- Platform: browser, plain static site. Served on localhost (`python -m http.server 8000`). getUserMedia needs a secure context, so localhost is required; `file://` will not work.
- Language: vanilla JavaScript, ES modules. HTML + CSS + JS only.
- Audio: Web Audio API (getUserMedia + AnalyserNode, built-in FFT).
- Runtime dependencies: ZERO. No npm packages, frameworks, bundlers, or build step. A dev-time localhost server is allowed and is NOT a runtime dependency.
- Instrument: piano/keyboard (digital or acoustic), MIC ONLY (no line-in assumption).

## Detector status: COMPLETE and live-verified on real piano
Pipeline: mic → onset detection → mature-window chroma capture → triad classification → event interface.
- Phase 0: mic capture + level meter + waveform.
- Phase 1: 12-bin chromagram, pure `computeChroma()` in src/chroma.js. fftSize 32768. Peak-picking, noise gate, dynamic-range compression (exp 0.4), 50–4200 Hz range, per-frame normalization.
- Phase 1 tilt: an octave weight (F_REF=220, OCTAVE_TILT=0.5) favors lower-frequency bins so played fundamentals beat contaminating upper harmonics. This is what fixed D major / E major (see below). Live-verified 5/5. OCTAVE_TILT=0 reproduces old behavior.
- Calibration: user clicks Calibrate in silence; noise floor measured; silence threshold derived; persisted in localStorage. MUST be re-run per room/mic/piano session AND after any signal change.
- Input level guidance: three zones (too quiet / green / clipping) + clip counter, so the user finds the mic sweet spot. SETUP step, not gameplay.
- Phase 2: onset detection, pure src/onset.js. One strike = one onset (350 ms refractory + a release gate: energy must fall ≥12 dB below the post-onset peak before a new onset can fire — a held/swelling note cannot retrigger). Two real strikes ~400 ms apart still = two onsets.
- Phase 2 capture timing: the averaging window is +160..+340 ms after the onset (CAPTURE_START_MS=160, CAPTURE_MS=180), chosen so the chroma is captured when MATURE, not during the attack swell. Early capture used to misread (e.g. D major briefly looked like F# minor before the note settled); this fixed it.
- Phase 3: triad classification, pure src/chord.js. 24 BINARY templates (12 major + 12 minor), cosine similarity. Returns top chord + confidence + full ranked 24 list. Decision tiers: >=0.85 accept immediately; 0.7–0.85 accept only if gap-to-2nd >=0.03 else "uncertain"; <0.7 "uncertain".
- Phase 4: whole pipeline wrapped behind a single module (src/detector.js / DetectorCore) with an event interface + lifecycle controls. main.js is now render-only and is the interface's first client.

## IMPORTANT: latency changed
Strike → result is now ~340–355 ms (was ~240 ms; the mature-capture fix added time, correctness chosen over speed). GAME PACING MUST BUDGET ~350 ms per chord. No chord changes expected faster than that.

## Hard, confirmed facts (do NOT re-litigate)
- Signal SOURCE matters more than code. A phone-speaker piano caused most early "ghost note" chaos; a real piano works.
- Real piano: correct note dominant from D#2 upward. C2–D2 have weak fundamentals — OUT OF SCOPE.
- Harmonic overlap is physics: a chord tone's 3rd harmonic (perfect fifth) lands on another pitch class, making some chords bleed toward a relative/neighbor chord. Do NOT add aggressive harmonic suppression (it broke A#m vs F#maj discrimination). The working combo is binary templates + high-confidence bypass + the octave tilt.
- D major and E major were the hardest (bleed to F# minor / G# minor via harmonics). The octave tilt FIXED them — live-verified 5/5 correct. NOTE: after any chroma change you MUST re-calibrate before judging; an earlier "tilt made it worse" report was from a non-recalibrated session and was wrong.
- HPS (harmonic product spectrum) was considered and NOT needed — the tilt solved it. Do not add HPS unless a future need is proven.
- Detector accuracy on major/minor triads: strong across the board after the tilt.

## CRITICAL design implication for games
The detector returns a RANKED list, not just a single answer. Games usually KNOW the expected/target chord, so they should match the expected chord against the detector's top-2/top-3 rather than demanding top-1. This is the correct architecture and makes any residual marginal cases a non-issue. Design games to consume the ranked list + expected-chord context.

## Detector interface
Games consume ONLY the src/detector.js event interface — never the internal chroma/onset/chord code.
Shape (CONFIRM EXACT FINAL SIGNATURE FROM progress.md's "Detector public interface" section):
`onChordDetected({ chord, quality, name, confidence, ranked:[{name,score}...], timestamp, captureWindow })`
Lifecycle: start(), stop(), calibrate(), resetCalibration(), subscribe(listener)/unsubscribe(listener), plus read access to input-level/clip state for a setup screen.
If a game needs new detector behavior, extend it THROUGH this interface, not by reaching inside chroma.js/onset.js/chord.js.

## Scope guardrails
- v1 = major/minor triads only, one chord at a time, clean single piano, calibrated mic.
- dim / aug / 7th / extended = OUT for v1. Roadmap: dominant 7th in v1.5, dim/aug/extended in v2.
- Detection floor ~350 ms per chord — game pacing must respect it.

## Standing rules for Claude Code (from the user, always enforce)
- Do NOT redesign the locked architecture. Do NOT add runtime dependencies.
- Do NOT touch code outside the scope specified in the current prompt.
- Do NOT rewrite passing tests. Do NOT explain basics; default to action.
- After each phase, append to progress.md (phase, date, what, files, how to verify, results, known issues, next).
- Only ask the user for human-only actions (allow mic, play into mic, judge subjective feel).
- Synthetic tests are necessary-not-sufficient; the REAL gate is live mic verified by the user. This bit us repeatedly — trust live mic over synthetic passes.
- After any chroma/signal change, re-calibrate before judging results.

## Game design status: NOTHING DESIGNED YET — design WITH the user first
User's explicit rule: AVOID AI-SLOP GAMES. Mechanics, loop, feel, and progression must be designed together with the user BEFORE any game CLAUDE.md or code.
Three intended modes (concepts only, mechanics undefined):
1. Chord Combat — enemies each require a specific chord to defeat.
2. Key Trainer — pick a key (do = C); only that key's diatonic chords appear.
3. Degree / Progression Trainer — scale degrees (I ii iii IV V vi) and common progressions.
Do NOT generate any game CLAUDE.md or game code until the design is worked out with the user.

## How to start the design chat
Open a new chat, attach THIS file + the project's progress.md, and open with something like:
"Read CONTEXT.md and progress.md. The detector is done (Phase 4). I want to DESIGN the game WITH you before any CLAUDE.md or code — I hate AI-slop games. Start with Mode 1 (Chord Combat): challenge me on mechanics, loop, and what makes it fun. Don't just agree with me."
