# progress.md — Piano Chord Reader + Training Games

Append-only phase log. Newest entry last.

---

## Phase 0 — Bootstrap + mic proof-of-life

- **Date:** 2026-07-11
- **What was implemented:**
  - Minimal static site: `index.html` + `src/main.js` (ES module) + `style.css`. No build step, zero runtime dependencies.
  - "Start microphone" button → `getUserMedia` (echo cancellation, noise suppression, and auto-gain disabled — raw signal for later chord detection).
  - Audio graph: `MediaStreamSource` → `AnalyserNode` (fftSize 2048, smoothing 0).
  - Live input-level meter (RMS → dB, -60..0 dB range) plus live waveform rendered on a canvas via `requestAnimationFrame`.
  - Errors (permission denied, no mic) are shown in the status line.
- **Files added/changed:** `index.html`, `src/main.js`, `style.css`, `progress.md` (all new).
- **Dev server:** `python -m http.server` (Python 3.11.9 already installed). Localhost is a secure context so `getUserMedia` works; `file://` would not.
- **How to run & verify (PowerShell):**
  1. `cd C:\Users\ASUS\piano-chord-game`
  2. `python -m http.server 8000`
  3. Open `http://localhost:8000/` in a browser.
  4. Click **Start microphone**, allow mic access.
  5. Speak / play notes: level meter and waveform must react; status line shows the sample rate.
- **Results / metrics:** Server verified serving all three files (HTTP 200 for `/`, `/src/main.js`, `/style.css`). Mic reaction is the human-verified gate — requires the user to allow the mic and make sound.
- **Known issues / limits:** No detection logic yet; meter is proof-of-life only. `AudioContext` is created on button click (satisfies browser autoplay policy).
- **Next phase:** Phase 1 — Chromagram (12-bin pitch-class vector from the `AnalyserNode`, rendered as live bars).

---

## Phase 1 — Chromagram

- **Date:** 2026-07-11
- **What was implemented:**
  - New module `src/chroma.js` with pure function `computeChroma(freqData, sampleRate, fftSize) -> Float32Array(12)` (index 0 = C … 11 = B). No DOM access — reusable/testable for later phases. Also exports `PITCH_CLASSES` labels.
  - Mapping: per FFT bin, bin frequency → MIDI pitch → pitch class (mod 12); linear magnitude (dB → 10^(dB/20)) accumulated per class; restricted to 60–2000 Hz; max-normalized per frame (silence → all zeros).
  - `AnalyserNode.fftSize` raised 2048 → **16384** (try/catch fallback to 8192). Bin width logged to console and shown in the status line.
  - `getFloatFrequencyData()` feeds `computeChroma` every animation frame; result rendered as 12 labeled live bars (C…B) below the waveform. Phase 0 level meter + waveform untouched and still running off the same single audio graph.
- **Files added/changed:** `src/chroma.js` (new); `src/main.js`, `index.html`, `style.css` (modified).
- **How to run & verify (PowerShell):**
  1. `cd C:\Users\ASUS\piano-chord-game`
  2. `python -m http.server 8000` (skip if already running)
  3. Open `http://localhost:8000/`, click **Start microphone**, allow mic.
  4. Play single piano notes — the bar for the played pitch class should dominate (harmonics light related classes faintly; the fundamental should win).
- **Results / metrics:**
  - Offline Node sanity test on synthetic spectra: 440 Hz → A, 261.63 Hz → C, 82.41 Hz → E, silence → all zeros, C-major triad (C4+E4+G4 peaks) → exactly C/E/G at 1.00. All pass.
  - Bin width at 48 kHz with FFT 16384: **2.93 Hz** (2.69 Hz at 44.1 kHz). No fallback needed in offline test; browser fallback path is in place.
- **Known issues / limits:** Bin-to-pitch-class rounding gets coarse below ~60 Hz (adjacent semitones < 1 bin apart), which is why the 60 Hz floor exists. Piano harmonics will partially light the fifth/octave classes — expected; the template matcher in Phase 3 handles this.
- **Next phase:** Phase 2 — Onset detection (spectral flux, capture ~150–250 ms window per strike).

---

## Phase 1 — fix: low notes under-represented in chromagram

- **Date:** 2026-07-11
- **Diagnosis:** two compounding causes.
  1. Linear-magnitude folding + per-frame max-normalization: a low fundamental 25 dB under a high note's strongest partial folded to 10^(-25/20) ≈ 0.06 of the max — an invisible bar.
  2. (Found via the new diagnostics) naive dynamic-range compression then inflated the noise floor: ~1300 in-range bins at −100 dB sum to more than one −20 dB peak, flattening the whole vector. Compression requires a noise gate.
- **What was implemented (all inside the chroma path):**
  - `src/chroma.js`: power-law compression of linear magnitude, exponent **0.4** (a 20 dB gap shrinks from 10× to ≈2.5×), plus a noise gate — bins below `max(−80 dB absolute, frame peak − 40 dB)` are skipped. High-pass floor lowered 60 → **50 Hz**. New export `analyzeChroma()` returning `{ chroma, raw, topBins, loBin, hiBin, binWidth }` for diagnostics; `computeChroma()` signature unchanged and still pure.
  - `src/main.js`: `fftSize` 16384 → **32768** (try/catch fallback to 16384); `DEBUG = true` flag with throttled console log (~4×/sec) printing the pre-normalization chroma vector, top-3 FFT bins (freq, dB, pitch class), and the min/max bin indices in use. Set `DEBUG = false` to silence.
  - Display: verified bars render height = chroma × 100% with no hidden threshold — a 0.3 value shows at 30% height. No change needed.
- **Files added/changed:** `src/chroma.js`, `src/main.js` (modified). Phase 0 code untouched.
- **How to run & verify (PowerShell):**
  1. `cd C:\Users\ASUS\piano-chord-game`
  2. `python -m http.server 8000` (skip if already running)
  3. Open `http://localhost:8000/` (Ctrl+F5), F12 → Console, click **Start microphone**.
  4. Play a low note (C2/E2 region): its pitch-class bar must clearly light; console shows its bin as a top-3 contributor.
  5. Play a low+high two-note interval: BOTH bars visible (low one ≥ ~0.3 of the high one).
- **Results / metrics:**
  - Bin width at 48 kHz / FFT 32768: **1.465 Hz**; bins used: **35–1365** (51.3–1999.5 Hz) — no valid low bins excluded.
  - Offline regression: 440→A, 261.63→C, 82.41→E, silence→zeros, C-major triad→C/E/G at 1.00 all pass; new test 65.41 Hz (C2) → C passes at both 32768 and fallback resolution.
  - Synthetic two-note interval (C2 at −45 dB under E4 at −20 dB): low-C bar **0.056 → 0.316** (old vs new). Single low C2 with harmonics: C=1.00, G=0.45 (from the 3rd harmonic — expected), all else 0.
- **Known issues / limits:**
  - FFT 32768 at 48 kHz = **~683 ms analysis window** — fine for a static chromagram display but too long for onset-windowed classification; **revisit window size at Phase 2** (likely a separate smaller-FFT path or time-domain windowing for the detector).
  - The −80 dB absolute gate assumes a reasonably quiet room; in a noisy room bins may pass the gate during silence (bars flicker). Onset gating in Phase 2 makes this moot.
  - DEBUG flag is ON; turn off (`DEBUG = false` in `src/main.js`) once the fix is confirmed live.
- **Next phase:** Phase 2 — Onset detection (unchanged).

---

## Phase 1 — fix #2: high notes (C5+) not registering; harmonic ghost classes

- **Date:** 2026-07-11
- **Symptoms (real mic; synthetic tests did not catch these):** notes from ~C5 up don't register; low notes light ghost classes from harmonics (F lights A and C).
- **What was implemented (chroma path only):**
  - **Peak-picking** in `analyzeChroma`: only bins that are a local spectral maximum vs both immediate neighbors AND pass the noise gate fold into the chroma vector. Cuts broadband strike-noise / harmonic-skirt smearing across all 12 classes — the leading suspect for high notes drowning (a high note concentrates energy in a few bins; smear used to out-vote it).
  - **Ceiling 2000 → 4200 Hz** (covers piano fundamentals to C8 = 4186 Hz). C5–C7 fundamentals' upper partials and C7/C8 fundamentals were previously cut. Floor stays 50 Hz. Bin/Hz range logged each debug batch.
  - **Gate unchanged but transparent:** debug log now shows, per top bin, `gate=PASS/FAIL(±margin dB)` so a gated-out audible note is visible in the console before we tune the gate.
  - **Browser debug log** (DEBUG=true, ~4×/sec): raw pre-normalization 12-vector; top-5 bins one line each — freq, dB, pitch class, `peak=yes/no`, `gate=PASS/FAIL(±dB)`; bin index + Hz range + current gate level.
- **Files added/changed:** `src/chroma.js`, `src/main.js` (modified). Phase 0 untouched; `computeChroma` signature/purity unchanged.
- **How to run & verify (PowerShell):**
  1. `cd C:\Users\ASUS\piano-chord-game`
  2. `python -m http.server 8000` (skip if running)
  3. `http://localhost:8000/`, Ctrl+F5, F12 → Console, **Start microphone**.
  4. Play C5, C6, C7 singly — each must light its class; if one stays dark, read its top-bin line: `peak=no` → picking bug; `gate=FAIL` → gate tuning next.
  5. Play low F — F bar must dominate; C/A ghosts may show but visibly weaker.
- **Results / metrics (synthetic — necessary but NOT sufficient; the real gate is the live browser console):**
  - All prior tests pass unchanged. New: C5/C7/C8 pure tones → C ✓ (C7/C8 were impossible before — above the old ceiling).
  - Realistic F2 harmonic series (fund −35 dB, 2nd −28, 3rd −30, 5th −38): **F wins at 1.00**; ghosts C=0.53, A=0.37 — present but subordinate, as chroma physics dictates (Phase 3 templates absorb this).
  - 20-bin flat plateau folds ≤1 class (peak-picking works). Gate annotation verified: a −70 dB note 45 dB under a −25 dB peak logs `gate=FAIL(−5.0dB)`.
  - Range at 48 kHz/FFT 32768: bins 35–2867 ≈ 51.3–4199.8 Hz.
- **Known issues / limits:**
  - Ghost classes can't drop to zero — real harmonics land on real pitch classes; the fix is relative dominance + Phase 3 template matching.
  - The 40 dB relative gate can eat a quiet second note during a loud one (demonstrated synthetically). Deliberately NOT changed this pass — awaiting live gate PASS/FAIL data from the user's console.
  - DEBUG still ON for this diagnosis pass.
- **Next phase:** Phase 2 — Onset detection (after user confirms this fix live).

---

## Phase 1 — fix #3 (calibration): room noise lights bars; G ghost on low F

- **Date:** 2026-07-11
- **Check requested — was the fix #2 silence fix missing or insufficient?** Insufficient by design, plus one genuine gap: fix #2 gated per-bin at `max(−80 dB, peak − 40 dB)`, but real room-noise bins can sit above −80 dB and normalization stretches whatever passes to full height; and there was NO frame-level silence cutoff at all, so a single passing noise bin normalized to 1.0. A persistent room peak (e.g. hum/resonance near 196 Hz = G) passes all fix-#2 gates: it IS a local peak, above −80, within 40 dB of a played note — the suspected source of the full-height G on a played F. Reproduced synthetically (see tests).
- **What was implemented:**
  - `src/calibration.js` (new, pure — no DOM/audio/storage): `summarizeEnergiesDb`, `deriveThresholdDb`, `isSilent`, `meanPerBin`.
  - **Threshold formula:** `mean + max(3σ, 6 dB)`. Justification: 3σ clears ~99.7% of noise frames for roughly stationary noise; the 6 dB floor (≈2× amplitude) covers very steady noise where σ≈0 and 3σ alone would sit inside normal flicker.
  - **Calibrate button** (enabled once mic runs): samples **2 s** of ambient audio with a live countdown in the calibration status line; records frame-energy mean+σ AND the per-bin mean dB spectrum (−∞ readings clamped to −120 before averaging).
  - **Frame-energy silence gate:** each frame's RMS dB below the calibrated threshold → chroma renders all zeros. Uncalibrated fallback: conservative **−45 dB** default with a visible "click Calibrate" hint.
  - **Per-bin floor (C):** `analyzeChroma`/`computeChroma` accept optional 4th arg `noiseFloorDb`; a bin must stand **+10 dB** (~3× amplitude) above its measured ambient level, on top of the existing gates. Signature backward-compatible; purity kept.
  - **Persistence (D):** calibration saved to `localStorage` (`pcg-calibration-v1`, floors rounded to 0.1 dB ≈ 115 KB), auto-loaded on page load; per-bin floor only applied if stored fftSize/sampleRate match the live graph. Threshold always shown in the status line. **Reset calibration** button clears storage.
  - **Debug (F):** every throttled log now starts with `[energy] −47.2dB vs thr −44.0dB PASS/FAIL(±x dB)`; silent frames log "chroma zeroed"; top-bin lines now show each bin's own effective gate (incl. calibrated floor).
- **Files added/changed:** `src/calibration.js` (new); `src/chroma.js`, `src/main.js`, `index.html`, `style.css` (modified). Phase 0 rendering untouched.
- **How to run & verify (PowerShell):**
  1. `cd C:\Users\ASUS\piano-chord-game` ; `python -m http.server 8000` (skip if running)
  2. `http://localhost:8000/`, Ctrl+F5, F12 → Console, **Start microphone**.
  3. **Stay silent**, click **Calibrate**, wait out the 2 s countdown. Status line shows the derived threshold.
  4. Silence → all bars at zero, console shows `[energy] … FAIL — silent, chroma zeroed`.
  5. Low F → F dominates; C ghost subdued; **G should be gone**. If G persists, paste the `[chroma raw]` + top-bin lines (its gate line will show why it passes).
- **Results / metrics (synthetic — necessary-not-sufficient; live mic is the gate):** 14/14 new tests pass (threshold math, σ-vs-6dB regimes, empty input, silence cutoff boundary, per-bin means, back-compat). G-ghost scenario: F3 at −30 dB + room peak at 196 Hz/−52 dB → without calibration G lights; with calibrated floor (−55 dB at that bin) G = 0, F = 1. Full fix-#2 regression suite unchanged, all pass.
- **Known issues / limits:** calibration is per room/mic/gain — recalibrate when any change; loud transient during calibration skews it (just recalibrate); soft playing near the noise floor gets zeroed (inherent trade-off); DEBUG still ON.
- **Next phase:** Phase 2 — Onset detection (after live confirmation).

---

## Phase 1 — CLOSED (confirmed facts — permanent context, do not re-litigate)

- **Date:** 2026-07-11
- **Signal SOURCE matters more than expected.** A phone speaker playing piano produced garbled harmonics, weak low fundamentals, and double-transduction distortion — most of the earlier "ghost note" chaos came from that, not the code. On a REAL piano the correct pitch class is dominant.
- **Confirmed working on real piano:** correct note dominant from **D#2 upward**, even with mild room noise. Notes below D#2 (C2–D2) have weak fundamentals and are **OUT OF SCOPE** for now — do not add code to chase them.
- **Calibration condition rule:** calibration must be captured under the SAME conditions as play (real piano + this mic + this room). Recalibrate when any of these change.
- **Harmonic overlap** (e.g. low F lighting A via its 5th harmonic) is expected physics, left for Phase 3's template matcher to resolve. Do NOT add aggressive harmonic suppression.

---

## Phase 2 — Onset detection

