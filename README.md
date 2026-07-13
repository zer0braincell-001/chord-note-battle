# Piano Chord Combat

A browser rhythm-combat game for practicing piano chords and melody together, played with a real digital piano over MIDI. Each 2-bar block shows one diatonic chord — strike it to ARM the block, then pick off note-enemies (tap or hold) with melody notes before they breach the ring. Vanilla JS, Web MIDI + Web Audio, zero runtime dependencies, no build step.

## Run

```
python -m http.server 8000
```

Open `http://localhost:8000/` in **Chrome** (Web MIDI required) with a **digital piano connected via USB MIDI**. Flow: Connect MIDI → Start beat → Calibrate timing (play along ~12 hits) → Ready → Start.

## Status

Core mechanics are solid and live-tested: arm/gate loop, tap + hold enemies, phased spawn director, synthesized drum groove, pitch-colored sprites, HP/score/accuracy. Currently single mode, key of C only (multi-key and special enemies are on the roadmap — see `progress.md` for the full build log and `mode1.md` for the design spec).

## Tests

```
node g3-test.mjs
node midi-test.mjs
```
