# CLAUDE.md — Piano Chord Game — GAME ERA (Mode 1: Chord Combat)

## 0. Read order — every task, before anything
1. `progress.md` — SOURCE OF TRUTH untuk interface detektor (`src/detector.js`, lihat section "Detector public interface" + addendum-nya). Detektor SELESAI (Phase 0–4), live-verified. JANGAN implement ulang, JANGAN sentuh DSP: `src/chroma.js`, `src/onset.js`, `src/chord.js`, `src/detector.js`.
2. `CONTEXT.md` — arsitektur terkunci + scope guardrails lintas-mode.
3. `mode1.md` — spec desain Mode 1 (Chord Combat), lengkap & LOCKED. Sumber kebenaran desain.

File ini menggantikan CLAUDE.md era detektor (diarsipkan utuh di `CLAUDE.detector.md`). Kalau konflik: desain → mode1.md menang; interface detektor → progress.md menang; arsitektur → CONTEXT.md.

## 1. Fakta operasional kunci (POST-SHIFT: game layer = MIDI)
- Browser, vanilla JS ES modules, **ZERO runtime dependency**, tanpa build step. Dev server: `python -m http.server 8000`.
- **Input game = MIDI** (`navigator.requestMIDIAccess`, Chrome): identitas chord exact ~0 ms via interval-set classifier (`src/midi-chord.js`), event dari `src/midi-detector.js` (`MidiDetector`: start / stop / listDevices / setDevice / onChordDetected / onNotesChange; chord window 60 ms). Tanpa kalibrasi noise-floor / timing-offset. Feedback SATU fase; proyektil = estetika (mode1.md §6–7).
- Beat clock (`src/game/beatclock.js`) tetap AudioContext; pemetaan audio↔performance.now (+outputLatency) ada di situ — timestamp MIDI sudah di ruang performance.now, langsung bisa di-judge.
- DSP audio lama (`src/chroma.js`, `onset.js`, `chord.js`, `calibration.js`, `detector.js`) JANGAN dihapus & JANGAN disentuh — masih jalan sebagai demo mic di halaman, tapi game layer TIDAK memakainya.
- `src/main.js` = wiring/render only (pola Phase 4). Logika game di `src/game/*.js`.

## 2. Standing rules (dari mode1.md §16 — selalu enforce)
- JANGAN redesign arsitektur terkunci. JANGAN tambah runtime dependency.
- JANGAN sentuh kode di luar scope prompt saat ini. JANGAN tulis ulang test yang lulus.
- JANGAN jelaskan hal dasar; default ke aksi.
- Setelah tiap fase, append ke `progress.md` (fase, tanggal, apa, file, cara verifikasi, hasil, known issues, next).
- Hanya minta user untuk aksi human-only (izinkan mic, main ke mic, nilai feel subjektif, bikin sprite, live-test).
- Synthetic test = perlu-tapi-tidak-cukup. **Gerbang sebenarnya = live mic diverifikasi user.**

## 3. Rencana fase Mode 1 (CATATAN — tiap fase butuh otorisasi eksplisit user)
- **G1 (DIOTORISASI SEKARANG)** — vertical slice: beat click tersintesis + on-beat judging + latency-masking 2 tahap + 1 musuh greybox (1 hit = mati). Kalibrasi timing-offset (tap-to-beat, terpisah dari kalibrasi noise-floor).
- **G2** — ekonomi-beat + HP musuh + banyak musuh concurrent + targeting top-1 (aturan keras: tidak ada 2 musuh hidup dengan chord sama).
- **G3** — spawn director berfase (calm→build→peak) + ramp concurrent + loss/HP pemain + scoring.
- **G4** — ultimate: charge dari on-beat hit; saat penuh, kill on-beat berikutnya = instant-kill, target dipilih dengan memainkan chord musuh itu.
- **G5** — skinning sprite (aset dari user; mekanik = data, sprite = skin).

Terlarang di semua fase v1 (mode1.md §8): musuh yang minta dim/aug/7th; apa pun yang minta 2 chord dalam <400 ms; special yang cuma nambah HP tanpa menyentuh beat/deadline/targeting.

## 4. Layout kode game
- `src/game/beatclock.js` — beat clock + click synth + pemetaan audio-clock↔performance.now + on-beat judging.
- `src/game/combat.js` — logika combat (tanpa DOM).
- `src/game/ui.js` — render greybox + kalibrasi timing-offset (DOM only).
- `src/main.js` — wiring detektor ↔ game ↔ UI.