- **Date:** 2026-07-11
- **What was implemented:**
  - `src/onset.js` (new, pure — no DOM/audio): `OnsetDetector` class. Onset fires when short-window RMS (a) clears the **calibrated** silence gate (`setGate()` re-syncs whenever calibration changes/resets; conservative default when uncalibrated — nothing hardcoded per-room), (b) rises ≥ **8 dB** above the minimum of the last 6 frames (scale-free rise criterion: sensitive to strikes, blind to steady sustain and to decay, which only falls), and (c) is ≥ **250 ms** after the previous onset (refractory: one strike = one event, sustain/decay can't retrigger).
  - **Analyser choice (justification):** the 32768 display analyser spans ~683 ms — far too slow for onsets. Added ONE second `AnalyserNode` at **fftSize 8192** (~171 ms @ 48 kHz, 5.86 Hz bins — inside the 150–250 ms capture spec and adequate resolution down to the in-scope D#2 floor). Onset TIMING doesn't need a spectrum at all: it uses the RMS of the last **2048 samples (~43 ms)** sliced off the tail of the existing display analyser's time buffer — fast attack response, no third node. Live chroma display and calibration untouched.
  - **Capture:** on onset, skip **40 ms** (attack transient), then collect per-frame chroma from the 8192 analyser via existing `computeChroma` for **200 ms**, average with new pure `averageChroma()` (chroma.js), re-normalize, freeze.
  - **UI:** amber onset flash dot, onset counter, and a second frozen "Last onset chroma" 12-bar panel beside the live one.
  - **Debug (DEBUG=true):** per onset logs timestamp, rms vs gate, rise; after capture logs frame count + averaged 12-vector.
- **Files added/changed:** `src/onset.js` (new); `src/chroma.js` (added `averageChroma`), `src/main.js`, `index.html`, `style.css` (modified).
- **How to run & verify (PowerShell):**
  1. `cd C:\Users\ASUS\piano-chord-game` ; `python -m http.server 8000` (skip if running)
  2. `http://localhost:8000/`, Ctrl+F5, F12 → Console, **Start microphone**, **Calibrate** in silence (same room/mic/piano conditions as play).
  3. One clean strike → flash blinks once, counter +1, frozen panel shows the chord's chroma ~¼ s later.
  4. Strike and HOLD → still exactly one onset while it rings.
  5. Two strikes ~½ s apart → two onsets; rapid double-strike (<¼ s) → one.
  6. Speech/noise near threshold shouldn't count strikes; if it does, note the `rise` values in the console — the 8 dB rise constant is the tuning knob.
- **Results / metrics (synthetic = necessary-not-sufficient; live mic is the gate):** 8/8 onset tests pass — single spike → 1; spike + slow decay (−1 dB/frame ring-out) → 1; two spikes 400 ms apart → 2; two spikes 100 ms apart → 1 (refractory); below-gate spikes → 0; steady sustain → 0; `averageChroma` mean + renormalize + empty cases. Calibration (14/14) and chroma regression suites unchanged, all pass.
- **Known issues / limits:**
  - The 8192 capture spectra reach ~171 ms back, so the earliest capture frames include some pre-onset audio; the average is dominated by post-onset sustain. If Phase 3 accuracy suffers, bias capture start later (e.g. +120 ms) before touching anything else.
  - Very soft strikes below the calibrated gate produce no onset by design (same trade-off as the silence gate).
  - Total latency strike → frozen chroma ≈ 240 ms + one frame — matches the ~200–250 ms detection floor in CLAUDE.md §7; game pacing must respect it.
  - Capture chroma uses global gates only (per-bin calibrated floor is 32768-geometry; not applied to the 8192 analyser).
- **Next phase:** Phase 3 — Triad classification (24 templates, cosine similarity, ≥85% gate).

---

## Phase 3 — Triad classification (major/minor)

- **Date:** 2026-07-11
- **Gate status:** implementation + synthetic tests done; **accuracy gate (≥85% on clean triads, live piano) PENDING user measurement** — protocol below.
- **What was implemented:**
  - `src/chord.js` (new, pure — no DOM): 24 binary triad templates (12 major `[0,4,7]`, 12 minor `[0,3,7]`), template-building explicit for later weighting/tuning. `cosineSimilarity`. `classifyChord(chroma12)` → `{ chord, quality, name, confidence, ranked (top 3), scores (all 24) }`. Named constants: `CONFIDENCE_THRESHOLD = 0.7`, `MIN_GAP = 0.03` — best score below threshold OR best−2nd gap below MIN_GAP → name `"uncertain"`, ranked list still exposed.
  - Wired to Phase 2 pipeline: on each capture completion the averaged onset chroma is classified; chord name (large, green; gray when uncertain) + confidence + ranked top-3 with scores displayed in the onset panel.
  - Debug (DEBUG=true): per onset, input 12-chroma (existing log) + full ranked 24-template scores in one line.
  - No changes to chroma/onset/calibration logic or Phase 0. No harmonic suppression.
- **Files added/changed:** `src/chord.js` (new); `src/main.js`, `index.html`, `style.css` (modified).
- **How to run & measure the gate (PowerShell):**
  1. `cd C:\Users\ASUS\piano-chord-game` ; `python -m http.server 8000` (skip if running)
  2. `http://localhost:8000/`, Ctrl+F5, F12 → Console, **Start microphone**, **Calibrate** in silence.
  3. Play ≥20 clean major/minor triads (root position, one strike each, mid-register, ≥D#2, mix of roots/qualities), noting expected vs displayed. Accuracy = correct / total; gate ≥ 85%. Record common confusions (the ranked top-3 shows the runner-up every time).
- **Results / metrics (synthetic = necessary-not-sufficient; live piano is the gate):**
  - 14/14 tests: all 24 binary triads self-classify at confidence 1.0 (sweep); harmonic-bumped C major → C major at 0.983; empty → uncertain (conf 0); uniform → uncertain (conf 0.5); C+E+G+A → uncertain via the gap rule (C major ties A minor at 0.866, gap 0.000) with ranked list intact.
  - Prior onset (8/8) and calibration (14/14) suites unchanged, all pass.
- **Known issues / limits:**
  - A SINGLE low note with typical harmonics classifies as its major chord (Phase 1's measured low-F profile F:1.0/C:0.53/A:0.37 → "F major") — inherent to chroma templates; v1 scope is one CHORD at a time, so acceptable, but don't be surprised in live testing.
  - C+E+G+A-type ambiguities (relative major/minor sharing two tones) intentionally return uncertain rather than guessing.
  - Binary templates are the deliberate starting point; if live confusions cluster (e.g. major↔minor of same root), tune tone weights in `buildTemplate` — the hook is already isolated.
- **Next phase:** Phase 4 — Detector module + event interface (after the ≥85% live gate passes).

---

## Phase 3 — fix (harmonic-aware templates)

- **Date:** 2026-07-11
- **Live results driving this fix (real piano, calibrated):** C, G, D correct; F misses entirely; A sometimes; E "uncertain" — the harmonic-overlap pattern. Diagnosis: real F major chroma carries C's 3rd harmonic (→G), A's 5th (→C#), F's own harmonics (→C, A); binary templates punish all of it as noise while A minor's template (A,C,E) collects F major's strongest side-energy.
- **What was implemented (`src/chord.js` only — chroma/onset/calibration/Phase 0 untouched):**
  - **(A) Diagnosis logging:** confirmed already present from Phase 3 (per onset: input 12-chroma + all 24 ranked scores); DEBUG remains true. No change was needed.
  - **(B) Harmonic-aware templates:** each chord tone now contributes `HARMONIC_WEIGHTS = [[+0, 1.0], [+7, 0.5], [+4, 0.33]]` (named, tunable): +0 = fundamental & octave harmonics 1/2/4; +7 = 3rd harmonic (octave+fifth) at ~1/2 amplitude; +4 = 5th harmonic (2 octaves+major 3rd) at ~1/3. **Weight justification:** ideal-string harmonic amplitudes fall roughly as 1/n, so h3 ≈ 1/3–1/2 and h5 ≈ 1/5–1/3 of the fundamental; piano hammers excite lows strongly, and our 0.4-power chroma compression flattens ratios further — 0.5/0.33 sits in that band. Higher harmonics are weak/inharmonic on piano and omitted. Summed over the three chord tones, then L2-normalized. `classifyChord` signature and cosine matching unchanged.
  - **(C) Thresholds re-checked, unchanged:** realistic harmonic input scores ≈0.999 vs confusers 0.55–0.79; clean binary triads 0.898; uniform 0.64. `CONFIDENCE_THRESHOLD=0.7` / `MIN_GAP=0.03` still separate these cleanly.
- **Files added/changed:** `src/chord.js` (modified); test file updated in scratchpad.
- **Test adjustments (legitimate template-change consequences, each verified):**
  - Binary-triad confidence bound relaxed from >0.99 to ≥ threshold (they now score 0.898 — correct classification unchanged, 6/6).
  - Old "C+E+G+A → uncertain" case: harmonic templates now resolve it to **A minor at 0.879** (its template genuinely collects that tetrad best). Gap-rule coverage replaced with an exact two-template-tie input (gap 0.0000 → uncertain ✓).
  - Single low F note (Phase 1 ghost profile): F major still ranks 1st (0.780) but A# minor is 0.756 → gap 0.024 → **uncertain**. Improvement: single notes no longer masquerade as major chords; the classifier only commits to actual chords.
- **Results / metrics (synthetic = necessary-not-sufficient; live piano is the gate):** 21/21 chord tests pass. NEW required cases: F major w/ harmonics → **F major 0.999**, beating A minor 0.757 and C major 0.549; A minor w/ harmonics → **A minor 0.999**, beating F major 0.787 and C major 0.771; E major and E minor w/ harmonics both correct (the live-miss case). Onset (8/8) and calibration (14/14) suites unchanged.
- **Known issues / limits:** genuinely ambiguous tetrads (C6/Am7) resolve to the minor chord rather than uncertain — acceptable for v1 triads-only scope; single notes intentionally read uncertain.
- **Next phase:** re-run the live ≥85% gate (C, G, D, **F, A, E** especially), then Phase 4.

### Live observation (2026-07-11, post-fix context)
- User confirmed: **high-register F major classifies correctly on the current code; only low-register F fails.** Register matters, not the chord identity.
- Consistent with the harmonic-aware template hypothesis: low-register chord tones have proportionally stronger 3rd/5th harmonics (more of their energy lands on +7/+4 pitch classes), which overwhelmed the binary templates; higher registers are fundamental-dominated and worked either way.
- Implication for tuning: if low-register chords still miss, the lever is register-dependent behavior (e.g. heavier harmonic weights are correct for low chords) — collect ranked top-3 scores from LOW-register strikes specifically before touching `HARMONIC_WEIGHTS`.

---

## Phase 3 — prereq: input level guidance

- **Date:** 2026-07-11
- **Why:** app must work for any piano (digital or acoustic) via mic only. The failure modes are physical mic placement, not software: too far → signal below the calibrated gate (uncertain results); too close → ADC clipping (corrupted spectrum). Solved with visual guidance only — deliberately NO gain node, no signal processing, no attempt to repair clipped audio (detection-only rule).
- **What was implemented (UI only — chord/onset/chroma/calibration logic untouched):**
  - **Three-zone level indicator** under the level meter, updated every frame in the existing animation loop: RED "Too quiet — move mic closer" when frame RMS is below the calibrated gate; GREEN "Input level OK" in the good range; RED "Too loud — move mic further away" when clipping.
  - **Clipping detection:** `getByteTimeDomainData()` each frame on the 8192 capture analyser (a passive tap — its onset/capture behavior is unaffected; chosen because its ~171 ms buffer at ~60 fps means no clip between frames can slip through, unlike the 683 ms display analyser whose byte read is mostly stale). Any sample at 0 or 255 (uint8 saturation = ±1.0 float) = clipping. The "too loud" zone is held for **1 s** after the last clipped sample (`CLIP_HOLD_MS`) so it's actually visible. Clip warning takes priority over the quiet warning.
  - **Clip counter** in the status line (` — clips: N`), counting rising edges (one strike that clips = one count, not one per frame), reset on page refresh.
- **Files added/changed:** `src/main.js`, `index.html`, `style.css` (modified). No logic modules touched; no tests changed.
- **How to verify the three zones (PowerShell):**
  1. `cd C:\Users\ASUS\piano-chord-game` ; `python -m http.server 8000` (skip if running)
  2. `http://localhost:8000/`, Ctrl+F5, **Start microphone**, **Calibrate** in silence.
  3. **RED low:** stay silent → "Too quiet — move mic closer".
  4. **GREEN:** play at normal volume from a sensible distance → "Input level OK" while notes ring.
  5. **RED high:** put the mic right against the speaker/soundboard and strike hard (or tap the mic) → "Too loud — move mic further away" holds ≥1 s, and the status line shows ` — clips: N` incrementing once per clipping strike.
- **Results / metrics:** `main.js` parse-checked OK; all files served (HTTP 200). Zone behavior is inherently a live check — steps above.
- **Known issues / limits:** during idle silence the indicator reads "Too quiet" by definition (RMS below gate) — it is meaningful while playing, not as an idle state; a future polish could show a neutral idle state, deferred as out of scope for this prereq.
- **Next phase:** re-run the live ≥85% Phase 3 gate with good mic placement, then Phase 4.

---

## Phase 3 — fix: high-confidence bypass

- **Date:** 2026-07-11
- **Problem:** `classifyChord` returned "uncertain" even at top-1 = 0.90 because the gap-to-2nd rule (<0.03) fired regardless of absolute score. Gap ambiguity is meaningful for middling scores, irrelevant when one template already dominates.
- **What was implemented (`src/chord.js` only):** new named constant `HIGH_CONFIDENCE_THRESHOLD = 0.85`. Decision logic now: best ≥ 0.85 → return top chord immediately (no gap check); best in [0.7, 0.85) → gap check as before; best < 0.7 → uncertain. `classifyChord` signature unchanged.
- **Files added/changed:** `src/chord.js` (modified); chord test file updated in scratchpad.
- **Test changes:**
  - NEW required branch case: asymmetric C-major/A-minor template blend + light noise → top-1 **0.906** with gap **0.0016** → now returns **"C major"** (old logic: uncertain). ✓
  - The prior exact-tie test scored 0.942 — above the new bypass, so it would (correctly) return a chord now; to keep gap-rule coverage it was moved into the mid band by adding uniform noise (lowers both tied cosines equally): conf **0.831**, gap 0.0000 → still uncertain. ✓
  - Single-note safeguard unaffected: lone low F scores 0.780 < 0.85, gap 0.024 → still uncertain. ✓
- **Results / metrics:** 22/22 chord tests pass; no other suites affected (chord.js only).
- **Known issues / limits:** an exact tie at ≥0.85 now resolves to the first-sorted template rather than uncertain — accepted; real inputs that score 0.85+ against two templates simultaneously are near-identical matches where either answer is defensible, and live data showed the gap rule was costing correct 0.90 results.
- **Next phase:** re-run the live ≥85% Phase 3 gate, then Phase 4.

---

## Phase 3 — fix: binary templates (revert harmonic-aware)

- **Date:** 2026-07-11
- **Root cause (confirmed from live console data):** **harmonic-aware templates collapsed discrimination for chords sharing 2 tones; binary templates let the signal's natural harmonics do the work.** The input chroma already contains the piano's harmonics from Phase 1 signal processing — modeling them again in the templates double-counted them. Concrete live case: real A# minor input (C#:1.000 A#:0.956 F:0.763 F#:0.520) scored F# major 0.921 over A# minor 0.850, because A#'s 3rd harmonic lands on F (+7), handing F# major's template a large contribution from the very note that should distinguish A# minor.
- **What was implemented (`src/chord.js` only):** templates reverted to binary — 1.0 at each chord tone, 0 elsewhere, L2-normalized. `HARMONIC_WEIGHTS` kept as a commented-out reference labelled "removed: caused false matches between chords sharing 2 tones". classifyChord signature, cosine similarity, `HIGH_CONFIDENCE_THRESHOLD`, and gap logic all untouched.
- **Why the original harmonic-template motivation still holds up:** the earlier live F-major misses are now covered by the high-confidence bypass, not by template shaping — realistic harmonic-series F major scores **0.909** against binary templates (A minor 0.841), above the 0.85 bypass. The bypass was the load-bearing fix; the harmonic templates were redundant with the signal and harmful to close-relative discrimination.
- **Files added/changed:** `src/chord.js` (modified); chord test file updated in scratchpad.
- **Results / metrics (synthetic = necessary-not-sufficient; live mic is the gate):** 24/24 chord tests pass, including the two NEW disambiguation cases: realistic A# minor → **A# minor 0.944 vs F# major 0.859** (was misclassified live); realistic F# major → **F# major 0.974 vs A# minor 0.746**. Harmonic-series F major / A minor / E major / E minor all still classify correctly (0.905–0.909, via bypass). Binary triads back to conf 1.000. Mid-band tie still uncertain (0.750, gap 0). Single low F note reads "F major" at 0.921 again — accepted single-note behavior for v1 scope (documented in Phase 3 entry).
- **Test adjustments (legitimate revert consequences):** single-low-F expectation restored to "F major" (bypass at 0.921); C+E+G+A info line now shows C major 0.866 (exact tie resolved by sort order under the bypass).
- **Known issues / limits:** single notes again read as their major chord — inherent to binary templates + bypass; v1 scope is one chord at a time.
- **Next phase:** re-run the live ≥85% Phase 3 gate (include A#m vs F#maj and the F/A/E set), then Phase 4.

---

## Phase 4 — Detector module + interface (MILESTONE)

- **Date:** 2026-07-11
- **Gate context:** Phase 2 and Phase 3 gates PASSED on live mic (D/E major is a known physics-limited edge, always present in top-2 — accepted for v1).
- **What was implemented:**
  - `src/detector.js` (new): the ONE module games consume. Two classes:
    - `DetectorCore` — pure (no DOM/Web Audio): onset → capture window → average → classify → dispatch. Node-testable. Debounce = onset refractory (250 ms) + single-completion capture ⇒ one strike emits exactly one event.
    - `ChordDetector` — browser wrapper: mic, both analysers, calibration (incl. localStorage persistence), level/clip tracking, rAF loop. Delegates detection to `DetectorCore`.
  - `src/main.js` refactored to be the module's **first client**: render-only (meters, waveform, chroma bars, zone pill, onset panel, chord display, debug logs). All detection state deleted from it. Phase 0 render functions kept verbatim.
  - Bug found & fixed during refactor: status-line rewrites via `textContent` detached the `#clip-count` span, making clip counts invisible; the span is now re-appended on every status rewrite.
  - **DSP untouched:** chroma.js, onset.js, calibration.js, chord.js (binary templates + decision tiers) unchanged.

### Detector public interface (STABLE — game code relies on this)

```js
import { ChordDetector } from "./detector.js";
const detector = new ChordDetector();
```

**Lifecycle**
- `await detector.start()` → `{ running, sampleRate, fftSize, binWidth, calibration, thresholdDb }`. Requests mic, starts the loop. Idempotent.
- `detector.stop()` — stops loop, releases mic. Calibration + listeners survive a stop/start cycle.
- `await detector.calibrate()` → resolves with the calibration after ~2 s of ambient sampling (user must stay silent; progress via frame events). Rejects if not running.
- `detector.resetCalibration()` — clears stored calibration, reverts to conservative default gate.
- `detector.getStatus()` → `{ running, calibration|null, thresholdDb, sampleRate, fftSize, binWidth }`.
- `detector.getLevelState()` → `{ rmsDb, thresholdDb, zone: "quiet"|"ok"|"clipping", clipCount }` — for game setup screens reusing the mic-placement guidance.

**Events** (both return an unsubscribe function)
- `detector.onChordDetected(cb)` — fires once per strike (debounced), ~240 ms after the onset:
  ```js
  {
    chord: "C",              // root pitch class of best match
    quality: "major"|"minor",
    name: "C major"|"uncertain",  // "uncertain" per decision tiers; ranked still filled
    confidence: 0.94,        // best cosine score
    ranked: [ { name, score, chord, quality } × 24 ],  // FULL sorted list — match expected chords against top-2/3
    chroma: Float32Array(12),// averaged onset-window chroma (index 0 = C)
    timestamp: 1234.5,       // onset time, performance.now() ms
  }
  ```
- `detector.onFrame(cb)` — per animation frame (UI feedback, not game logic): `{ timestamp, rms, rmsDb, thresholdDb, silent, zone, clipCount, timeData, live (analyzeChroma result | null), onset ({ isOnset, rise, rmsDb, gateDb } | null), calibrating (remaining ms | null), calibration }`.

- **Files added/changed:** `src/detector.js` (new); `src/main.js` (rewritten as client). index.html/style.css unchanged. DSP modules unchanged.
- **How to run & verify (PowerShell):**
  1. `cd C:\Users\ASUS\piano-chord-game` ; `python -m http.server 8000` (skip if running)
  2. `http://localhost:8000/`, Ctrl+F5, F12 → Console, **Start microphone**, **Calibrate** in silence.
  3. Everything must behave exactly as before the refactor: level meter + waveform live; zone pill; live chroma bars; calibrate countdown + persisted threshold; one flash/count per strike; chord name + confidence + top-3 per strike; clip counter now actually visible in the status line when clipping.
- **Results / metrics:** 12/12 new DetectorCore tests (subscribe receives correct full payload incl. 24-entry sorted `ranked`; unsubscribe stops events; strike+decay → 1 event; rapid double strike → 1 event; separated strikes → 2 events; multi-listener add/remove). All prior suites re-run unchanged: chord 24/24, onset 8/8, calibration 14/14. Both browser files parse-checked; all served (HTTP 200).
- **Known issues / limits:** chord events arrive ~240 ms after the strike (capture window) — game pacing must respect CLAUDE.md §7; `onFrame.timeData` is a live reference (copy if retained); calibration per-bin floor only applies when FFT geometry matches (unchanged from Phase 3).
- **Next phase:** GATE CHECK by user (live parity per steps above), then Phase 5 — Game Mode 1: Chord Combat, consuming ONLY this interface.

---

## Phase 3 — fix: octave-weighted chroma fold (user-authorized post-Phase-4 DSP fix)

- **Date:** 2026-07-11
- **Problem (live data):** low D major (F#3 185 Hz, A3 220 Hz, D4 293 Hz) coin-flips with F# minor (e.g. D:0.808 vs F#m:0.797 and the reverse) because F#3's 3rd harmonic (~555 Hz) lands on C# as strong as the played D. Distinguishing fact: played fundamentals sit an octave+ BELOW the contaminating harmonic.
- **What was implemented (`src/chroma.js` only):** each bin's fold contribution is multiplied by `(F_REF / f)^OCTAVE_TILT` before the existing normalization. **Final values: `F_REF = 220`, `OCTAVE_TILT = 0.5`** — named constants at the top; raising OCTAVE_TILT favors fundamentals harder (risk: starves high notes); **`OCTAVE_TILT = 0` reproduces pre-tilt behavior exactly** (weight = 1). Peak-picking, noise gate, compression, 50–4200 Hz range, and normalization untouched. `computeChroma` signature/purity unchanged.
- **Measured effect (same synthetic low-D-major spectrum, hot C# harmonic at −28 dB):**
  - No tilt: D major 0.889 vs F# minor 0.858 — gap **0.031**, the coin-flip edge seen live.
  - Tilt 0.5: D major **0.932** vs F# minor **0.847** — gap **0.085** (2.7×), clear of the 0.85 bypass.
  - Guard: C6 (1046.5 Hz) + 2nd/3rd harmonics still folds to C as the strongest class (C = 1.0). C5/C7/C8 single-tone regressions unchanged.
- **Test changes:** two new asserted tests (low D major → "D major" not F# minor; C6 guard). Magnitude shifts from the tilt appear only in PRINTED (non-asserted) outputs: C-major-triad bars now C=1.00/E=0.89/G=0.82 (was all 1.00) and F2 ghost levels shrink (C 0.53→0.37, A 0.37→0.20 — an improvement). No asserted expectation needed adjusting. All suites pass: chroma (incl. 2 new), calibration 14/14, chord 24/24, onset 8/8, detector 12/12.
- **Known issues / limits:** the tilt slightly deprioritizes upper chord tones in mixed-register voicings (E/G bars at 0.89/0.82 for an equal-level C4-E4-G4 triad) — cosine matching absorbed this in every test, but watch live for high-register chords drifting toward their root's class. Live gate: user must verify BOTH low chords (D/E major vs relative minors) AND high notes/chords.
- **Next phase:** user live gate on this fix, then Phase 5 (Phase 4 interface unaffected — detector consumes chroma.js unchanged).

---

## Phase 2 — fix: single-onset + mature-capture timing

- **Date:** 2026-07-11
- **Live bugs (console-timestamp confirmed):** (1) one strike fired TWO onsets ~300 ms apart (e.g. #92 t=297320 → #93 t=297624) — the 250 ms refractory didn't absorb the note-maturation energy rise; (2) the FIRST onset captured during the attack swell, where chroma is harmonic-dominated (#92: D 0.541 / C# 0.740 → misread F# minor) while the mature reading ~300 ms later was correct (#93: D 0.904 / C# 0.421 → D major). A longer refractory alone would have locked in the WRONG early reading, so both were fixed together.
- **What was implemented:**
  - `src/onset.js`: refractory **250 → 350 ms** (`DEFAULT_REFRACTORY_MS`), plus a **release gate** (`DEFAULT_RELEASE_DB = 12`): after an onset, no new onset can fire until energy has fallen ≥12 dB below the post-onset peak. A held/maturing note never releases → cannot retrigger regardless of swell size or elapsed time; a real second strike is preceded by decay → re-arms normally. `process()` now also returns `released` for debugging.
  - `src/detector.js` (the onset/capture wiring since Phase 4 — main.js is render-only, so "wiring" lives here): capture window moved from **+40..+240 ms → +160..+340 ms** post-onset (`CAPTURE_START_MS = 160`, `CAPTURE_MS = 180`) — averages the mature region instead of the attack swell. Chord events now include `captureWindow: { startMs, endMs }` offsets.
  - `src/main.js`: per-onset debug log now prints the capture window offsets (C).
  - Untouched: chroma.js (DSP/tilt), calibration.js, chord.js, Phase 0.
- **Latency note:** strike → chord event is now ~**340–355 ms** (was ~240 ms), exceeding the CLAUDE.md §7 200–250 ms target — correctness wins per this fix's mandate. Game pacing (Phase 5+) must budget ~350 ms.
- **Files added/changed:** `src/onset.js`, `src/detector.js`, `src/main.js` (modified).
- **How to run & verify (PowerShell):**
  1. `cd C:\Users\ASUS\piano-chord-game` ; `python -m http.server 8000` (skip if running)
  2. `http://localhost:8000/`, Ctrl+F5, F12 → Console, **Start microphone**, **Calibrate** in silence.
  3. Single strike, let it ring ≥1 s → onset counter +1 exactly (no second onset as the note matures).
  4. Low D major (the #92/#93 chord) → ONE event reading **D major** (console `[chord]` line shows window `+160..+340ms` and D-dominant chroma).
  5. Two deliberate strikes ~½ s apart → two onsets; rapid double <¼ s → one.
- **Results / metrics (synthetic = necessary-not-sufficient; live mic is the gate):**
  - NEW: strike-that-swells (partial decay to −34, 16 dB swell after refractory expiry) → **1 onset** (old logic: 2 — swell blocked by release gate, not by refractory).
  - NEW: capture-selection — chroma C#-dominant until +220 ms then D-dominant → captured average **D 1.00 vs C# 0.64** (D-dominant, matching live #93).
  - NEW: `captureWindow` offsets reported as +160..+340 ms.
  - All prior suites pass unchanged: onset 6/6 legacy + 1 new, detector 12/12 legacy + 3 new, chroma (incl. tilt checks), chord 24/24, calibration 14/14. Two-spikes-400 ms and rapid-double-strike behavior preserved.
- **Known issues / limits:** a genuinely fast second strike on the SAME still-ringing chord that decays <12 dB between strikes would be swallowed by the release gate — `DEFAULT_RELEASE_DB` is the tuning knob if live playing hits this; latency now ~350 ms (see above).
- **Next phase:** user live gate on this fix (steps above), then Phase 5.

---

## Addendum — Detector public interface corrections (supersedes timing details in the Phase 4 entry)

- **Date:** 2026-07-11
- The Phase 4 "Detector public interface" section remains valid EXCEPT for these updates from the "Phase 2 — fix: single-onset + mature-capture timing" pass (game code must use these values):
  - `onChordDetected` fires **~340–355 ms** after the strike (was ~240 ms) — capture window is now +160..+340 ms post-onset. Game pacing must budget ~350 ms per chord.
  - Event payload gains one field: `captureWindow: { startMs: 160, endMs: 340 }` (offsets from the onset, ms).
  - Onset debounce is now refractory **350 ms** (was 250) plus a **release gate** (energy must fall ≥12 dB below the post-onset peak before a new onset can fire). Consequence for games: an immediate re-strike of a still-loudly-ringing chord may not register — prompts should leave a beat between chords.
  - `OnsetDetector.process()` return value gains a `released` boolean (debug/inspection only).
- Everything else in the Phase 4 interface doc (lifecycle methods, event shape, `ranked` as full sorted 24-list, `getLevelState`, unsubscribe functions) is unchanged and current.

---

## Fase G1 — Chord Combat vertical slice (beat + on-beat judging + latency-masking 2 tahap + 1 musuh greybox)

- **Tanggal:** 2026-07-11
- **Konteks:** era game dimulai. `CLAUDE.md` root diganti versi game (detektor-era diarsipkan utuh di `CLAUDE.detector.md`). Desain: `mode1.md` (locked). DSP/detektor TIDAK disentuh.
- **Apa yang diimplementasikan:**
  - `src/game/beatclock.js` — `BeatClock`: AudioContext output sendiri (context mic detektor tak tersentuh); click tersintesis (square osc, aksen tiap 4 beat) dijadwalkan lookahead (~120 ms) di audio clock, **100 BPM** tetap. **Pemetaan clock (crux):** `epochPerfMs = performance.now() − actx.currentTime×1000` disampel saat start, di-smooth tiap tick scheduler (anti-drift antar hardware clock); `outputLatency` (fallback `baseLatency`) ikut dihitung. Indikator visual & judging membaca clock yang SAMA (`getPhase()`/`judge()` — rAF cuma paint tick). Fungsi murni `nearestBeatOffset()` + `judge(tPerf, userOffset)` → `{ beatIndex, offsetMs, rawOffsetMs, onBeat }`, window **±100 ms** (tuning).
  - `src/game/combat.js` — `CombatG1` (tanpa DOM): 1 musuh greybox `{chord, quality, label, timerBeats}` (pool 10 chord mayor/minor umum, tanpa repeat berturut), timer visual **8 beat** (habis → refill; loss = G3), 1 hit = mati, respawn di beat tick berikutnya. **Pipeline 2 tahap:** `handleOnset` (instan) → judge timing → event `windup`; `handleChord` (~350 ms) → identitas top-1 exact (`chord`+`quality`, `"uncertain"` selalu miss) → event `kill`/`miss`. Damage TIDAK pernah ditampilkan di tahap 1.
  - `src/game/ui.js` — `GameUi` (DOM only): lamp beat + counter bar·beat (phase dari audio clock), arena greybox (musuh berwarna per quality + label chord absolut + bar timer), proyektil CSS travel **360 ms** ≈ latency identitas (masking), flash "ON BEAT!"/"off (±ms)" instan di windup, hasil kill/miss saat landing. **Kalibrasi timing-offset (tap-to-beat):** 12 tap spasi/klik, 2 pertama dibuang, mean disimpan di localStorage `pcg-timing-offset-v1` (TERPISAH dari kalibrasi noise-floor); diterapkan di `judge`.
  - `src/main.js` — wiring saja: `frame.onset.isOnset` → `gameUi.notifyOnset(frame.timestamp)` (tahap 1); `onChordDetected` → `gameUi.notifyChord(event)` (tahap 2). `index.html`/`style.css` + section game.
- **File dibuat/diubah:** `CLAUDE.md` (diganti versi game), `CLAUDE.detector.md` (arsip, baru), `src/game/beatclock.js`, `src/game/combat.js`, `src/game/ui.js` (baru); `src/main.js`, `index.html`, `style.css` (diubah). DSP tidak disentuh.
- **Cara verifikasi live (PowerShell):**
  1. `cd C:\Users\ASUS\piano-chord-game` ; `python -m http.server 8000` (skip kalau masih jalan)
  2. `http://localhost:8000/`, Ctrl+F5 → **Start microphone** → **Calibrate** (senyap).
  3. **Start beat** → click 100 BPM bunyi, lamp pulse sinkron; biarkan 1–2 menit → tidak drift.
  4. **Calibrate timing** → tap spasi 12× mengikuti click → offset tersimpan & tampil.
  5. Mainkan chord musuh ON beat → "ON BEAT!" nyala INSTAN, proyektil terbang, musuh mati ~350 ms kemudian.
  6. Chord SALAH → proyektil meleset ("miss — wanted X, heard Y"), musuh tetap hidup.
  7. Chord BENAR tapi OFF beat → indikator "off (±ms)" (bukan ON BEAT), musuh TETAP mati → dua sumbu terbukti terpisah.
- **Hasil (synthetic = perlu-tapi-tidak-cukup; gerbang = live mic user):** 16/16 test G1 lulus (grid judging ±50 ms/mid-grid; windup instan sebelum chord event; benar+off-beat = kill dengan onBeat=false; salah+on-beat = miss; uncertain = miss walau field chord cocok; chord tanpa windup diabaikan; respawn + timer per beat). Kelima suite lama (detector/onset/chord/chroma+tilt/calibration) tetap lulus. Parse OK; semua file diserve (HTTP 200).
- **Known issues / limits:** timer musuh belum menghukum (refill placeholder — loss di G3); pool chord G1 statis 10; window on-beat ±100 ms & travel proyektil 360 ms = angka tuning awal, nilai final dari live feel; tap-calibration pakai mean 10 tap (median bisa dipertimbangkan kalau live noisy); click = osc sintesis (drum loop asli = fase nanti sesuai mode1 §0).
- **Next:** G2 — ekonomi-beat + HP musuh + concurrent + targeting top-1 (no-2-chord-sama). (Butuh otorisasi user.)

---

## Fase G1-MIDI — migrasi game layer ke MIDI

- **Tanggal:** 2026-07-12
- **Konteks shift:** harmonik audio punya hard ceiling (Bm→Dmaj sistemik). Game layer pindah ke Web MIDI (mode1.md versi MIDI = sumber kebenaran desain). Identitas chord exact ~0 ms; dim/aug/7th terbuka tanpa workaround.
- **Apa yang diimplementasikan:**
  - `src/midi-chord.js` (baru, pure, Node-testable): `classifyChord(pitchClasses) -> { chord, quality, name } | null`. **Interval-set based** — coba tiap pitch class sebagai root, cocokkan pola interval (set equality, bukan cosine template). v1: major, minor, dim, aug, dom7, maj7, min7 (`QUALITIES` = tabel, mudah ditambah). Inversion-proof (fold ke pitch class); <3 pc atau bentuk tak dikenal → null; bentuk simetris (aug) resolve ke pc terendah (deterministik). Nama sesuai mode1 §2: C, Bm, Bdim, Caug, G7, Cmaj7, Am7.
  - `src/midi-detector.js` (baru): `MidiDetector` — `navigator.requestMIDIAccess()` (zero dep, Chrome), track noteOn/noteOff per note number, **chord window 60 ms** setelah noteOn pertama dalam cluster lalu classify note aktif; emit `{ chord, quality, name, notes:[midi], timestamp }` (timestamp = noteOn pertama, ruang performance.now). `onNotesChange(cb)` per perubahan (feedback UI nada ditekan). Lifecycle: `start()` (pilih input pertama), `stop()`, `listDevices()`, `setDevice(id)`, unsubscribe dari tiap `on*`. **Rekonsiliasi clock:** timestamp MIDI sudah di ruang performance.now; pemetaan audio↔perf (+outputLatency) sudah hidup di `BeatClock` G1 (disampel di start, di-smooth per tick scheduler) — `beatClock.judge(event.timestamp)` langsung konsisten, tanpa offset tambahan.
  - `src/game/combat.js`: pipeline **kolaps ke SATU fase** — `handleChord(event)` menilai timing dari `event.timestamp` + identitas exact (chord+quality) dalam satu momen; emit windup → kill/miss berurutan. `handleOnset`/pending dihapus (konsep "uncertain" hilang — classifier MIDI return null, tanpa event).
  - `src/game/ui.js`: setup flow MIDI — tombol **Connect MIDI**, status device, `<select>` device (muncul hanya jika >1), readout nada ditekan (mis. "notes: B2 D3 F#3"). **Kalibrasi timing-offset (tap-to-beat) DIHAPUS** beserta localStorage-nya; noise-floor tidak pernah relevan di layer game. Proyektil tetap ada sebagai **estetika** (travel 250 ms; visual kill/miss ditunda ke landing dengan guard anti-race respawn).
  - `src/game/beatclock.js`: `ON_BEAT_WINDOW_MS` 100 → **80 ms** (default MIDI, tunable). Sisanya tak berubah.
  - `src/main.js`: wiring game → `MidiDetector`; hook mic→game dilepas (panel mic tetap sebagai demo DSP lama). `CLAUDE.md` root di-update ke fakta MIDI.
  - **DSP lama tidak dihapus & tidak disentuh:** chroma.js, onset.js, chord.js, calibration.js, detector.js tetap; demo mic di halaman masih berfungsi.
- **File dibuat/diubah:** baru `src/midi-chord.js`, `src/midi-detector.js`; diubah `src/game/combat.js`, `src/game/ui.js`, `src/game/beatclock.js`, `src/main.js`, `index.html`, `style.css`, `CLAUDE.md`.
- **Cara verifikasi live (PowerShell):**
  1. `cd C:\Users\ASUS\piano-chord-game` ; `python -m http.server 8000` (skip kalau jalan)
  2. Chrome → `http://localhost:8000/`, Ctrl+F5 → **Connect MIDI** (piano USB tersambung, pedal sustain lepas) → nama device muncul.
  3. Tekan chord apa pun → readout nada + `[midi chord]` di console. **Litmus utama: Bm → "Bm", bukan D.** Coba juga Bdim, Caug, G7, inversi C/E.
  4. **Start beat** → click 100 BPM + lamp sinkron, biarkan 1–2 menit → tidak drift.
  5. Chord musuh ON beat → "ON BEAT!" + proyektil + musuh mati (landing 250 ms, murni estetika).
  6. Chord salah → miss, musuh hidup. Chord benar OFF beat → musuh mati tapi indikator "off (±ms)" — dua sumbu tetap terpisah.
- **Hasil (synthetic = perlu-tapi-tidak-cukup; gerbang = live piano):** midi-chord 15/15 (semua kasus wajib: C, **Bm**, Bdim, Caug, G7, inversi, <3 → null; plus Cmaj7/Am7/F#/cluster tak dikenal/fold duplikat/MIDI mentah). g1-test 14/14 di API satu-fase (windup+kill satu panggilan; Bm membunuh Bm; D vs Bm = miss; benar+off-beat tetap kill; judge menerima timestamp MIDI). Kelima suite DSP lama tetap lulus tak tersentuh. Parse OK; semua file diserve (HTTP 200).
- **Known issues / limits:** sustain pedal memperpanjang noteOn — chord window bisa mengklasifikasi gabungan nada lama+baru (warning di hint; mitigasi = roadmap); device hot-plug setelah start belum ditangani (perlu reconnect); catatan test: g1-test di-update ke API satu-fase karena API combat berubah sah oleh migrasi (bukan rewrite test yang lulus tanpa alasan).
- **Next:** G2 — ekonomi-beat + HP + concurrent + exact-match targeting (no-2-chord-sama; vocabulary dim/aug/7th boleh masuk pool per mode1 §10). Butuh otorisasi user.

---

## Fase G1-MIDI — fix: on-beat window digeser ke beat yang DIDENGAR (+outputLatency)

- **Tanggal:** 2026-07-12
- **Bug (live):** judgment on-beat berpusat di scheduled beat time AudioContext, padahal pemain mempersepsi beat di scheduled + outputLatency → harus menekan LEBIH AWAL dari beat yang didengar agar dihitung on-beat.
- **Akar masalah:** rumus `firstBeatPerfMs()` (referensi judging) sebenarnya sudah `+ outputLatency`, TAPI nilainya disampel sekali di `start()` — Chrome umumnya masih melaporkan `outputLatency = 0` sesaat setelah context dibuat dan baru mengisinya setelah audio mengalir. Efektif: offset = 0, judging center = scheduled time.
- **Fix (satu titik, `src/game/beatclock.js` `firstBeatPerfMs()` saja):** baca `actx.outputLatency` (fallback `baseLatency`) LIVE setiap kali referensi judging dihitung, konversi detik→ms. `firstBeatPerfMs()` hanya dipakai `judge()` — beat clock/scheduler, indikator visual (`getPhase()` tetap pakai sampel lama), dan chord window MIDI tidak disentuh.
- **File diubah:** `src/game/beatclock.js` (satu method).
- **Cara verifikasi live (bukan synthetic — sesuai instruksi):** Chrome → `http://localhost:8000/` (Ctrl+F5) → Connect MIDI → Start beat → tekan chord TEPAT di beat yang DIDENGAR → "ON BEAT!" harus nyala; menekan sengaja telat/awal ~150 ms → "off (±ms)". Kalau masih harus menekan lebih awal, laporkan angka `off (±ms)` yang muncul saat menekan pas — itu ukuran residu berikutnya.
- **Hasil:** menunggu live-test user (tidak ada perubahan yang bisa diverifikasi synthetic secara bermakna — nilai outputLatency hanya ada di browser).
- **Known issues / limits:** di platform yang tidak pernah mengisi `outputLatency`, fallback `baseLatency` biasanya kecil (~10 ms) — kalau residu persepsi masih terasa, opsi berikutnya adalah offset manual kecil (tunable), bukan mengembalikan kalibrasi tap penuh.
- **Next:** live-test fix ini, lalu G2 (menunggu otorisasi).

---

## Fase G1-MIDI — fix #2: zero-point visual↔judgment + window ±150 ms

- **Tanggal:** 2026-07-12
- **Bug 1 (zero-point geser):** klik tepat di beat visual (kuning) terlapor +190 ms — pemain membidik piksel, tapi referensi judgment tidak sejajar dengan kapan indikator benar-benar TERGAMBAR (rAF quantization + render/compositor latency + selisih outputLatency visual-vs-judge).
- **Fix 1 (`src/game/ui.js` + 1 baris wiring `src/main.js` — beat clock TIDAK disentuh):** setiap frame yang melintasi batas beat (frame yang menyalakan pulse), `performance.now()` saat draw dibandingkan ke referensi judgment beat itu (`firstBeatPerfMs() + k·beatDur`); **rolling mean 8 beat** disimpan sebagai `visualOffsetMs`, di-reset tiap Start beat, dialirkan ke `judge()` lewat parameter offset yang memang sudah ada → klik-di-visual ≈ 0 ms. Nilai live ditampilkan di baris beat counter (`vis +XXms`) supaya user bisa melaporkannya.
- **Bug 2 (window sempit):** toleransi on-beat ±80 → **±150 ms**, dinamai ulang `ONBEAT_WINDOW_MS` — satu konstanta di `src/game/beatclock.js`, satu-satunya perubahan di file itu; scheduler/click/getPhase tak tersentuh. Chord detection tak tersentuh.
- **File diubah:** `src/game/ui.js`, `src/game/beatclock.js` (konstanta), `src/main.js` (1 baris). Test g1 di-update ke nama/nilai baru (perubahan tuning yang diminta eksplisit).
- **Cara verifikasi live:** Chrome → `http://localhost:8000/` (Ctrl+F5) → Connect MIDI → Start beat → tunggu ±2 bar (rolling mean terisi; baca `vis +XXms` di baris beat counter) → klik/tekan chord TEPAT saat lampu kuning menyala → reported offset ~0 ms (±30 ms toleransi device) & "ON BEAT!"; jelas telat/cepat (>150 ms) → "off". **Laporkan nilai `vis` yang terbaca** — itu visualOffset terukur device ini (angka pastinya hanya ada di browser, tidak bisa diukur synthetic).
- **Hasil:** g1-test + midi-chord-test lulus; parse OK; diserve. Nilai visualOffset menunggu pembacaan live user.
- **Known issues / limits:** visualOffset mengoreksi ke indikator VISUAL; saat drum loop asli masuk (fase nanti), pemain akan mengunci ke AUDIO — zero-point audio vs visual bisa beda, kalibrasi ulang zero-point saat itu; rolling mean butuh ~2 bar untuk stabil setelah Start beat.
- **Next:** live-test (laporkan `vis` + rasa on-beat), lalu G2 (menunggu otorisasi).

---

## Fase G1-MIDI — fix #3: judging langsung ke frame beat yang TERGAMBAR (ganti pendekatan)

- **Tanggal:** 2026-07-12
- **Root cause:** judgment reference dan visual reference memakai sumber berbeda — semua konversi outputLatency / estimasi visualOffset adalah tebakan yang meleset. Ganti pendekatan: **frame yang menggambar beat = ground truth.**
- **Yang diimplementasikan:**
  - `src/game/ui.js`: di rAF loop, tepat pada frame yang melintasi batas beat (frame yang menyalakan indikator), simpan `lastBeatVisualMs = performance.now()`. Judging baru `judgeVisual(t)`: `offset = midiNoteOnTimestamp − lastBeatVisualMs`, **dilipat ke beat visual terdekat** dengan `beatDurMs` (fungsi murni `visualBeatOffset`) supaya tekanan AWAL keluar negatif (−100), bukan "+500 telat dari beat sebelumnya" — sesuai verifikasi "awal → negatif". On-beat = `|offset| ≤ ONBEAT_WINDOW_MS`.
  - `ONBEAT_WINDOW_MS = 150` — konstanta bernama, sumber tunggal untuk judging, sekarang di `src/game/ui.js`.
  - **Semua estimasi dihapus dari jalur judging:** mesin visualOffset (rolling mean, display `vis`) dibuang; kompensasi outputLatency tidak lagi dipakai untuk judging.
  - `src/main.js`: `judge` → `gameUi.judgeVisual(t)` (1 baris).
  - **Beat clock TIDAK disentuh** (sesuai instruksi): `beatclock.js` utuh — scheduler/click/getPhase jalan seperti sebelumnya. Konsekuensi: `judge()`/`firstBeatPerfMs()`/`ONBEAT_WINDOW_MS` di beatclock.js kini TIDAK DIPAKAI game (dead path, kandidat prune di fase berikutnya — sengaja tidak dihapus karena file dilarang disentuh). Chord detection tak tersentuh.
- **File diubah:** `src/game/ui.js`, `src/main.js`.
- **Cara verifikasi live:** Chrome → `http://localhost:8000/` (Ctrl+F5) → Connect MIDI → Start beat → tekan TEPAT saat indikator menyala → offset terlapor ~0 ms (±30 ms) + "ON BEAT!"; jelas telat → positif; jelas awal → negatif; >150 ms → "off".
- **Hasil:** g1-test 22/22 (termasuk 5 test baru `visualBeatOffset`: 0/+120/−100 fold/±300 boundary/multi-beat fold); parse OK; diserve. Nilai offset live menunggu user.
- **Known issues / limits:** referensi = waktu frame rAF → ada jitter kuantisasi frame (±8 ms @60 Hz) di reference — jauh di bawah window 150 ms; kalau tab di-background (rAF throttled), judging ikut kasar — bukan skenario main; saat drum loop asli masuk, pemain mengunci ke AUDIO — zero-point perlu dicek ulang di fase itu (catatan lama tetap berlaku).
- **Next:** live-test, lalu G2 (menunggu otorisasi).

---

## Fase G1-MIDI — diagnostik: logging sementara untuk offset +100 ms (BUKAN fix)

- **Tanggal:** 2026-07-12
- **Tujuan:** data mentah untuk diagnosis on-beat offset yang konsisten +100 ms. Logika judging TIDAK diubah — logging saja, ditandai `DIAG` (temporary, dihapus setelah diagnosis).
- **Yang ditambahkan:**
  - `src/midi-detector.js` (per noteOn): (1) `e.timeStamp` mentah, (2) `performance.now()` saat handler dipanggil, (3) selisih (2)−(1) = delay antrian event MIDI. Sekali di event pertama: `[DIAG origin]` — `e.timeStamp` dan `performance.now()` dicetak bersamaan untuk cek kesamaan origin.
  - `src/game/ui.js` (per judging): (4) `lastBeatVisualMs` yang dipakai, (5) `audioCtx.currentTime` + konversinya ke basis performance.now (via `epochPerfMs`), (6) offset final + verdict; plus `midiTs` dan `perfNow` saat judge. Sekali saat Start beat: `[DIAG startup]` — `ONBEAT_WINDOW_MS` aktif, `beatDurMs`, `actx.outputLatency`/`baseLatency`, sampel `clock.outputLatencyMs` (dipakai visual saja), `epochPerfMs`, dan penegasan jalur judging hanya memakai `lastBeatVisualMs` + `beatDurMs`.
- **File diubah:** `src/midi-detector.js`, `src/game/ui.js` (logging saja).
- **Protokol pengambilan data (user):** Chrome → `http://localhost:8000/` (Ctrl+F5) → F12 Console → Connect MIDI → Start beat → tekan chord musuh (chord penuh yang dikenali) **10× tepat di beat visual kuning** → copy seluruh output console ([DIAG origin], [DIAG startup], 10× pasang [DIAG noteOn]+[DIAG judge]) dan paste balik.
- **Hasil:** menunggu data live user. Test lama tetap lulus; parse OK; diserve.
- **Next:** analisis data → fix terarah berdasarkan angka (kandidat: origin timeStamp Web MIDI, delay antrian event, atau posisi frame paint dalam periode beat).

---

## Fase G1-MIDI — fix #4: judging di grid beat AudioContext (hasil diagnosis DIAG)

- **Tanggal:** 2026-07-12
- **Diagnosis dari data DIAG live:** queueDelay MIDI ~1,1 ms dan origin `e.timeStamp` == `performance.now()` → MIDI bersih. `lastBeatVisualMs` tertinggal ~150 ms di belakang tekanan (latch ke beat yang sudah lewat), sementara konversi `audioCtx.currentTime` → perf-basis via `epochPerfMs` justru cocok dengan `midiTs` (~70 ms). offsetFinal 130–197 ms = sisa periode beat. **Akar: snapshot beat tunggal.**
- **Fix (`src/game/ui.js` + 1 baris `src/main.js`):** judging berhenti memakai `lastBeatVisualMs` (field + assignment + fungsi lamanya dihapus). Baru: `judgeBeat(t)` — timestamp MIDI dikonversi ke timeline AudioContext via `epochPerfMs` (pemetaan yang SAMA dengan scheduler), lalu jarak ke beat grid terdekat via modulo (`gridBeatOffset` murni: fold ke [−beatDur/2, +beatDur/2]); `onBeat = |offset| ≤ ONBEAT_WINDOW_MS` (±150, tetap satu konstanta di ui.js). Tanpa snapshot beat tunggal apa pun. Beat clock & chord detection tak disentuh.
- **Logging DIAG dipertahankan** (per instruksi — dicabut hanya setelah user konfirmasi sinkron); baris `[DIAG judge]` disesuaikan: kini menampilkan midiTs→audio-time, parameter grid (t0, beatDur, beat#), audioCtx.currentTime, offset final.
- **File diubah:** `src/game/ui.js`, `src/main.js`.
- **Cara verifikasi live:** Chrome → `http://localhost:8000/` (Ctrl+F5) → F12 Console → Connect MIDI → Start beat → tekan chord musuh 10× tepat di beat kuning → offset terlapor ~0 ms (±30); telat jelas → positif; awal jelas → negatif. **Paste ulang [DIAG judge]** — DIAG baru dicabut setelah konfirmasi sinkron.
- **Hasil:** g1-test 23/23 (6 test `gridBeatOffset` baru: on-grid=0, +120, −100 fold, sebelum beat-0 negatif, epoch≠0, multi-beat); parse OK; diserve. Konfirmasi live menunggu user.
- **Known issues / limits:** akurasi kini bergantung pada pemetaan `epochPerfMs` (disampel di start + di-smooth per tick scheduler) — data DIAG menunjukkan pemetaan ini yang paling cocok dengan midiTs, itulah dasarnya; indikator visual tetap rAF (bisa telat ~1 frame dari grid) — visual adalah presentasi, bukan lagi referensi judging.
- **Next:** konfirmasi live user (paste [DIAG judge]) → cabut DIAG → G2 (menunggu otorisasi).

---

## Fase G1-MIDI — fix #5: kalibrasi timing-offset dipasang balik (versi MIDI, play-along + median)

- **Tanggal:** 2026-07-12
- **Diagnosis final dari DIAG:** MIDI bersih (queueDelay ~0,6 ms, origin sama); grid judging benar; offsetFinal konsisten ~+179 ms (117–240, stabil) = **offset pipa sistemik** (audio output latency + display latency + persepsi). Pemain bereaksi ke beat yang DIDENGAR/DILIHAT, yang telat ~179 ms dari grid AudioContext. **Pelajaran yang dicatat: MIDI menghapus latency INPUT, bukan OUTPUT — kalibrasi timing-offset tetap wajib.** Penghapusannya saat migrasi MIDI adalah kesalahan.
- **Yang diimplementasikan:**
  - **Kalibrasi play-along** (`src/game/ui.js`): tombol *Calibrate timing* (butuh MIDI connected + beat jalan) → user MAIN note/chord apa saja tepat di beat **12×**; tiap hit dihitung raw offset ke grid terdekat (fungsi `gridBeatOffset` yang sama dengan judging); guard 200 ms antar sampel supaya satu strike = satu sampel (bukan per note dalam chord). Hasil = **MEDIAN** (fungsi murni `median` — robust ke outlier, bukan mean) → `calMedianMs`, persist `localStorage` (`pcg-timing-cal-v1`) per device.
  - **Slider fine-tune ±100 ms** (step 5) → `calFineMs`, additive di atas median, persist di key yang sama, label live `timing: cal +179 ms · fine +0 ms`.
  - **Judging:** `adjustedOffset = rawOffset − (median + fine)`; `onBeat = |adjusted| ≤ ONBEAT_WINDOW_MS` (**tetap 150** — game latihan chord, bukan Guitar Hero). `judgeBeat` sekarang mengembalikan `offsetMs` (adjusted) + `rawOffsetMs`.
  - **`src/midi-detector.js`:** API kecil tambahan `onNoteOn(cb)` → (note, timestamp) per noteOn — sumber sampel kalibrasi (note tunggal pun bisa); jalur chord window tak berubah. `src/main.js`: 1 baris wiring. Chord event diabaikan selama mode kalibrasi (musuh tidak kena saat kalibrasi).
  - **DIAG dipertahankan** — `[DIAG judge]` kini menampilkan `rawOffset`, `cal (median + fine)`, dan `adjustedOffset`.
- **File diubah:** `src/game/ui.js`, `src/midi-detector.js`, `src/main.js`, `index.html`, `style.css`.
- **Cara verifikasi live:** Ctrl+F5 → Connect MIDI → Start beat → **Calibrate timing** → main note/chord 12× di beat yang DIRASA → label menunjukkan median (ekspektasi ~+179) → main normal: mukul di beat yang dirasa = `adjustedOffset ~0 ms`, "ON BEAT!" konsisten; **paste ulang [DIAG judge]** (harus `rawOffset ~179`, `adjustedOffset ~0`). Slider fine-tune untuk geser halus. DIAG dicabut hanya setelah user konfirmasi enak.
- **Hasil:** g1-test 28/28 (baru: median odd/even/outlier/non-mutating + math adjusted 179−cal≈0→on-beat); midi-chord 15/15; parse OK; diserve. Konfirmasi live menunggu user.
- **Known issues / limits:** median belum circular — aman selama offset pipa (~179) jauh dari batas fold ±300 ms @100 BPM; kalibrasi per device/refresh-rate/audio-route (ganti speaker/monitor → kalibrasi ulang); nilai disimpan per browser (localStorage).
- **Next:** live-test kalibrasi (paste [DIAG judge] raw vs adjusted) → cabut DIAG setelah konfirmasi → G2 (menunggu otorisasi).

---

## Fase G2a — multi-enemy + radial + targeting (greybox)

- **Tanggal:** 2026-07-12
- **Konteks:** G1-MIDI DONE live-verified (mode1.md §16); kalibrasi terkonfirmasi (median ~179, adjusted ~0) → **logging DIAG dicabut** sesuai rencana. mode1.md §8b (radial+ring) = locked; §8c (mini-enemy, AOE) DITOLAK — tidak dibangun.
- **Yang diimplementasikan:**
  - **`src/game/combat.js` (rewrite, tanpa DOM):** kelas `Combat` multi-enemy. Musuh = DATA: `{ id, chord ("Am"), quality, hp, maxHp, archetype, angle, distanceToRing, spawnTime }`. **Timer geometry-agnostic:** `distanceToRing` dalam BEAT — engine tidak tahu sumbu/pixel; gerak konstan in-tempo via `advance(beatsFloat)` (delta beat kontinu dari audio clock). Mencapai ring (=0) → event `breach`: musuh hilang + log — **belum ada damage player (G3)**.
  - **Roster G2a:** Grunt (HP 1–2 acak, timer 8 beat) + Tank (HP 3, timer longgar 12 beat, chance 25%). Tanpa special.
  - **Targeting top-1 exact (mode1 §3):** chord event → musuh hidup dengan `chord === event.name` kena −1 HP; HP habis = mati; tidak cocok siapa pun = miss (log). **Aturan keras no-2-chord-sama di-enforce di spawn:** kandidat difilter dari chord yang sedang dipakai; pool habis → spawn di-skip (bukan duplikat).
  - **HP = beat yang disedot:** satu chord-strike = satu hit by construction (chord window MIDI hanya terbuka di cluster noteOn baru) — Tank butuh 3 strike terpisah.
  - **On-beat:** pakai `judgeBeat` + kalibrasi yang SUDAH ADA; on & off sama-sama mengurangi HP di G2a (identitas benar = kena); judgment dibawa di tiap event → visual beda (flash hijau vs abu; kill flash mencantumkan "(on beat)/(off)"). Konsekuensi scoring = G3.
  - **Spawner flat:** `MAX_CONCURRENT = 3` (konstanta bernama); satu spawn per beat tick saat kurang; director berfase = G3.
  - **`src/game/ui.js` (rewrite render):** arena radial 480px — player pusat, ring (r=85px) yang **pulse tiap beat** (ring = penanda ketukan, §8b), musuh = bentuk berwarna (major amber / minor biru; Tank lebih besar + border putih) + label chord **selalu upright** (tidak pernah dirotasi) + pip HP (●●●); mapping beats→pixel (16 px/beat) hanya di render; class `urgent` (border merah) saat <2 beat dari ring; proyektil estetika pusat→target. Kalibrasi timing (play-along + fine-tune) tetap utuh; musuh & spawner di-pause selama mode kalibrasi.
  - **DIAG dicabut** dari `midi-detector.js` dan `ui.js`.
- **File diubah:** `src/game/combat.js`, `src/game/ui.js` (rewrite); `src/midi-detector.js` (cabut DIAG); `src/main.js`, `index.html`, `style.css`. Test: `g2a-test.mjs` baru (18 kasus); bagian combat lama di g1-test diganti pointer (API multi-enemy = perubahan sah G2a).
- **Cara verifikasi live (gerbang = piano user):**
  1. Ctrl+F5 → Connect MIDI → Start beat → (kalibrasi timing kalau belum).
  2. 3 musuh muncul dari sudut acak berbeda, mendekat ring; label chord kebaca sekilas.
  3. Tidak pernah ada 2 musuh dengan chord sama bersamaan.
  4. Main chord musuh A → HANYA A yang kena (musuh lain utuh).
  5. Tank (lebih besar, ●●●) butuh 3 strike terpisah.
  6. Musuh sampai ring → hilang + `[breach]` di console + flash "breach" (belum ada damage).
  7. Hit on-beat vs off-beat: glow hijau vs abu; kill flash mencantumkan on/off.
- **Hasil (synthetic = perlu-tapi-tidak-cukup):** g2a-test 18/18 (spawner→3, no-dup, pool<concurrent → skip, top-1 hanya target kena, miss no-op, tank 3 strike, off-beat tetap damage + judgment dibawa, gerak in-tempo + breach, reset). g1-test (utils) + midi-chord 15/15 tetap lulus. Parse OK; diserve (HTTP 200).
- **Known issues / limits:** sudut spawn murni acak — dua musuh bisa berdekatan (v1 by design, sudut ber-makna ditunda per §8b); breach belum menghukum (G3); arena fixed 480px (responsif menyusul saat skinning); pool masih 10 maj/min — dim/aug/7th masuk pool = keputusan G2b+.
- **Next:** G2b — special enemies (Scrambler/Anchor/Splitter) di atas targeting yang sudah solid. (Butuh otorisasi user.)

---

## Fase G3a — pool diatonik + director berfase + player HP/loss + scoring minimal

- **Tanggal:** 2026-07-12
- **Konteks:** jawaban langsung dua keluhan live G2a ("full chord exhausting" + "ga kerasa musikal", mode1.md §8d). Scope G3a saja — TANPA subdivision ring, note-ladder, special enemies, modulasi, ultimate.
- **Yang diimplementasikan:**
  - **Pool diatonik (`src/game/combat.js`):** tabel `KEYS = { C: [...] }` + konstanta `GAME_KEY = "C"` (tunggal & tetap per sesi, tinggal ganti konstanta). Pool = I ii iii IV V vi → **C, Dm, Em, F, G, Am** (major/minor saja; vii° sengaja tidak masuk — tanpa dim/aug/7th di G3a, ui.js tidak butuh quality baru). Menggantikan `CHORD_POOL` flat 10-chord (dihapus). Aturan keras no-2-chord-sama tetap di filter spawn G2a (tidak diubah).
  - **Director berfase (§13):** `PHASES` = TABEL deskriptor (sumber intensitas bisa ditukar ke song-section map nanti): calm `{cap 2, spawnEveryBeats 4}` → build `{cap 3, spawnEveryBeats 2}` → peak `{cap 4 (hard cap), spawnEveryBeats 1}`, siklik, tiap fase `PHASE_BARS = 4` bar (`BEATS_PER_BAR = 4`). Spawn hanya dicoba tiap N beat → **calm dijamin punya beat istirahat** (3 dari 4 beat tanpa spawn). Spawn tetap quantized ke beat (hanya jalan di beatTick). `Combat` kini menghitung beat internal (`beatCounter`), emit event `phase` saat ganti fase; `phaseAt()`/`get phase` untuk UI/test. Opsi `maxConcurrent` lama diganti `phases`/`phaseBars` (injectable untuk test).
  - **Player HP + loss (§11):** `PLAYER_MAX_HP = 5`. Breach (event yang sudah ada dari G2a) sekarang menghukum: musuh mati + `playerHp −1` (dibawa di event). HP 0 → `gameOver = true` + event `gameover {score, kills, onBeatKills}`; `beatTick`/`advance`/`handleChord` jadi no-op (spawn & gerak freeze, musuh sisa membeku di board). `reset()` memulihkan HP/score/musuh/fase/counter (`nextId` sengaja TIDAK direset — hindari tabrakan key DOM).
  - **Scoring minimal (§12):** counter `kills` + `onBeatKills` (verdict dari `judgment.onBeat` yang SUDAH dibawa event kill — judging/judgeBeat tidak disentuh). `score = kills + ONBEAT_BONUS·onBeatKills` (`ONBEAT_BONUS = 1`, bobot = tuning nanti). Angka polos, tanpa combo/juice.
  - **UI (`src/game/ui.js` — DOM only):** baris HUD baru — 5 pip HP (`●●●●●`/`○`), skor (`score N (kills · on-beat)`), label fase berwarna (calm hijau / build amber / peak merah); overlay game-over di arena (skor final + tombol **Restart** → `combat.reset()` + clear DOM musuh + HUD refresh; beat terus jalan). Overlay & HUD juga di-reset saat Start/Stop beat. Arena/ring/render musuh G2a dipakai ulang tanpa diubah; TANPA ring kedua (G3b). Pesan breach: "(−1 HP)", console log G2a "no player damage until G3" dihapus.
  - **`index.html`/`style.css`:** elemen HUD (`#hud-row`, `#player-hp`, `#game-score`, `#director-phase`) + overlay (`#gameover-overlay`, `#restart-btn`) + style-nya. `src/main.js` TIDAK berubah (constructor `Combat` pakai default baru); DSP/midi/beatclock tidak disentuh.
- **File dibuat/diubah:** `src/game/combat.js`, `src/game/ui.js`, `index.html`, `style.css` (diubah); `g3-test.mjs` (baru). `src/main.js` tidak perlu diubah.
- **Catatan test:** suite lama (g2a-test, g1 utils, midi-chord) ternyata hidup di scratchpad sesi terdahulu yang sudah expired — **tidak bisa di-run ulang, bukan di-rewrite**. Mitigasi: `g3-test.mjs` DI-CHECK-IN ke root project supaya tidak hilang lagi, dan memuat regression assertion untuk invarian G2a yang disentuh G3a (no-2-chord-sama di bawah director, top-1 exact targeting, miss no-op). API combat berubah sah: `CHORD_POOL`/`MAX_CONCURRENT`/opsi `maxConcurrent` → `KEYS`/`GAME_KEY`/`PHASES`/`phaseBars`/`playerMaxHp`; call-site di main.js tidak berubah (default).
- **Hasil (synthetic = perlu-tapi-tidak-cukup; gerbang = live piano):** g3-test **29/29** — pool persis C Dm Em F G Am; semua spawn in-key sepanjang 2 siklus penuh; no-2-chord-sama holds; cap per fase tidak pernah terlampaui; calm tidak pernah spawn di luar grid 4-beat (beat istirahat terjamin); fase maju calm→build→peak→calm tepat di batas bar (beat 0/16/32/48); breach −1 HP + musuh hilang + HP dibawa di event; tepat 5 breach → gameover sekali, semua entry-point freeze, musuh membeku; reset memulihkan penuh + director jalan lagi dari calm; skor on-beat vs off-beat; regresi targeting/miss. Parse OK (import ui.js+combat.js); semua file diserve (HTTP 200).
- **Cara verifikasi live (PowerShell):**
  1. `cd C:\Users\ASUS\piano-chord-game` ; `python -m http.server 8000` (skip kalau jalan)
  2. Chrome → `http://localhost:8000/`, Ctrl+F5 → **Connect MIDI** → **Start beat**.
  3. Hanya chord in-key muncul (C Dm Em F G Am); tidak pernah ada chord di luar C major; tidak pernah 2 musuh chord sama.
  4. Label fase bersiklus calm→build→peak tiap 4 bar; **calm harus punya napas nyata** (beat tanpa spawn, maksimal 2 musuh); build/peak makin padat (3 lalu 4).
  5. Biarkan satu musuh sampai ring → pip HP berkurang 1 + flash "(−1 HP)"; ulangi 5× → overlay GAME OVER + skor final → **Restart** mereset HP/skor/musuh/fase (beat terus jalan).
  6. Bunuh musuh on-beat vs off-beat → skor & counter on-beat di HUD sesuai.
- **LAPOR BALIK (subjektif, human-only):** (a) apakah fase calm benar-benar meredakan rasa "exhausting"? (b) apakah satu key terasa lebih musikal daripada pool acak G2a? Dua jawaban ini yang memutuskan apakah G3b (subdivision ring + note-ladder) perlu dibangun.
- **Known issues / limits:** angka fase (4 bar, cap 2/3/4, densitas 4/2/1) = tuning awal — nilai final dari live feel; key tunggal "C" hard-konstanta (modulasi antar-stage = roadmap); saat game over musuh sisa membeku di board di belakang overlay (by design, restart membersihkan); bobot skor (bonus on-beat = 1) = tuning belakangan.
- **Next:** live-test G3a (jawab dua pertanyaan subjektif di atas) → keputusan G3b (subdivision + note-ladder) atau langsung G2b (special enemies — wajib per mode1 §16). Butuh otorisasi user.

---

## Fase G3b — note-target (nada tunggal) di samping chord-target, feedback mode B

- **Tanggal:** 2026-07-12
- **Revisi desain §8d yang diterapkan (disepakati user, menggantikan §8d literal):** disambiguasi note-vs-chord = **JUMLAH NADA** (1 → note, 3+ → chord), BUKAN slot waktu; subdivision ring DIBUANG (tanpa ring kedua); note = SUBSTITUTIF (musuh minta nada ATAU chord, tidak pernah keduanya); feedback note = **MODE B** (identitas saja, TANPA judging timing — chord tetap di-judge ±150 ms seperti G3a, judging tidak disentuh).
- **STEP 0 (jaring regresi) — temuan & rekonstruksi:** di root repo hanya ada `g3-test.mjs`; suite midi-chord/midi-detector/g1-utils HILANG bersama scratchpad sesi lama yang expired. Direkonstruksi `midi-test.mjs` (di-check-in ke root): midi-chord 12 kasus (C, Bm, Bdim, Caug, G7, Cmaj7, Am7, inversi C/E, <3→null, fold duplikat, cluster tak dikenal) + midi-detector via fake Web MIDI access (chord window → shape event benar, onNotesChange, onNoteOn, noteOff, sub-chord cluster tanpa emit). 23/23 LULUS di interface yang ADA **sebelum** jalur baru disentuh.
- **Yang diimplementasikan:**
  - **`src/midi-detector.js` (aditif saja):** saat window cluster (60 ms) tutup dengan TEPAT 1 nada aktif → emit note event `{ note: "D", pitchClass, midiNote, timestamp }` via `onNoteDetected(cb)` baru. **2 nada (dyad) → tidak emit apa pun** (bukan note, bukan chord). 3+ nada → jalur chord LAMA tak berubah; `onNoteOn` (kalibrasi) tak berubah.
  - **`src/game/combat.js`:** `NOTE_KEYS = { C: [C D E F G A B] }` (7 nada diatonik, konsisten `GAME_KEY`); musuh dapat field `kind: "chord"|"note"`. `spawnNote()` + aturan **no-2-note-sama** (dicek TERPISAH dari chord — note-C dan chord-Cmaj boleh co-exist). Spawner note = `offBeatTick()` di grid off-beat (slot groove/visual saja, tanpa beban logika); densitas per fase via kolom baru `noteEveryOffBeats` di tabel `PHASES` (calm 4 / build 2 / peak 1 — **inilah tuas rasio note:chord**, sekarang ~1:1 per fase; turunkan angka peak untuk lebih banyak note). `handleNote()` mode B: match pitch → mati, `judge` TIDAK PERNAH dipanggil; kill +1 skor tanpa bonus on-beat; event `notekill`/`notemiss`. `handleChord` kini filter `kind === "chord"` (tak pernah kena note-enemy). Breach note-enemy = −1 HP (uniform §11). **Guard anti-spam `NOTE_ANTISPAM = false` (DISIAPKAN, DEFAULT OFF):** kalau ON, nada sama tidak bisa menghitung 2 kill dalam satu jendela off-beat (jendela di-clear tiap offBeatTick). Nyalakan hanya kalau live terasa spammy.
  - **`src/game/ui.js` (render only):** label chord SELALU suffix eksplisit — `chordDisplayName()`: major → "Cmaj", minor → "Amin" (remap render-only; nama internal combat tetap "C"/"Am"); huruf telanjang = note. Berlaku di label musuh, flash kill/breach/miss. Note-enemy = lingkaran teal kecil 44px, label pitch telanjang, upright. Paint loop melintasi off-beat (k+0.5) → `combat.offBeatTick()`. `notifyNote()` dengan guard sama seperti chord (diabaikan saat kalibrasi/clock mati). judgeBeat/gridBeatOffset/ONBEAT_WINDOW_MS TIDAK diubah. Arena/ring/HUD G3a dipakai ulang; TANPA ring kedua.
  - **`src/main.js`:** wiring `onNoteDetected` → `gameUi.notifyNote` + debug log `[midi note]`. `index.html`: label section → G3b. `style.css`: style `.enemy.kind-note`.
  - **Tidak disentuh:** DSP, `src/midi-chord.js`, `src/game/beatclock.js`, judging chord.
- **File dibuat/diubah:** `midi-test.mjs` (baru, rekonstruksi step 0); `src/midi-detector.js`, `src/game/combat.js`, `src/game/ui.js`, `src/main.js`, `index.html`, `style.css`, `g3-test.mjs` (append section G3b).
- **Hasil (synthetic = perlu-tapi-tidak-cukup; gerbang = live piano):** midi-test **29/29** (23 rekonstruksi + 6 baru: 1 nada → note event shape benar & tanpa chord event; dyad → nol emit; 3+ → jalur chord lama; onNoteOn tak berubah). g3-test **49/49** — 29 G3a/G2a lama tetap lulus TANPA diubah + 20 baru (note-pool in-key; no-2-note-sama; spawner tak pernah melampaui cap aktif + hard cap 4 gabungan; note-C & chord-Cmaj co-exist dan targeting tak pernah lintas kind; note-hit tanpa judge + skor tanpa bonus; notemiss no-op; chord tetap di-judge; guard anti-spam OFF/ON/re-arm; breach note −1 HP). Satu assertion baru sempat terlalu ketat (cap dicek saat carry-over turun fase peak→calm — musuh sisa meluruh alami, cap = gerbang SPAWN) → assertion dibetulkan, bukan engine. Parse OK; semua file diserve (HTTP 200).
- **Cara verifikasi live (PowerShell):**
  1. `cd C:\Users\ASUS\piano-chord-game` ; `python -m http.server 8000` (skip kalau jalan)
  2. Chrome → `http://localhost:8000/`, Ctrl+F5 → **Connect MIDI** → **Start beat**.
  3. Musuh campur: chord (label **Cmaj/Dmin/Emin/Fmaj/Gmaj/Amin**, kotak amber/biru) + note (label **C D E F G A B** telanjang, lingkaran teal kecil). Semua diatonik C; tidak pernah 2 chord sama / 2 note sama; note-C dan chord-Cmaj boleh muncul bareng.
  4. Main 1 nada → note-enemy pitch itu mati KAPAN SAJA (tanpa indikator on/off — memang tidak di-judge). Main chord → chord-enemy mati + verdict on/off ±150 ms seperti G3a.
  5. Tabrakan silang TIDAK boleh terjadi: 1 nada tak pernah kena chord-enemy, chord tak pernah kena note-enemy. Dua nada sekaligus (dyad) = diabaikan total.
  6. Kalibrasi timing masih pakai nada tunggal seperti biasa (note event diabaikan selama mode kalibrasi).
- **LAPOR BALIK (subjektif, penentu):** (a) apakah menyelingi melodi (note) benar-benar meredakan tekor build/peak? (b) apakah note bebas-timing terasa "napas enak" atau malah "spam / rhythm nguap"? Kalau (b) spam → nyalakan `NOTE_ANTISPAM = true` di `src/game/combat.js` lalu test ulang — jangan ubah yang lain dulu.
- **Known issues / limits:** **dyad (2 nada) diabaikan total** — bukan note, bukan chord, nol feedback (by design; kalau live terasa membingungkan, kandidat: hint visual "2 nada?"); **guard anti-spam DEFAULT OFF** (mode B murni dulu — tuas `NOTE_ANTISPAM`, jendela = satu slot off-beat); catatan: dengan no-2-note-sama + spawn hanya di tick, kill ganda pitch sama dalam SATU jendela hampir mustahil organik — guard ini pagar untuk pola spawn masa depan; musuh carry-over saat fase turun (peak→calm) tidak di-cull, meluruh alami (cap = gerbang spawn); rasio note:chord & densitas = tuning awal (tabel PHASES); notemiss flash bisa berisik kalau pemain sering menyentuh nada nyasar — tuning UI belakangan.
- **Next:** live-test G3b (dua pertanyaan subjektif di atas) → kalau lolos: G2b (special enemies — wajib per mode1 §16), lalu G4 (ultimate). Butuh otorisasi user.

---

## Fase G3b-tuning — rebalance ke melodi: chord = punctuation (PURE TUNING, tabel PHASES saja)

- **Tanggal:** 2026-07-12
- **Konteks:** live-test G3b — note bukan spam (NOTE_ANTISPAM tetap OFF), tapi chord masih terasa pounding. Target feel: chord = punctuation (~1–2 per bar di ketukan kuat, TIDAK PERNAH tiap beat), melodi = isi; ramp director diekspresikan lewat densitas note + concurrent cap, bukan chord. Kategori "Tuning" murni per mode1.md §15 — nol perubahan logika/mekanik/judging/event.
- **Yang diubah (HANYA nilai di tabel `PHASES`, `src/game/combat.js`):**
  - `spawnEveryBeats` (cadence chord, sudah konstanta per-fase di tabel): calm 4→**4** (1 chord/bar), build 2→**2** (2/bar), peak **1→2** (2/bar — sebelumnya chord TIAP BEAT, inilah sumber pounding).
  - `noteEveryOffBeats` (densitas melodi): calm 4→**2**, build 2→**1**, peak 1→**1** (tiap off-beat).
  - Efek bersih: rasio bergeser ke melodi di semua fase (calm 1 chord : 2 note per bar; build/peak 2 chord : 4 note per bar); calm tetap paling lengang (beat istirahat tetap terjamin oleh calm=4); intensitas peak vs build sekarang datang dari cap 4 vs 3 + kepadatan melodi, bukan chord.
  - Komentar tabel di-update mendokumentasikan aturan tuning "chord = punctuation, jaga spawnEveryBeats ≥ 2 di semua fase".
- **File diubah:** `src/game/combat.js` (nilai tabel PHASES + komentar); `g3-test.mjs` (SATU assertion data-level baru: `PHASES.every(p => p.spawnEveryBeats >= 2)` — mengunci "tidak pernah chord-tiap-beat"; tidak ada assertion lama yang mengunci cadence lama, jadi tidak ada nilai test yang diubah).
- **Hasil:** g3-test **50/50** (49 lama tetap lulus tanpa diubah + 1 guard baru); midi-test **29/29**. Murni perubahan nilai — tidak ada logika yang disentuh.
- **Cara verifikasi live (PowerShell):**
  1. `cd C:\Users\ASUS\piano-chord-game` ; `python -m http.server 8000` (skip kalau jalan)
  2. Chrome → `http://localhost:8000/`, Ctrl+F5 → Connect MIDI → Start beat.
  3. Chord sekarang menusuk ~1–2×/bar (tidak pernah tiap beat); melodi (lingkaran teal) mengisi sela lebih ramai; calm tetap jelas lebih lengang dari build/peak.
- **LAPOR BALIK (penentu arah berikutnya):** (a) sekarang KERASA groove / lebih asik, atau masih flat? (b) kalau masih flat: waktu main, kamu bisa nge-lock ke click-nya, atau click cuma metronome kosong yang nggak ngasih apa-apa buat di-groove-in? — jawaban (b) menentukan apakah lever berikutnya = ganti click jadi pola drum beneran (roadmap mode1 §17), BUKAN otak-atik ratio lagi.
- **Known issues / limits:** angka baru = hipotesis tuning pertama untuk feel "punctuation" — kalau masih kurang, tuas yang sama (tabel PHASES) yang digeser, bukan mekanik; build vs peak kini identik di cadence chord (2/bar) — pembeda fase = cap + melodi, by design.
- **Next:** live-test tuning ini + jawab (a)/(b) → keputusan: drum loop (roadmap §17) vs lanjut G2b (special enemies). Butuh otorisasi user.

---

## Fase G3c — PIVOT: chord = arm/unlocker (bukan musuh); note = satu-satunya musuh; gate lunak per-bar

- **Tanggal:** 2026-07-12
- **Revisi desain (otoritatif, menggantikan §3/§5/§8d/§10 lama):** chord BERHENTI jadi musuh. Tiap bar (4 beat) game menampilkan 1 chord diatonik (`barChord`); memainkannya = **ARM** bar itu (pukul-lalu-lepas — `armed` adalah state game, independen dari nada yang masih ditahan). Note-enemy = satu-satunya musuh (currency §5). Disambiguasi detektor TIDAK berubah (1 nada→note-event, 3+→chord-event, dyad diabaikan) — hanya MAKNA chord-event yang berubah (kill → arm). Ditunda by design: note-hold, note-dobel, drum loop, arm-timing/downbeat-reward, gating per-not.
- **Yang diimplementasikan:**
  - **`src/game/combat.js`:** state `barChord {name, quality}` + `armed` — di tiap batas bar (`beatCounter % BEATS_PER_BAR === 0`, dari beat grid yang sudah masuk beatTick) pilih chord acak dari pool `KEYS` (I–vi, sama seperti G3a) + `armed=false` + event `barchord`. `handleChord` = ARM murni: name cocok → `armed=true` + event `armed`; salah/duplikat → NO-OP lunak (tanpa hukuman, tanpa un-arm), tanpa judging (param `judge` DIHAPUS dari constructor — key `judge` di opts diabaikan diam-diam; arm-timing = roadmap). `handleNote` di-gate: UNARMED → no-op + event `locked` (musuh bertahan, timer tetap jalan → satu-satunya hukuman adalah breach yang memang sudah berjalan); ARMED → mode B seperti G3b (identitas saja, NOTE_ANTISPAM tetap OFF). **Chord-enemy dibuang total:** `spawn()` chord, `TANK_*`/`GRUNT_TIMER_BEATS`, kolom `spawnEveryBeats` di PHASES, `ONBEAT_BONUS`/`onBeatKills` dihapus; `score = kills` (note-kill saja; arm tidak menskor). Spawner note (director `noteEveryOffBeats` + cap per fase) DIPERTAHANKAN — ramp difficulty kini murni densitas note + cap. no-2-note-sama tetap; no-2-chord-sama obsolete (terhapus bersama spawner chord). Breach/HP/game-over/reset tak berubah (reset kini juga memulihkan barChord/armed).
  - **`src/game/ui.js`:** indikator `#bar-chord` menonjol (font 2rem) di atas HUD — nama chord (format eksplisit `chordDisplayName`: Cmaj/Amin), redup saat UNARMED, hijau menyala saat ARMED; di-render dari `renderHud()` (ikut ter-reset saat restart/stop). Event `armed` → flash "ARMED — Cmaj" (reuse `judgeFlashEl`). Event `locked` → feedback minimal: dim-pulse note-enemy yang pitch-nya cocok + hint "locked — play Cmaj first". Render chord-enemy dihapus (`createEnemyEl` kini note-only); case `windup`/`hit`/`kill`/`miss` dibuang. HUD HP/skor/fase + overlay game-over/restart dipakai ulang apa adanya. `judgeBeat`/`gridBeatOffset`/`ONBEAT_WINDOW_MS` TIDAK diubah (tak dipakai game sejak G3c; mesin kalibrasi timing tetap utuh untuk roadmap arm-timing).
  - **`src/main.js`:** param `judge` dilepas dari konstruktor Combat (1 blok); wiring lain tetap. **`index.html`/`style.css`:** elemen `#bar-chord-row` + style unarmed/armed + `.locked-flash`; CSS chord-enemy (quality-major/minor, tank) dihapus.
  - **Tidak disentuh:** `src/midi-detector.js`, `src/midi-chord.js`, `src/game/beatclock.js`, DSP, `midi-test.mjs`.
- **File diubah:** `src/game/combat.js`, `src/game/ui.js`, `src/main.js`, `index.html`, `style.css`, `g3-test.mjs`; `progress.md` (append).
- **Catatan test (pengecualian sah dari "jangan tulis ulang test lulus"):** assertion chord-enemy (spawn chord, top-1 chord targeting, no-2-chord-sama, HP-as-beat, scoring on-beat) DIGANTI assertion arm/gate karena perilakunya memang dibuang pivot ini. Invarian yang selamat dibawa utuh (note-pool diatonik, no-2-note-sama, breach −1 HP, game-over freeze, restart reset, cap director, guard anti-spam) — hanya call-site spawn yang menyesuaikan (offBeatTick, karena beatTick tak lagi spawn) + section anti-spam kini arm dulu (gate).
- **Hasil (synthetic = perlu-tapi-tidak-cukup; gerbang = live piano):** g3-test **45/45** — pivot lock (PHASES tanpa kolom cadence chord); barChord per bar dari pool diatonik + event; bar mulai UNARMED; chord salah = lunak; chord benar = armed + persist sisa bar + reset di batas bar; arm tanpa judge; gate note (unarmed no-op + locked event, armed kill jalan, notemiss); semua spawn = note-enemy; in-key; no-2-note-sama; cap + hard cap 4; siklus fase; breach −1 HP; game over freeze semua entry-point (termasuk handleChord/handleNote); reset memulihkan barChord/armed; anti-spam OFF/ON/re-arm. midi-test **29/29** tak disentuh. Parse OK (ui/combat/main).
- **Cara verifikasi live (PowerShell):**
  1. `cd C:\Users\ASUS\piano-chord-game` ; `python -m http.server 8000`
  2. Chrome → `http://localhost:8000/`, Ctrl+F5 → **Connect MIDI** → **Start beat**.
  3. Indikator "bar chord" menampilkan 1 chord (mis. Cmaj), ganti tiap bar (4 beat). Main chord itu → indikator NYALA hijau + flash "ARMED".
  4. Main not SEBELUM arm → not TIDAK mati (musuh dim-pulse + hint "locked — play X first"). Setelah arm → semua not bar itu bisa dibunuh (mode B, kapan saja). Bar ganti → indikator ganti + redup → harus arm ulang.
  5. Chord salah → tetap terkunci TAPI tanpa hukuman instan; HP hanya turun kalau note-enemy breach (timer habis).
- **LAPOR BALIK (penentu vonis pivot):** apakah chord sekarang KERASA PENTING/load-bearing (memainkannya = keputusan berarti, bukan "note tebal") — atau arm-nya terasa birokrasi lock-and-key yang stop-start bikin sebel? (Groove BELUM dinilai di sini — itu lapis drum berikutnya.)
- **Known issues / limits:** barChord acak murni per bar — bisa sama dengan bar sebelumnya (belum ada aturan no-repeat; tuas gampang kalau live terasa monoton); mesin kalibrasi timing + `judgeBeat` kini dead-path di game (sengaja dipertahankan untuk roadmap arm-timing — jangan dihapus); arm yang terlambat di ujung bar hangus saat batas bar (by design gate lunak); `NOTE_ANTISPAM` tetap OFF; notemiss/locked flash bisa berisik kalau banyak nada nyasar — tuning UI belakangan.
- **Next:** live-test pivot ini (pertanyaan vonis di atas) → kalau chord kerasa load-bearing: lapis drum loop (roadmap §17) atau G2b (special enemies, wajib per mode1 §16). Butuh otorisasi user.

---

## Fase G3c.1 — FIX komping (tahan-chord) + TUNING kecepatan chord (2 bar/chord)

- **Tanggal:** 2026-07-12
- **Bug (live):** tahan arm-chord + pencet not → not tak kebaca (cluster jadi 4 nada → bukan note-event, bukan chord-event dikenal). Komping dua-tangan mati.
- **(A) Fix — ignore-set generik (`src/midi-detector.js`, ADITIF, game-agnostik):**
  - API baru `setIgnoredNotes(Set<midiNote>)` (replace seluruh set) + `clearIgnoredNotes()`. Detektor hanya tahu "abaikan nada ini" — tidak tahu soal arm.
  - `#resolveWindow` kini menghitung **cluster efektif = aktif − ignored**; aturan lama (1→note, 2→diabaikan, 3+→chord) jalan di atas cluster efektif, tak berubah.
  - noteOff nada ber-ignore → otomatis lepas dari ignore-set. `stop()` ikut clear.
  - `clearIgnoredNotes()` dengan nada masih ditahan → buka window re-evaluasi (60 ms) atas cluster penuh → chord yang ditahan lintas batas **re-emit** (hook auto re-arm).
  - **Wiring (combat tetap midi-agnostik; main.js TIDAK diubah):** event `armed` dari combat kini membawa `notes:[midi]` → `ui.js` case `armed` memanggil `midi.setIgnoredNotes(new Set(e.notes))`; case `barchord` (tiap bar) memanggil `midi.clearIgnoredNotes()`. `handleChord` dibuat **idempoten**: chord cocok saat SUDAH armed → re-emit `armed` dengan notes segar (refresh ignore-set kalau pemain re-strike dan menahan ulang chord mid-bar — tanpa ini komping patah lagi di kasus strike-lepas-pegang-lagi).
  - Konsekuensi batas bar (by design): ignore clear + armed reset → chord benar yang MASIH ditahan ke-redetect → **auto re-arm** (ignore-set terisi ulang); dilepas → re-strike.
- **(B) Tuning — `CHORD_CHANGE_BARS = 2` (`src/game/combat.js`):** identitas barChord berganti tiap 2 bar; `armed` TETAP reset tiap bar (arm per-bar dipertahankan — dengan fix (A), tahan-chord = auto re-arm, bukan busywork). Event `barchord` tetap fire TIAP bar (pembawa sinyal clear-ignore + render) dengan flag `changed`. Indikator UI otomatis benar (render dari state; chord sama tampil 2 bar, armed/unarmed per bar).
- **File diubah:** `src/midi-detector.js` (aditif), `src/game/combat.js`, `src/game/ui.js`, `midi-test.mjs` (append), `g3-test.mjs` (section arm di-update — perilaku ganti-bar memang diubah tuning (B), sisanya utuh).
- **Hasil (synthetic = perlu-tapi-tidak-cukup; gerbang = live piano):** midi-test **35/35** — 29 lama LULUS TAK DIUBAH + 6 baru (chord ditahan+ignored + 1 nada baru → note-event; tanpa chord event palsu; dyad efektif → nol; noteOff lepas dari set; clear → re-emit chord). g3-test **50/50** — invarian selamat utuh (diatonik, no-2-note-sama, gate armed/unarmed, breach −1 HP, game-over freeze, restart, cap, anti-spam) + baru: armed event bawa notes; re-arm idempoten dengan notes segar; identitas bertahan bar 1 (`changed=false`) & re-drawn di bar 2 (`changed=true`); pola `changed` konsisten `i % CHORD_CHANGE_BARS === 0` sepanjang 24 bar; auto re-arm sisi combat lintas batas. Parse OK.
- **Cara verifikasi live (PowerShell):**
  1. `cd C:\Users\ASUS\piano-chord-game` ; `python -m http.server 8000`
  2. Chrome → `http://localhost:8000/`, Ctrl+F5 → **Connect MIDI** → **Start beat**.
  3. **Vonis fix (A):** TAHAN chord ke-arm (jangan dilepas) → pencet not satu-satu → not KEBACA & musuh mati tanpa lepas chord.
  4. Identitas chord ganti tiap 2 bar. Tahan chord benar lintas bar → indikator sempat redup sesaat di batas bar lalu NYALA lagi sendiri (~60 ms, auto re-arm). Lepas → redup → re-strike untuk arm.
  5. Kasus pinggir: lepas chord, re-strike + tahan lagi mid-bar, lalu main not → tetap kebaca (re-arm idempoten me-refresh ignore).
- **LAPOR BALIK:** (a) komping (tahan chord + main melodi) sekarang mulus? (b) 2 bar/chord terasa pas, atau chord jadi kurang penting karena jarang berubah? (c) vonis pivot masih berdiri — chord kerasa load-bearing?
- **Known issues / limits:** auto re-arm punya jeda satu chord-window (~60 ms) setelah batas bar — indikator berkedip redup sekejap, kill di celah itu terkunci (praktis tak terasa di 100 BPM; kalau live kerasa, opsi = evaluasi sinkron saat clear); re-strike chord yang sama men-trigger flash "ARMED" lagi (informatif, bisa berisik — tuning UI); ignore-set di-replace penuh per armed event (bukan akumulasi) — dua chord ditahan bersamaan bukan skenario yang didukung; `CHORD_CHANGE_BARS` = konstanta tuning (naikkan kalau masih buru-buru).
- **Next:** live-test (a)/(b)/(c) → keputusan lapisan berikut (drum loop §17 vs G2b special enemies). Butuh otorisasi user.

---

## Fase G3c.2 — melodi = non-chord-tone dari arm-chord aktif (fix "stuck" deterministik)

- **Tanggal:** 2026-07-12
- **Fakta hardware (dari probe MIDI, live-diverifikasi user):** piano TIDAK me-retrigger nada yang ditahan — nada ditahan = nol NOTE_ON baru sampai dilepas. Konsekuensi: chord-tone yang sedang ditahan tak mungkin datang sebagai note-event → note-enemy ber-pitch chord-tone dari arm-chord yang ditahan = "stuck" (tak terbunuh tanpa lepas chord). Fix struktural: chord-tone tidak pernah jadi musuh selama chord itu aktif.
- **Yang diimplementasikan (`src/game/combat.js` saja):**
  - `chordTones(root, quality)` — pitch-class letters chord dari **tabel interval classifier yang sudah ada** (`QUALITIES` + `PITCH_NAMES` diimpor read-only dari `midi-chord.js`, tanpa duplikasi tabel, file tidak disentuh). Cmaj={C,E,G}, Dmin={D,F,A}, dst.
  - `barChord` kini menyimpan `tones` (dihitung saat identitas di-redraw tiap `CHORD_CHANGE_BARS` bar).
  - `spawnNote()`: **pool efektif = notePool − used − tones(barChord aktif)** — untuk key C menyisakan ~4 nada per chord. Pool efektif otomatis ter-recompute saat identitas ganti. Musuh sisa chord sebelumnya DIBIARKAN hidup (aturan hanya mengatur spawn baru). no-2-note-sama tetap, dihitung atas pool efektif. Cap nyata = min(cap fase, |pool efektif|) — emergen dari filter (kandidat habis → skip, tidak pernah duplikat demi cap).
  - Ignore-set / detektor / UI / judging TIDAK disentuh (ignore-set tetap benar untuk komping; kini strukturnya tak pernah bertabrakan dengan pool melodi).
- **File diubah:** `src/game/combat.js`, `g3-test.mjs` (section baru + pin pool di section gate/anti-spam yang notePool-nya kini bisa kena eksklusi — konsekuensi sah aturan spawn baru, assertion-nya sendiri tidak berubah), `progress.md` (append).
- **Hasil (synthetic = perlu-tapi-tidak-cukup; gerbang = live piano):** g3-test **58/58** — baru: chordTones benar (Dmin=DFA, Cmaj=CEG, Amin=ACE); Cmaj aktif → C/E/G tak pernah spawn (pool melodi = D F A B); sim campuran menegaskan "tak ada spawn ber-chord-tone dari barChord aktif" sepanjang 2 siklus fase; ganti identitas → pool efektif ikut ganti + musuh lama tetap hidup (id sama masih ada); notePool yang sepenuhnya chord-tone → nol spawn baru; |pool efektif|=1 dengan cap 2 → maksimal 1 musuh tanpa duplikat. Semua invarian lama tetap (arm/gate/breach/game-over/restart/anti-spam/fase). midi-test **35/35** tak disentuh.
- **Cara verifikasi live (PowerShell):**
  1. `cd C:\Users\ASUS\piano-chord-game` ; `python -m http.server 8000` (kalau belum jalan)
  2. Chrome → `http://localhost:8000/`, Ctrl+F5 → **Connect MIDI** → **Start beat**.
  3. Tahan arm-chord (mis. Dmin) → main melodi → musuh not yang muncul SELALU bisa dibunuh tanpa lepas chord; D/F/A tidak pernah jadi musuh selama Dmin aktif.
- **LAPOR BALIK:** (a) "stuck" hilang total? (b) melodi 4-nada per chord terasa cukup, atau terlalu sempit? (c) chord ganti tiap 2 bar → set 4-nada baru: kerasa "warna beda tiap chord" (bagus) atau ganggu?
- **Known issues / limits:** eksklusi berbasis IDENTITAS barChord (bukan armed) — sebelum arm pun chord-tone tak spawn (konsisten & sederhana); saat identitas ganti, musuh sisa bisa berupa chord-tone dari chord BARU (by design tidak di-despawn — bisa jadi kasus "stuck" sisa satu-dua musuh sampai timer habis/chord ganti lagi; kalau live mengganggu, opsi = auto-kill/konversi saat redraw, keputusan nanti); pool melodi per chord = 4 nada (key C) — kalau terasa sempit, tuasnya perluasan NOTE_KEYS (mis. oktaf berbeda) = fase lain.
- **Next:** live-test (a)/(b)/(c) → lapisan berikut (drum loop §17 vs G2b special enemies vs perluasan pool melodi). Butuh otorisasi user.

---

## Fase G3c.3 — FIX 2 akar bug live + re-arm ritmis per-bar (Jalan 1)

- **Tanggal:** 2026-07-12
- **Konteks:** live-test G3c.2 memunculkan 4 gejala (armed hilang tengah bar; not tak mempan padahal chord dipegang; chord benar tak ter-arm; armed ijo tapi not tak mati). Diagnosa kode menemukan 2 akar: (A) window resolve membaca snapshot `#active` saat window tutup → staccato (<60 ms) hilang; (B) `beatCounter` combat bisa drift dari `beatIndex` clock (restart me-reset counter saat clock jalan terus; mode kalibrasi memajukan index ui tanpa men-tick combat) → batas bar combat tak sejajar bar yang didengar/dilihat. Plus: auto re-arm via re-evaluasi nada ditahan rapuh (cluster-4 null saat melodi ikut tertahan di batas bar).
- **FIX A — union resolve (`src/midi-detector.js`):** window kini `{ t0, union, ignoredAtOpen, timer }` — `union` = nada aktif saat window buka ∪ semua noteOn selama window; resolve = union − **snapshot ignore saat window buka** (noteOff nada ter-ignore di tengah window tidak bisa "membocorkan" nada chord ke cluster). Aturan 1/2/3+ tak berubah, hanya jalan di atas union. Staccato chord/not (<60 ms) sekarang terbaca.
- **FIX B — bar sinkron clock (`src/game/combat.js` + `src/game/ui.js`):** `beatTick(clockBeatIndex)` / `offBeatTick(clockOffBeatIndex)` — ui mengoper index clock (SATU sumber bar). `beatEpoch` di-align ke bar clock pada tick pertama setelah `reset()` (`floor(idx/4)*4`) → restart mid-run re-anchor ke bar clock berjalan, fase mulai lagi dari calm, batas bar TEPAT di garis bar yang terlihat/terdengar. Batas bar dideteksi via PERUBAHAN barIndex (bukan `% 4 === 0` saja) → lompatan tick (mode kalibrasi) tidak meninggalkan bar basi.
- **ATURAN ARM BARU (re-arm ritmis, Jalan 1):**
  - Identitas barChord tetap persist 2 bar (`CHORD_CHANGE_BARS = 2`); **saat redraw TIDAK BOLEH sama dengan blok sebelumnya** (filter no-repeat di draw; pool 1-chord → identitas dipertahankan, guard aman).
  - `armed` reset TIAP bar dan **wajib di-re-earn dengan pukulan segar** — chord dipukul 2× per blok 2-bar.
  - **AUTO RE-ARM DIBUANG:** `clearIgnoredNotes()` kini murni melupakan (window re-evaluasi G3c.1 dihapus — nada ditahan tidak pernah re-emit). UI juga TIDAK lagi meng-clear ignore-set di batas bar — nada ter-ignore luruh alami via noteOff masing-masing, jadi melodi tetap terbaca selama chord masih dipegang; re-strike (setelah lepas) mengisi ulang ignore-set via event `armed`.
- **File diubah:** `src/midi-detector.js`, `src/game/combat.js`, `src/game/ui.js`, `g3-test.mjs` (call-site tick → index integer + section arm di-update + section fix-B baru; perubahan sah aturan arm baru), `midi-test.mjs` (assertion re-eval diganti "clear emits nothing" + section union baru).
- **Hasil (synthetic = perlu-tapi-tidak-cukup; gerbang = live piano):** g3-test **67/67** — baru: no auto re-arm (nada ditahan lintas batas → armed tetap false s/d strike segar); no-repeat antar blok; bar align clock (re-entry beat 37 → boundary tepat 40; jump 40→52 = tepat 1 boundary; reset re-anchor beat 53 → boundary 56; fase dari calm). midi-test **38/38** — union: staccato chord (nada lepas dalam window) → chord event; staccato not → note event; lepas nada ter-ignore mid-window tak mencemari cluster (snapshot); clear tanpa emisi. Semua invarian lama tetap. Parse OK.
- **Cara verifikasi live (PowerShell):**
  1. `cd C:\Users\ASUS\piano-chord-game` ; `python -m http.server 8000`
  2. Chrome → `http://localhost:8000/`, Ctrl+F5 → **Connect MIDI** → **Start beat**.
  3. Pukul chord tiap bar (2× per blok 2-bar). NAHAN lintas bar TIDAK re-arm — harus lepas + pukul ulang. Blok berikutnya chord PASTI beda.
  4. armed tidak jatuh sendiri di tengah bar (boundary tepat di aksen bar). Staccato chord/not kebaca. Not mempan selama armed (termasuk sambil menahan chord — komping tetap jalan).
- **LAPOR BALIK:** (a) 4 gejala hilang? (b) re-arm tiap bar kerasa ritmis/enak atau busywork?
- **Known issues / limits:** menahan chord lintas bar lalu main melodi TANPA re-strike: melodi terbaca tapi `locked` (by design — harus lepas+pukul); ignore-set tidak di-clear di batas bar (luruh via noteOff) — dua chord ditahan bertumpuk tetap bukan skenario yang didukung; pool 1-chord (test/dev) tidak pernah ganti identitas (guard no-repeat); `changed` kini false bila redraw di-skip karena kandidat kosong.
- **Next:** live-test (a)/(b) → kalau bersih: lapis drum loop (§17) / G2b. Butuh otorisasi user.

---

## Fase G3c.3 (revisi) — arm PERSIST per blok (Jalan 1, hold) — menggantikan re-arm ritmis

- **Tanggal:** 2026-07-12
- **Konteks:** revisi aturan arm atas entry G3c.3 sebelumnya (re-arm ritmis per-bar DIBATALKAN sebelum sempat live-test). Fix akar A (union resolve) dan B (bar sinkron clock) dari entry sebelumnya TETAP berlaku, tidak diubah.
- **Aturan arm final:**
  - `armed` = true saat chord-event cocok `barChord`; **PERSIST sampai identitas barChord GANTI** (tiap `CHORD_CHANGE_BARS` = 2 bar). TIDAK ada reset per-bar.
  - Satu pukulan meng-arm satu blok penuh. Nada ditahan/dilepas TIDAK memengaruhi `armed` (bebas nahan chord untuk tebal atau lepas). Tanpa auto re-arm, tanpa rescan nada-ditahan (sudah dibuang di entry sebelumnya).
  - Saat identitas ganti: `armed = false`, chord baru ≠ blok sebelumnya (no-repeat), tunggu chord-event segar. Degenerasi pool-1-chord: identitas tak bisa ganti → armed ikut persist (guard).
- **Yang diubah (delta dari entry sebelumnya):** `combat.js` `#newBar()` — `armed = false` pindah ke dalam cabang redraw identitas (bukan tiap bar); komentar `CHORD_CHANGE_BARS`/`#newBar` disesuaikan. `ui.js` — komentar case `barchord` (render murni; armed dikelola combat). `g3-test.mjs` — assertion reset-per-bar & re-strike-per-bar diganti assertion persist (armed bertahan melewati batas bar mid-block; note event tak mengubah armed; ganti blok → armed jatuh + chord beda + strike baru meng-arm lagi).
- **File diubah:** `src/game/combat.js`, `src/game/ui.js`, `g3-test.mjs`, `progress.md` (append).
- **Hasil:** g3-test **69/69**; midi-test **38/38** (tak berubah dari entry sebelumnya — union resolve tetap). Parse OK. Invarian selamat semua (gate armed→kill, non-chord-tone pool, breach −1 HP, game-over freeze, restart re-anchor, no-2-note-sama, anti-spam, fase, bar-align clock).
- **Cara verifikasi live (PowerShell):**
  1. `cd C:\Users\ASUS\piano-chord-game` ; `python -m http.server 8000`
  2. Chrome → `http://localhost:8000/`, Ctrl+F5 → **Connect MIDI** → **Start beat**.
  3. Pukul chord SEKALI → armed nyala dan TETAP nyala 2 bar penuh; nahan atau lepas bebas — armed tidak jatuh.
  4. Chord ganti tiap 2 bar (pasti beda dari blok sebelumnya) → indikator redup → arm lagi dengan pukulan segar.
  5. armed tidak pernah jatuh sendiri di tengah blok; staccato chord/not kebaca (union); not mempan selama armed (komping sambil nahan tetap jalan).
- **LAPOR BALIK:** (a) 4 gejala live G3c.2 hilang semua? (b) hold (satu pukulan per 2 bar) kerasa mulus — atau malah kehilangan rasa ritmis?
- **Known issues / limits:** pemain yang me-lepas chord segera setelah arm tetap armed 2 bar (by design — arm = state game); frekuensi pukul chord kini ½× dari varian ritmis — kalau live terasa chord jadi kurang "hadir", tuasnya `CHORD_CHANGE_BARS` (1 = pukul tiap bar) tanpa ubah mekanik; sisanya sama dengan entry G3c.3 sebelumnya.
- **Next:** live-test (a)/(b) → kalau bersih: lapis drum loop (§17) / G2b. Butuh otorisasi user.

---

## Fase G3d — akurasi not (HUD counter; nol ubah mekanik)

- **Tanggal:** 2026-07-12
- **Yang diimplementasikan:**
  - **`src/game/combat.js`:** counter `noteAttempts` (+1 tiap note-event saat ARMED — note saat unarmed/locked TIDAK dihitung) dan `noteHits` (+1 tiap note-event yang membunuh musuh hidup); getter `noteAccuracy = hits/attempts` (0 saat attempts 0). Reset di `reset()` (ikut restart/stop-start). Gate/spawn/detector/judging TIDAK disentuh — hanya dua increment + getter.
  - **`src/game/ui.js` + `index.html` + `style.css`:** span `#note-acc` di HUD dekat skor — `acc hits/attempts (NN%)`, persen dibulatkan; `renderHud` merender dari state; case `notemiss` kini juga memanggil `renderHud` (attempts berubah di miss).
- **File diubah:** `src/game/combat.js`, `src/game/ui.js`, `index.html`, `style.css`, `g3-test.mjs` (section baru), `progress.md` (append).
- **Hasil:** g3-test **73/73** (baru: unarmed note bukan attempt; armed kill → attempts+hits; armed miss → attempts saja → akurasi ½; reset mengosongkan) — semua invarian lama tetap; midi-test **38/38** tak disentuh. Parse OK.
- **Cara verifikasi live (PowerShell):**
  1. `cd C:\Users\ASUS\piano-chord-game` ; `python -m http.server 8000`
  2. Chrome → `http://localhost:8000/`, Ctrl+F5 → Connect MIDI → Start beat → arm → main melodi.
  3. HUD menunjukkan `acc hits/attempts (NN%)`; not meleset menaikkan attempts saja; not saat unarmed (locked) tidak mengubah angka; Restart me-reset ke `0/0 (0%)`.
- **Known issues / limits:** saat guard anti-spam ON (default OFF), note yang ditelan guard tetap terhitung attempt tanpa hit — perilaku wajar (pemain memang mencet); bobot akurasi ke skor = belum (angka informatif saja).
- **Next:** live-test → lapis berikut (drum loop §17 / G2b). Butuh otorisasi user.

---

## Fase G-drums — drum loop tersintesis menggantikan click telanjang (audio beatclock only)

- **Tanggal:** 2026-07-12
- **Yang diimplementasikan (`src/game/beatclock.js` SAJA):**
  - `#click` (osc square tunggal) diganti `#drumBeat`: **kick** di beat 1 & 3 (sine pitch-drop 150→48 Hz, decay 160 ms), **snare** di beat 2 & 4 (noise burst highpass 1,5 kHz + body triangle 190 Hz, decay 120 ms), **hi-hat tiap 8th** (noise highpass 7 kHz, decay 40 ms; off-beat lebih pelan). Semua synth Web Audio murni, zero dependency; noise buffer putih 250 ms dibuat sekali per `start()` dan dipakai bersama snare+hat. Semua angka = konstanta bernama (KICK_*/SNARE_*/HAT_*).
  - **Grid & timing TIDAK berubah:** scheduler lookahead, `t0Sec`, `nextBeatSec/Index`, pemetaan `epochPerfMs`, `getPhase`, `judge`, `ONBEAT_WINDOW_MS` semua utuh — drum hanya output audio di beat grid yang sama (hat off-beat dijadwalkan di `t + beatDur/2`, murni audio, bukan grid baru). Toggle/volume sengaja di-skip (bukan kebutuhan sekarang; tuas gain = konstanta).
- **File diubah:** `src/game/beatclock.js`, `progress.md` (append).
- **Hasil:** parse OK; g3-test **73/73** + midi-test **38/38** tetap lulus (tidak menyentuh combat/detector — suite tidak meng-import beatclock; verifikasi drum inherently live).
- **Cara verifikasi live (PowerShell):**
  1. `cd C:\Users\ASUS\piano-chord-game` ; `python -m http.server 8000`
  2. Chrome → `http://localhost:8000/`, Ctrl+F5 → **Connect MIDI** → **Start beat**.
  3. Terdengar groove drum (kick-snare-hat), bukan tik telanjang; lamp/ring pulse tetap sinkron dengan kick/snare; arm & not tetap berperilaku sama (grid tidak berubah).
- **LAPOR BALIK:** (a) sekarang ada pulse untuk di-lock / kerasa groove? (b) timing masih pas — arm/not tidak meleset gara-gara drum? (Kalau zero-point terasa geser karena karakter suara baru, tuasnya kalibrasi timing yang sudah ada / fine-tune — bukan grid.)
- **Known issues / limits:** pola drum fix satu pattern (variasi per fase calm/build/peak = ide lanjutan, data-driven dari tabel PHASES kalau diinginkan); synth minimal (bukan sample) — kualitas suara = tuning konstanta; volume master belum ada (gain per-instrumen dikonstanta).
- **Next:** live-test (a)/(b) → G2b (special enemies) atau iterasi pattern drum. Butuh otorisasi user.

---

## Fase G3e — hold-enemy (tahan durasi) + deteksi durasi + audit input

- **Tanggal:** 2026-07-12
- **Deteksi durasi (`src/midi-detector.js`, ADITIF):** pelacakan `#heldSince` per MIDI note (noteOn→noteOff; NOTE_OFF bersih per probe). API baru: `onNoteHoldStart(cb)` → (midiNote, t) per noteOn NON-ignored; `onNoteHoldEnd(cb)` → (midiNote, durationMs, t) per noteOff yang terlacak; `getHeldDuration(midiNote)`. Nada ber-ignore (arm-chord ditahan) TIDAK memicu hold. Jalur note/chord/union-resolve/ignore-set TIDAK disentuh (audit di bawah).
- **Mekanik hold (`src/game/combat.js`):**
  - Spawner note kini me-roll jenis: `HOLD_CHANCE = 0.25` (injectable `holdChance`) → kind `"hold"` (progress 0, `holdBeats = HOLD_BEATS = 2`) atau `"note"` (tap, seperti sebelumnya). Pitch dari pool non-chord-tone yang sama.
  - **no-2-sama diperluas LINTAS-JENIS:** used-set spawn = pitch semua musuh hidup (tap+hold) — satu pitch tak pernah melayani dua jenis, dua arah.
  - Progress: combat melacak `heldPitchCount` (huruf pitch, wired dari detector via ui). Di `advance()`: hold-enemy dengan `armed && pitch ditahan` → `holdProgress += dtBeats`; penuh (≥ HOLD_BEATS) → mati (`holdkill`); kondisi lain → progress RESET 0 (lepas dini/unarmed = all-or-nothing). Armed-gated konsisten dengan tap.
  - Timer/breach/HP hold = uniform musuh lain. **Akurasi:** dihitung saat percobaan SELESAI — holdkill = attempt+hit; hold breach = attempt tanpa hit; tap pada pitch hold-enemy = event `holdhint` (BUKAN attempt — bukan whiff, cuma butuh ditahan).
- **UI (`src/game/ui.js` + `style.css`):** hold-enemy = lingkaran ungu (beda dari tap teal) + `.hold-ring` conic-gradient yang terisi 0→penuh seiring tahan (di-update di paint loop), lepas → balik 0; event `holdkill` (proyektil + "X held — down!") dan `holdhint` ("hold X!"); wiring `onNoteHoldStart/End` → `combat.noteHoldStart/End` (start di-gate seperti input lain; end SELALU diteruskan supaya release saat kalibrasi tidak meninggalkan pitch "nyangkut"); `enemyLabel`/`locked` di-generalisasi untuk kind hold.
- **AUDIT INPUT (hasil):** (1) semua section lama g3-test + midi-test LULUS TAK DIUBAH — jalur note-tap, chord-arm, union-resolve, ignore-set tidak berubah perilaku (satu-satunya adaptasi call-site: pin `holdChance: 0` di section yang mengaudit jalur TAP, karena default 0.25 membuat roll seeded bisa menghasilkan hold — pin adalah bagian sah penambahan hold, assertion tak berubah). (2) Level detektor: assertion baru "hold tracking does not eat the note-event path" — noteOn yang sama memicu holdStart DAN note-event window seperti biasa; di level game ambiguitas dicegah aturan pitch-tak-sama lintas jenis.
- **File diubah:** `src/midi-detector.js`, `src/game/combat.js`, `src/game/ui.js`, `style.css`, `g3-test.mjs`, `midi-test.mjs`, `progress.md` (append). `index.html` tidak perlu berubah.
- **Hasil:** g3-test **85/85** (baru: spawn hold; progress tak jalan saat unarmed; accrue saat armed+held; lepas → reset 0; penuh → mati + attempt+hit; breach hold = attempt tanpa hit; holdhint bukan attempt; uniqueness lintas-jenis dua arah + sim campuran 96 beat; hold hormati pool non-chord-tone). midi-test **44/44** (durasi terlacak; noteOff mengakhiri; ignored tak memicu; note-event path utuh). Parse OK.
- **Cara verifikasi live (PowerShell):**
  1. `cd C:\Users\ASUS\piano-chord-game` ; `python -m http.server 8000`
  2. Chrome → `http://localhost:8000/`, Ctrl+F5 → **Connect MIDI** → **Start beat** → arm.
  3. Hold-enemy (ungu, ada ring) muncul → tahan nadanya → ring terisi ~2 beat → penuh → mati. Lepas di tengah → ring balik 0. Tap nadanya → hint "hold X!".
  4. Note-tap biasa, arm, drums tetap normal. Tidak pernah ada hold & tap dengan nada sama.
- **LAPOR BALIK:** (a) hold kebaca & mati benar (ring ngisi mulus, reset saat lepas)? (b) note-tap/arm/chord aman — nol regresi? (c) hold nambah variasi enak atau bikin pusing?
- **Known issues / limits:** chord-tone yang ditahan (arm chord) bisa memberi "free kill" pada hold-enemy SISA blok lama yang pitch-nya kebetulan = chord-tone blok baru (spawn baru sudah dicegah pool non-chord-tone; leftover by design tidak di-despawn) — ramah pemain, dicatat; `HOLD_BEATS`/`HOLD_CHANCE` = tuning; progress hold berbasis huruf pitch (oktaf mana pun valid — konsisten dengan tap); ring progress di-update per frame via inline style (murah di ≤4 musuh).
- **Next:** live-test (a)/(b)/(c) → G2b (special enemies) tetap antrean wajib berikutnya. Butuh otorisasi user.

---

## Fase G3f — balancing: kasih NAPAS (waktu), bukan potong jumlah (PURE TUNING)

- **Tanggal:** 2026-07-13
- **Diagnosis live:** overload karena musuh datang terlalu CEPAT, bukan terlalu banyak. Tuas utama = waktu tempuh, bukan densitas/cap.
- **Yang diubah (HANYA nilai konstanta di `src/game/combat.js`):**
  - **`NOTE_TIMER_BEATS` 8 → 12** (tuas utama): jarak-ke-ring awal +50% → musuh spawn lebih jauh & sampai ring lebih lama = waktu baca chord + triage. Catatan render: 12 beat × 16 px/beat + ring 85 px = 277 px dari pusat — di sumbu vertikal itu sedikit di luar tepi arena (480 px tinggi) → musuh benar-benar masuk DARI tepi arena (~2 beat pertama di luar pandangan vertikal; horizontal terlihat penuh). Sesuai target "dari tepi arena beneran"; murni konsekuensi mapping render yang ada, ui.js tidak diubah.
  - **`HOLD_BEATS` 2 → 1.5** (hold tidak kelamaan).
  - **`HOLD_CHANCE` 0.25 → 0.18** (hold lebih jarang, kurangi tumpukan).
  - **Densitas note build/peak:** `noteEveryOffBeats` 1 → **2** (turun sedikit sesuai instruksi; calm tetap 2 — memang bukan sumber keluhan). Diferensiasi fase kini dari cap (2/3/4).
  - **Cap concurrent: SENGAJA TIDAK DIUBAH** — tuas cadangan kalau travel-time belum cukup.
- **File diubah:** `src/game/combat.js` (nilai + komentar tuas), `progress.md` (append). g3-test/midi-test TIDAK perlu penyesuaian nilai — semua assertion memakai konstanta impor, **85/85 + 44/44 tetap lulus**.
- **Cara verifikasi live (PowerShell):**
  1. `cd C:\Users\ASUS\piano-chord-game` ; `python -m http.server 8000`
  2. Chrome → `http://localhost:8000/`, Ctrl+F5 → Connect MIDI → Start beat.
  3. Musuh datang dari lebih jauh (masuk dari tepi), lebih lambat sampai ring; hold penuh ~1,5 beat; not masih ramai tapi tidak kepepet waktu.
- **LAPOR BALIK:** (a) sekarang kekejar / ada napas? (b) kalau masih kepepet: butuh travel lebih jauh lagi, atau ternyata memang kebanyakan (baru sentuh densitas/cap — tuas cadangan)?
- **Known issues / limits:** semua nilai = hipotesis tuning babak ini, tuasnya sudah bernama & terdokumentasi (`NOTE_TIMER_BEATS`, `HOLD_BEATS`, `HOLD_CHANCE`, kolom `noteEveryOffBeats`, cap); spawn vertikal mulai sedikit di luar pandangan (by design, musuh "muncul dari tepi") — kalau live terasa mengagetkan, opsi = perbesar tinggi arena saat skinning, bukan ubah engine.
- **Next:** live-test (a)/(b) → G2b (special enemies) tetap antrean wajib. Butuh otorisasi user.

---

## Fase G3f.2 — vonis live: memang KEBANYAKAN → tuas cadangan ditarik (cap + densitas)

- **Tanggal:** 2026-07-13
- **Konteks:** live-test G3f, user menjawab (b) — setelah travel-time diperpanjang, masalahnya ternyata jumlah, bukan waktu. Tuas cadangan yang didokumentasikan di G3f (cap + densitas) sekarang dipakai. Tetap PURE TUNING di `combat.js`.
- **Yang diubah (nilai tabel `PHASES` saja):**
  - **Cap concurrent: 2/3/4 → 2/2/3** (hard cap turun ke 3).
  - **Densitas:** calm `noteEveryOffBeats` 2 → **3** (lebih lengang); build/peak tetap 2. Ramp calm<build<peak tetap hidup: calm (cap 2, jarang) → build (cap 2, lebih padat) → peak (cap 3, padat).
  - Travel-time/HOLD_* dari G3f TIDAK diubah (sudah benar arah).
- **File diubah:** `src/game/combat.js` (nilai PHASES); `g3-test.mjs` — assertion hard-cap dibuat nilai-agnostik (`HARD_CAP = max(PHASES.maxConcurrent)`, dulu literal 4) supaya tuning cap berikutnya tidak perlu menyentuh test lagi; `progress.md` (append).
- **Hasil:** g3-test **85/85**, midi-test **44/44**.
- **Cara verifikasi live:** Ctrl+F5 → Connect MIDI → Start beat → mainkan sampai peak; layar maksimal 3 musuh, build terasa seperti calm-yang-lebih-rapat, calm benar-benar lengang.
- **LAPOR BALIK:** sekarang kekejar? Kalau SEKARANG malah kelewat sepi, tuas naiknya densitas dulu (noteEveryOffBeats), bukan cap.
- **Known issues / limits:** build vs calm kini beda di densitas saja (cap sama 2) — kalau build terasa tak beda, opsi: cap build balik 3 dengan densitas tetap 2; semua tuas tetap di tabel PHASES.
- **Next:** live-test → G2b (special enemies) tetap antrean wajib. Butuh otorisasi user.

---

## Fase UI-1 — legibility: pitch-color + note-head sprite + urgency ramp (visual only)

- **Tanggal:** 2026-07-13
- **Scope:** murni render (`ui.js` + `style.css` + 1 baris `index.html`). Combat/mekanik/detector/judging/spawn/gate TIDAK disentuh; warna tidak pernah dipakai untuk logika.
- **Yang diimplementasikan:**
  - **Peta warna pitch-class 12** (`PITCH_COLOR_MODES` + `getPitchColor(pc, mode)` di ui.js — SATU sumber warna, enharmonic sama, future-proof multi-key): pc0 C #FF5757 … pc11 B #FF5C9E (hex final sesuai spec). **Hanya musuh yang full-chroma** — bg/ring/HUD/chord indikator tetap desaturated. Struktur colorblind disiapkan: slot mode `deutan`/`protan` di tabel yang sama + `GameUi.colorMode` (default "normal"); palet alt & toggle settings = pengisian nanti (di-scope-kan keluar slice ini sesuai izin prompt — backup sebenarnya = luminance-order + label huruf).
  - **Sprite konvensi notasi:** tap-enemy = note-head ISI penuh (ellipse miring −18°) + stem vertikal, fill = warna pitch (CSS var `--pc` per musuh); hold-enemy = note-head HOLLOW (outline warna pitch) + ring progress conic yang ADA (kini berwarna pitch, di-counter-rotate supaya fill tetap tegak). Label huruf pitch di atas sprite: grotesque tebal 800 + **halo gelap** (`paint-order: stroke fill` + text-stroke 4px #0B0E13), tetap upright (LOCKED).
  - **Urgency ramp kontinu** dari `distanceToRing` (skala dari `NOTE_TIMER_BEATS`, impor konstanta read-only): scale 0.8→1.3 + brightness 0.85→1.4 + saturate + hue-rotate −12° (menghangat) — redundan dengan posisi; kelas `.urgent` (glow merah di head) dipertahankan sebagai peringatan akhir.
  - **Palet sistem:** bg #0B0E13 (body+arena); ring #3A4D5C, pulse → #7fa3bc lebih TERANG (bukan warna pitch); player-core = disc #F5F1E8 (emoji 🎹 diganti); accent sistem #FFB23E (indikator ARMED + tombol Start beat); HP-loss #FF4D4D (pip HP, flash bad, judul game-over). HUD numerik (skor/akurasi/beat) → mono/tabular anti-jitter; nama chord indikator ikut grotesque tebal.
- **File diubah:** `src/game/ui.js`, `style.css`, `index.html` (player-center). Test TIDAK diubah (visual; tanpa assertion baru) — g3-test **85/85** + midi-test **44/44** tetap lulus; parse OK.
- **Cara verifikasi live (PowerShell):**
  1. `cd C:\Users\ASUS\piano-chord-game` ; `python -m http.server 8000`
  2. Chrome → `http://localhost:8000/`, Ctrl+F5 → Connect MIDI → Start beat, main sampai peak (3 musuh).
  3. Musuh berwarna per pitch & meletus di bg gelap; ring/HUD/chord kalem; tap = head isi+stem, hold = head hollow+ring; label huruf kebaca (halo); makin dekat ring → membesar+terang+hangat.
  4. **TES TETANGGA (kritis):** 3 musuh gerak cepat di periferi — E #46E06A vs F #23C79A masih beda? B #FF5C9E vs C #FF5757 masih beda?
- **LAPOR BALIK:** (a) warna kebaca & beda-able? (b) note vs hold kebedaan sekilas? (c) tetangga E/F & B/C lolos atau nabrak? → kalau nabrak, langkah berikutnya dorong beda LUMINANCE (bukan cuma hue) di tabel warna — satu tempat.
- **Known issues / limits:** palet alt colorblind belum diisi (struktur siap, satu tabel); geometri sprite (ukuran head/stem, sudut) = tuning visual live; hue-rotate urgency menggeser warna pitch sedikit saat mendekat (by design "menghangat" — kalau mengganggu identifikasi, tuas `URGENCY_WARM_DEG = 0`); panel mic demo lama tidak ikut di-restyle (bukan bagian game).
- **Next:** live-test legibility (a)/(b)/(c) → G2b (special enemies) tetap antrean wajib. Butuh otorisasi user.

---

## Fase UI-2 — chrome/feel: flow SETUP→READY→PLAYING + juice ×3 + HUD hierarki + fullscreen (visual/state only)

- **Tanggal:** 2026-07-13
- **Scope:** render/state/layout saja (`ui.js`, `index.html`, `style.css`). Combat/detector/judging/timing TIDAK disentuh; logika setup (MIDI/kalibrasi) tetap jalan, hanya dikelompokkan & disembunyikan.
- **FLOW (`data-flow` di #game + `GameUi.flow`):**
  - **SETUP:** panel `#setup-panel` (Connect MIDI, device pick, Start beat, Calibrate, fine-tune, hint) — logika lama utuh. Tombol **Ready →** enabled hanya saat `midi.running && calibrated` (kalibrasi tersimpan di localStorage dihitung; flag `calibrated` di-set saat kalibrasi selesai).
  - **READY:** chrome setup collapse; arena GHOSTED (children opacity .3, bukan hilang); overlay **START** besar (amber) di tengah.
  - **PLAYING:** klik START → `combat.reset()` (re-anchor ke clock berjalan — mekanisme G3c.3 yang ada) + arena terang; hanya game + HUD.
  - **Gating input & tick by flow:** `notifyChord`/`notifyNote`/`noteHoldStart` + beatTick/offBeatTick/advance hanya jalan saat `flow === "playing"` (state ui murni — sebelum ini game diam-diam jalan di background selama setup). Jalan balik: tombol **settings** kecil di periferi (+ ghost di game-over) → kembali ke SETUP (combat di-reset).
- **FULLSCREEN:** tombol toggle terpisah (Fullscreen API, murni gestur user — START tidak memaksa); `fullscreenchange` listener menyinkronkan label (Esc aman, tidak ada state yang rusak).
- **JUICE (tepat 3, semua di-guard `prefers-reduced-motion: no-preference`):**
  1. **arm-confirm:** indikator chord snap-pulse (scale 1→1.12→1, 180 ms) saat armed — flash teks "ARMED" LAMA DIHAPUS (elemen judge-flash dicabut dari HTML).
  2. **kill:** notekill/holdkill → pop scale 1→1.55 + fade 190 ms (transform/opacity saja; fallback reduced-motion = fade state).
  3. **HP-loss:** pip yang hilang dianimasi (scale merah → normal) via `renderHud(lostPip)` + flash merah #FF4D4D inset di tepi arena (320 ms).
- **HUD HIERARKI (semua pindah KE DALAM arena):** chord = TOP-CENTER stabil (redup/amber); HP = pip di sudut kiri-atas (pip kosong redup); skor+akurasi = terkecil, kanan-bawah, desaturated mono/tabular; **fase tanpa label teks** — di-encode `#arena[data-phase]`: bg intensity naik + suhu ring menghangat (calm dingin → peak hangat), elemen `#director-phase` dihapus.
- **TOMBOL:** flat outline amber 1.5px radius 3px; hover invert; `:focus-visible` terlihat; press scale .97; `.primary` (START/Restart) isi amber; `.ghost` redup. Game-over: scrim rgba(.72) — arena tetap kebaca di belakang; blok stat (skor + akurasi); Restart primary + Settings ghost.
- **File diubah:** `src/game/ui.js`, `index.html`, `style.css`. Test tidak diubah — g3-test **85/85** + midi-test **44/44**; parse OK.
- **Cara verifikasi live (PowerShell):**
  1. `cd C:\Users\ASUS\piano-chord-game` ; `python -m http.server 8000`
  2. Ctrl+F5 → layar SETUP: Connect MIDI → Start beat → Calibrate (semua masih jalan normal) → tombol Ready aktif.
  3. Ready → chrome collapse, arena redup, START di tengah → klik → arena terang, cuma game+HUD.
  4. Fullscreen toggle masuk/keluar; Esc keluar tanpa merusak.
  5. Juice: arm snap (tanpa flash teks), kill pop, HP-loss pip animasi + flash tepi.
  6. HUD: chord top-center, HP sudut, skor/akurasi kecil periferi; fase kebaca dari bg/ring.
  7. Game-over: scrim + stat + Restart amber + Settings ghost; Restart jalan; settings balik ke SETUP.
- **LAPOR BALIK:** (a) flow setup→start→main bersih enak? (b) fullscreen jalan? (c) 3 juice pas (nggak lebay/kurang)? (d) HUD hierarki kebaca?
- **Known issues / limits:** kriteria "calibrated" = pernah kalibrasi (median tersimpan ≠ 0 atau kalibrasi sesi ini) — median tepat 0 hasil kalibrasi sah baru dihitung lewat flag sesi; drum tetap bunyi di READY/SETUP kalau beat sudah dijalankan (dipertahankan — kalibrasi butuh beat; user bisa Stop beat di setup); panel mic demo lama tetap di atas halaman (bukan bagian game, kandidat disembunyikan saat skinning); beat-row (lamp+counter) masih terlihat kecil di semua state (berguna saat kalibrasi).
- **Next:** live-test (a)–(d) → G2b (special enemies) tetap antrean wajib. Butuh otorisasi user.

---

## Fase UI-3 — fix chord occlusion + hide mic legacy (layout only)

- **Tanggal:** 2026-07-13
- **Scope:** layout/visibility saja (`index.html`, `style.css`; `ui.js` tidak perlu berubah — referensi elemen by-id tetap valid). Combat/mekanik/DSP/detector tidak disentuh.
- **1. Chord occlusion — opsi pindah-ke-luar (utama):** `#bar-chord` dipindah KELUAR `#arena` ke baris tersendiri (`#bar-chord-row`) tepat di atas arena, tetap top-center & stabil — zona mati yang tidak pernah dilintasi musuh, jadi tidak mungkin menutupi apa pun. Positioning absolute/z-index lama dicabut; keyframe `arm-snap` disesuaikan (tanpa translateX); indikator ikut di-ghost saat SETUP/READY (rule opacity terpisah karena tak lagi anak arena). Belt-and-braces: `.enemy` diberi `z-index: 6` (di atas HUD in-arena z 5) — musuh tidak pernah ketutup chrome apa pun, termasuk pip HP/stat.
- **2. Mic legacy hidden:** chrome demo mic (`.phase-label` "Phase 0", `.controls` Start-mic/Calibrate/Reset, `#status`, `#cal-status`, `#meters` level/waveform/chromagram) → `display: none` via CSS. DSP (chroma/onset/chord/calibration/detector.js) dan wiring main.js TIDAK disentuh — elemen tetap ada di DOM (getElementById tetap jalan), hanya tidak dirender. Game MIDI tak terpengaruh.
- **File diubah:** `index.html`, `style.css`, `progress.md` (append). Test tidak diubah — g3-test **85/85** + midi-test **44/44**; parse OK.
- **Cara verifikasi live (PowerShell):**
  1. `cd C:\Users\ASUS\piano-chord-game` ; `python -m http.server 8000`
  2. Ctrl+F5 → main sampai peak: musuh yang datang dari ARAH ATAS tidak pernah ketutup indikator chord; chord tetap kebaca (redup/amber) di atas arena.
  3. Kontrol mic hilang dari layar; game MIDI (setup→ready→playing) normal.
- **LAPOR BALIK:** chord kebaca tanpa nutupin musuh? mic bersih dari layar?
- **Known issues / limits:** elemen mic masih ada di DOM (disembunyikan, bukan dihapus) — penghapusan penuh = keputusan saat skinning; indikator chord kini memakan ~3rem tinggi di atas arena (layout vertikal sedikit memanjang).
- **Next:** live-test → G2b (special enemies) tetap antrean wajib. Butuh otorisasi user.

---

## Fase UI-3b — collapse chrome setup saat READY/PLAYING + fix hide mic (layout/state only)

- **Tanggal:** 2026-07-13
- **Akar masalah dari screenshot live:** (1) blok hide mic UI-3 KALAH CASCADE — rule `.controls { display: flex }` didefinisikan setelahnya, jadi tombol mic tetap tampil; (2) judul halaman `h1`, label section, garis pemisah `#game`, dan `#beat-row` (bar·beat) ada DI LUAR jangkauan selector `#game[data-flow]` — belum pernah di-gate per state; (3) "kotak abu-abu kosong di tengah-atas" = indikator `#bar-chord` ("—", unarmed, ghosted) yang tak bermakna di READY.
- **Yang diimplementasikan:**
  - **State flow di-mirror ke `<body>`** (`document.body.dataset.flow`, di-set di `#setFlow` + init konstruktor) supaya chrome level-halaman bisa collapse per state via CSS murni.
  - **Blok collapse di UJUNG style.css (menang cascade):** mic legacy (`.phase-label`, `.controls`, `#status`, `#cal-status`, `#meters`) → `display: none !important` (permanen, DSP tak disentuh); `h1`, `.section-label`, `#beat-row` → hidden saat READY/PLAYING (tetap tampil di SETUP — beat lamp/counter berguna saat kalibrasi); `border-top`/margin `#game` dihapus saat READY/PLAYING.
  - **`#bar-chord-row` → `display: none` di SETUP/READY** (menggantikan ghost 0.3 — hanya tampil saat PLAYING, saat memang bermakna).
  - Transisi state tak berubah: SETUP (semua chrome + kalibrasi) → READY (arena redup + START) → PLAYING (arena + HUD saja); "settings" balik ke SETUP dengan chrome muncul lagi.
- **File diubah:** `src/game/ui.js` (2 baris state-mirror), `style.css`, `progress.md` (append). `index.html` tidak perlu berubah. Test tidak diubah — g3-test **85/85** + midi-test **44/44**; parse OK.
- **Cara verifikasi live (PowerShell):**
  1. `cd C:\Users\ASUS\piano-chord-game` ; `python -m http.server 8000`
  2. Ctrl+F5 → SETUP: judul + panel setup + beat-row tampil, mic TIDAK ada, kalibrasi jalan.
  3. Ready → READY: SEMUA chrome atas hilang (judul, label, garis, bar·beat, kotak "—"); hanya arena redup + START (+ toolbar kecil bawah).
  4. START → PLAYING: hanya arena + HUD (chord indikator muncul lagi, kini bermakna).
  5. settings → balik SETUP: chrome + kalibrasi muncul lagi.
- **LAPOR BALIK:** layar main bersih total (nol mic, nol judul, nol sisa)? kalibrasi masih keakses via settings?
- **Known issues / limits:** hidden = CSS display (elemen tetap di DOM — wiring main.js aman); toolbar kecil (settings/fullscreen) sengaja tetap tampil di READY/PLAYING (jalan balik + fullscreen); kalau fullscreen dipakai, scroll halaman bisa memperlihatkan panel demo lain di atas — semua sudah hidden, tapi cek live.
- **Next:** live-test → G2b (special enemies) tetap antrean wajib. Butuh otorisasi user.

---

## Fase UI-3c — center arena + fullscreen isi penuh (CSS layout only)

- **Tanggal:** 2026-07-13
- **Masalah live (screenshot fullscreen PLAYING):** arena kotak 480px mengambang — margin besar, player-core condong ke atas, fullscreen tidak terisi.
- **Yang diimplementasikan (blok CSS di ujung `style.css`, aktif HANYA saat `body[data-flow="playing"]`):**
  - **Viewport takeover:** `main` → 100vw tanpa padding; `#game` → grid `100vh` tiga baris `[indikator chord | arena (1fr) | toolbar]`, semua center; `body` overflow hidden (game memiliki seluruh viewport — berlaku juga di fullscreen, bg #0B0E13 penuh).
  - **Arena PERSEGI & center:** `width/height = min(96vw, calc(100vh − 6.5rem))` — persegi terjamin di dua orientasi (formula min eksplisit, bukan aspect-ratio yang bisa konflik dengan max-width di portrait); border/rounding kotak dihapus saat playing → tidak ada "kotak mengambang"; player-core ≈ pusat viewport (offset kecil dari baris chord/toolbar yang tipis).
  - **Koordinat game AMAN BY CONSTRUCTION (nol perubahan JS):** `#positionEnemy` membaca `arenaEl.clientWidth/Height` LIVE per frame — center/resize kontainer otomatis ter-remap; `PX_PER_BEAT` (16 px/beat), radius ring (85 px), dan semua logika tidak disentuh. Ring memang selalu bulat (div 170×170 border-radius 50%).
  - SETUP/READY tetap layout dokumen lama (arena 480px) — takeover hanya PLAYING.
- **File diubah:** `style.css` saja; `ui.js`/`index.html` tidak perlu. Test tidak diubah — g3-test **85/85** + midi-test **44/44**; parse OK.
- **Konsekuensi tampilan yang disengaja (bukan bug):** di arena besar (fullscreen), musuh yang dulu spawn di luar tepi kotak 480px kini terlihat sejak lahir (jarak spawn 277 px dari pusat < setengah arena baru) — koordinat/timing persis sama, hanya visibilitasnya; ring 85 px terlihat lebih kecil relatif terhadap arena besar (radius = LOCKED, tidak diubah).
- **Cara verifikasi live (PowerShell):**
  1. `cd C:\Users\ASUS\piano-chord-game` ; `python -m http.server 8000`
  2. Ctrl+F5 → Start → fullscreen: arena persegi center penuh, player-core ≈ tengah viewport, bg gelap penuh, nol margin kotak.
  3. Musuh datang 360° simetris; timing/jarak normal (tidak bergeser).
  4. HUD (chord atas, HP kiri-atas, skor/acc kanan-bawah, toolbar bawah) di tempat, tidak menutupi arena.
- **LAPOR BALIK:** center & full? ring bulat? timing game masih pas (nggak geser)?
- **Known issues / limits:** offset vertikal kecil dari pusat sejati (baris chord di atas + toolbar di bawah — trade-off supaya chord tetap di zona mati luar arena per UI-3); di layar sangat pendek arena mengecil mengikuti `100vh − 6.5rem`; ukuran sprite/ring fixed px — skala relatif berubah dengan ukuran arena (skala penuh = urusan skinning).
- **Next:** live-test → G2b (special enemies) tetap antrean wajib. Butuh otorisasi user.
