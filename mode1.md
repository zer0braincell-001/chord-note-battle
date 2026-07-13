# mode1.md — Chord Combat (Design Spec, v1 — MIDI)

Sumber kebenaran tunggal untuk desain Mode 1. Ditulis setelah detektor audio selesai (Phase 0–4), lalu **di-shift ke MIDI** sebelum G2 karena audio detector punya hard ceiling (harmonik fisika, Bm→Dmaj sistemik) yang menutup kompleksitas yang diinginkan (dim, aug, 7th, arpeggio, dst).

Authority: `progress.md` untuk log implementasi. `CONTEXT.md` untuk arsitektur lintas-mode. File ini khusus mekanik Mode 1. Untuk interface detektor, lihat `src/midi-detector.js` (menggantikan `src/detector.js` untuk game layer).

---

## 0. Keputusan platform: MIDI (locked, dengan alasan)

**Input: digital piano via USB (Web MIDI API, `navigator.requestMIDIAccess`, Chrome).** Menggantikan mic + audio DSP untuk deteksi chord.

Kenapa MIDI menang:
- Identitas chord ~0ms, **pasti benar** — nggak ada harmonik, nggak ada bleed, nggak ada Bm→Dmaj.
- Nol kalibrasi noise-floor. **CATATAN (koreksi live G1-MIDI): kalibrasi timing-offset TETAP WAJIB** — lihat §7. MIDI menghapus latency INPUT, bukan OUTPUT (beat sampai telinga/mata pemain tetap telat ~audio-output + display latency + persepsi ~ terukur ~179ms live). Klaim awal "MIDI nggak butuh timing-offset" TERBUKTI SALAH secara live.
- MIDI noteOn timestamp dan AudioContext beat clock direkonsiliasi sekali di start (via epochPerfMs).
- Membuka vocabulary penuh: dim, aug, 7th, extended, arpeggio — semuanya exact dari interval set.

Yang hilang vs audio: aksesibilitas "piano akustik, mic doang." Trade-off diterima — target pemain = punya digital piano dengan MIDI out.

Beat clock (AudioContext untuk drum loop) tetap ada. On-beat judging dari MIDI noteOn timestamp.

**File audio DSP (chroma.js, onset.js, chord.js, calibration.js, detector.js) — JANGAN dihapus, tapi game layer tidak menggunakannya lagi.**

---

## 1. Prinsip yang mengunci segalanya

- Game layer HANYA mengonsumsi interface `src/midi-detector.js`. Tidak menyentuh DSP audio lama.
- **MIDI noteOn = identitas + timing sekaligus, ~0ms.** Tidak ada latency masking yang dipaksakan.
- Chord diklasifikasi dari **interval set** (pitch class yang ditekan), bukan 24 template cosine. Classifier bisa ditambah kualitas baru tanpa menyentuh game layer.
- Setiap mekanik muncul dari constraint ini, bukan ditempel.

---

## 2. Pemain & label (locked)

- Target pemain: **sudah hafal chord.** Ini uji eksekusi + timing + triage, bukan recall.
- Musuh dilabeli **nama chord absolut** (C, Am, F#, Bdim, Gaug, dll).
- **Tanpa angka Romawi.** Romawi jatahnya Mode 3.

---

## 3. Matching (locked, MIDI version)

- **Exact match.** MIDI adalah exact — chord yang dimainkan = chord yang terdeteksi = musuh yang mati. Nol ambiguitas, nol confidence score.
- **Aturan keras: tidak boleh ada 2 musuh hidup yang butuh chord sama.** Enforce di spawn + swap + split.
- **Aturan no-harmonic-neighbor DIHAPUS.** Dulu ada karena audio bleed. MIDI nggak punya masalah itu — Bm dan Dmaj boleh co-spawn.

---

## 4. MIDI chord detection (implementasi detail untuk CC)

- **`navigator.requestMIDIAccess()`** — vanilla JS, zero dependency, Chrome.
- Track active notes (noteOn / noteOff per MIDI note number).
- **Chord window ~60ms** setelah noteOn pertama dalam cluster: tunggu 60ms, classify semua note yang aktif. Ini MIDI-equivalent dari capture window audio — jauh lebih pendek dan akurat.
- Classifier di `src/midi-chord.js`: pure function `classifyChord(pitchClasses: Set<number>) -> { chord, quality, name }`. Interval-set based, bukan template matching. v1 support: major, minor, dim, aug, dom7, maj7, min7. Mudah ditambah.
- Event shape dari `MidiDetector`:
  ```js
  {
    chord: "B",
    quality: "minor",   // "major"|"minor"|"dim"|"aug"|"dom7"|"maj7"|"min7"|...
    name: "Bm",
    notes: [47, 50, 54], // MIDI note numbers yang aktif
    timestamp: 1234.5    // performance.now() dari noteOn pertama
  }
  ```
- Arpeggio detection (sequence noteOn membentuk pola chord dalam time window): **roadmap, bukan v1.** Tapi classifier interval-set yang kita bangun sekarang langsung bisa support ini nanti.

---

## 5. Ekonomi-beat (locked)

- **Currency = beat.** ~1 chord per beat (dibatasi kecepatan tangan, bukan latency detektor).
- **HP musuh = jumlah on-beat hit untuk membunuh = beat yang disedot.**
- **Difficulty BUKAN dari BPM.** Difficulty = jumlah musuh concurrent + jarak lompatan chord + tekanan efek musuh.
- BPM ceiling: bukan lagi dibatasi detektor (~350ms), tapi kecepatan tangan manusia. Praktis ~120–160 BPM.

---

## 6. Feedback (MIDI: satu fase, bukan dua)

**Dua-tahap feedback dari audio sudah tidak diperlukan** karena MIDI ~0ms. Satu event = identitas + timing.

- Saat MIDI noteOn cluster resolved (~60ms): identitas chord diketahui → on-beat dinilai → musuh mati / tidak → **semua dalam satu momen.**
- Proyektil tetap boleh ada sebagai **estetika** (feel memuaskan, bukan karena latency) — implementasinya lebih simpel, bukan lagi masking.
- **On-beat judging:** bandingkan MIDI noteOn timestamp ke waktu beat terdekat. Toleransi window = tuning.

---

## 7. Kalibrasi & setup flow (dikoreksi dari live G1-MIDI)

- **Noise-floor calibration: dihapus.** MIDI nggak kenal noise. (Ini yang benar-benar dihapus.)
- **Timing-offset calibration: WAJIB, bukan opsional.** Live G1-MIDI membuktikan ada offset pipa sistemik **~179ms konsisten** (audio output latency + display latency + persepsi manusia). Pemain bereaksi ke beat yang DIDENGAR/DILIHAT, bukan grid AudioContext. Tanpa kalibrasi, pemain yang presisi tetap dinilai telat ~179ms.
  - Mekanik: layar kalibrasi, drum loop jalan, pemain main note/chord tepat di beat 12–16×, ambil **median** offset → `calibrationOffsetMs` (localStorage, per device).
  - Judging: `adjustedOffset = rawOffset − calibrationOffsetMs`; `onBeat = |adjustedOffset| ≤ ONBEAT_WINDOW_MS`.
  - `ONBEAT_WINDOW_MS = 150` (game latihan chord, bukan Guitar Hero presisi).
  - Sediakan slider fine-tune manual (±100ms) untuk penyesuaian setelah kalibrasi otomatis.
- Setup flow: **izin MIDI** → pilih device (kalau >1) → **kalibrasi timing-offset** → pilih tempo/difficulty → main.
- Warning: pastikan sustain pedal tidak tertekan saat mulai (pedal memperpanjang noteOn, confuse chord window).

---

## 8. Beat clock & indikator (locked, tidak berubah dari G1)

- Indikator beat visual di layar, digerakkan clock yang **sama** dengan penjadwalan audio drum (satu sumber, dua output).
- Master: **audio saat ada, visual di mode visual-only.**
- Yang sudah jalan di G1: **tetap dipakai.** Nggak perlu disentuh banyak.

---

## 8b. Layout: radial + ring (locked, G2)

- **Player di pusat. Musuh mendekat dari segala arah (360°) menuju sebuah RING di sekeliling player.**
- **Ring = referensi beat.** Musuh menyentuh ring = tepat di beat. Ring juga penanda "ketukan sekarang".
- **Jarak musuh ke ring = timer visual.** Makin dekat ring = makin urgent. Nol UI timer terpisah — jarak ITU timer-nya. Musuh menyentuh ring tanpa dibunuh = menyerang (§11).
- **Timer engine harus geometry-agnostic:** timer = "jarak ke ring", bukan hard-coded ke sumbu tertentu. (Konsekuensi: naik dari sudut acak ke sudut ber-makna nanti = murni ganti penempatan spawn, bukan restructure.)
- **Legibility:** label nama chord absolut + color-code di atas tiap sprite, **orientasi tetap menghadap pemain** (jangan ikut rotasi posisi) supaya bisa dipindai sekilas. Triage 3–4 musuh butuh baca semua chord cepat.
- **Sudut kedatangan = DITUNDA (spawn placement, bukan arsitektur).** v1 greybox: sudut acak (estetik). Nanti bisa di-encode (sektor = kualitas chord / grup harmonik) tanpa restructure. Ditunda karena murah diubah, BUKAN karena tidak penting.
- Trade-off yang diterima sadar: label di 360° lebih lambat dipindai daripada sederet sejajar; greybox radial lebih ribet dari lane. Diterima demi rasa "dikepung" yang diinginkan user.

---

## 8d. Diatonik + subdivision + note-ladder (locked, G3)

Dari live-test G2a. Dua keluhan nyata: **"full chord exhausting"** (beban fisik) dan **"ga kerasa mainin beat"** (nggak musikal). Diagnosis: bukan kurang note — tapi (a) spawner flat = mencet TIAP beat nonstop, nol napas; (b) chord pool acak lintas-key = drill acak, bukan frasa musikal.

**1. Chord pool DIATONIK (satu key).** Semua chord + note musuh diambil dari satu key (mis. C: C, Dm, Em, F, G, Am, Bdim). Efek: urutan apa pun yang dimainkan terdengar musikal karena semuanya nyambung harmonik. Drill acak → improvisasi dalam key. **Bisa modulasi antar-stage** (ganti key tiap stage). (Catatan istilah: user menyebut ini "jazz"; sebenarnya ini **diatonik** — berlaku di semua musik tonal, bukan khas jazz. Nggak wajib 7th.)

**2. Subdivision ring (ring kedua).** Ring luar = ketukan (quarter), ring dalam = off-beat (8th) — atau sebaliknya. Groove lahir dari subdivision, bukan dari mencet tiap quarter.

**3. Note-ladder, dipisah oleh WAKTU.** **Note = off-beat (8th). Chord = on-beat (quarter).**
- Note ringan di sela, chord berat di ketukan → ritme fisik naik-turun = obat "exhausting" TANPA jalur pintas bebas.
- **Ini menyelesaikan ambiguitas targeting note-vs-chord** (nada C ada di dalam C major): note dan chord dipisah **slot waktu + jumlah nada aktif** (1 nada @ off-beat slot = note-target; 3+ nada @ on-beat slot = chord-target). Nggak perlu aturan larangan co-spawn.
- **Note tetap MAKAN SLOT dan tetap dinilai timing.** Ini BUKAN channel off-beat bebas yang ditolak di §8c — bedanya: off-beat di sini adalah **grid** (8th), bukan mash bebas.

---

## 8c. Ide yang DIPARKIR (dengan alasan — jangan bangun tanpa bukti live)

- **Mini-enemy / single-note off-beat channel: DITOLAK.** Off-beat + bebas = jalan pintas yang ngelewatin ekonomi-beat → rhythm game nguap. On-beat + makan-beat = redundan dengan Grunt 1-HP. Kalau loop terasa sepi, buktikan dulu live di G2 (belum tentu sepi — triage 3–4 musuh belum dibangun); baru desain isian yang MEMPERKUAT ekonomi-beat, bukan ngebolongin.
- **Ultimate AOE: DITOLAK.** Menghapus keputusan inti ultimate (pilih 1 target lewat chord) jadi tombol-bersihin-layar; nggak punya padanan input chord (chord apa = "semua di radius"?). Kalau jumlah kewalahan (belum kebukti), tuas jujur = turunkan cap concurrent / perlambat spawn / perpanjang timer — BUKAN ubah identitas ultimate.

---

## 9. Ultimate (locked, tidak berubah)

- On-beat hit mengecas meter. Meter = satu-satunya gerbang.
- Saat penuh: kill on-beat berikutnya jadi instant-kill, pemain pilih target dengan memainkan chord musuh itu.
- MIDI membuat "pilih target" lebih clean — nggak ada uncertainty, exact match.

---

## 10. Roster (locked)

**Musuh dasar:**
- **Grunt** — 1–2 HP, tanpa efek.
- **Tank** — ~3 HP, timer longgar.

**Special:**
- **Scrambler** — swap chord-requirement musuh lain tiap X beat. Telegraph 1 beat. Swap ke chord yang kosong.
- **Anchor** — tidak bisa didamage selama musuh lain hidup.
- **Splitter** — mati → 2 grunt chord baru (yang kosong).

**Dengan MIDI, vocabulary chord musuh sekarang terbuka:** dim, aug, 7th boleh masuk sebagai chord yang diminta musuh mulai **G2+**. Nggak perlu tunggu v1.5/v2. Classifier sudah bisa baca; tinggal tambah ke spawn pool.

---

## 11. Loss & HP (locked, tidak berubah)

- Pemain 5 HP.
- Musuh timer habis → pemain −1 HP, musuh mati sendiri.
- Game over saat HP = 0.

---

## 12. Scoring (locked, tidak berubah)

Kill + on-beat hit + ultimate hit. Bobot = tuning.

---

## 13. Spawn director — loop-driven, berfase (locked, tidak berubah)

- Fase diskrit: calm → build → peak → calm tiap N bar.
- Concurrent count = tuas difficulty: 2 / 3 / 4, cap ~4–5.
- Spawn di-quantize ke grid beat.
- **Sumber intensitas harus bisa ditukar** (v1: phase-timer; v2: per-song section map). Jangan hard-code.

---

## 14. Asset / sprite workflow (tidak berubah)

Greybox dulu. Sprite terakhir setelah mekanik lolos live-test. Concepting boleh kapan saja.

State visual per musuh yang dibutuhkan: spawn/idle, on-beat-hit flash, take-damage, attack/breach, death. Plus state khusus Scrambler (telegraph + cast), Anchor (terkunci), Splitter (pecah).

---

## 15. Design-locked vs Tuning

**Locked:** MIDI input; Web MIDI API zero dependency; interval-set classifier; exact match; no-2-chord-sama + no-harmonic-neighbor dihapus; ekonomi-beat; satu-fase feedback + proyektil estetika; beat clock AudioContext; setup flow; ultimate; roster + sumbu special; loss 5HP; scoring inputs; director berfase dengan sumber tukar.

**Tuning:** HP per arketipe; timer dalam beat; laju charge meter; window on-beat (ms); chord window MIDI (default 60ms); kurva ramp concurrent; panjang fase; interval Scrambler; laju spawn; bobot skor; BPM per difficulty; travel-time proyektil.

---

## 16. Progress & STATUS

- **G1-MIDI: DONE, live-verified.** MIDI konek, Bm terbaca benar, beat clock jalan, kalibrasi timing-offset dipasang (median ~179ms; adjustedOffset ~0 setelah kalibrasi).
- **G2a: DONE, live-verified.** Radial + ring, multi-enemy concurrent, targeting top-1, HP = beat. Keluhan live: full-chord exhausting + nggak kerasa musikal → jawaban di §8d.
- **G2b (special enemies: Scrambler / Anchor / Splitter): DITUNDA, BUKAN DIBATALKAN.** Ini satu-satunya sumber **triage** (keputusan prioritas). Tanpa mereka, game = "bunuh yang timernya mepet" = antre, bukan keputusan = slop. Wajib dibangun setelah G3.
- **G3: BERIKUTNYA (digabung).** Semua §8d: chord pool diatonik + director berfase (calm/build/peak = ada beat kosong = napas) + subdivision ring + note-ladder (note@off-beat, chord@on-beat). Plus loss/HP (§11) + scoring (§12).
  - Catatan risiko: G3 digabung ini **besar**. Kalau live-test gagal, sulit tahu penyebabnya yang mana. Kalau macet, pecah: G3a (diatonik + fase) live-test dulu, baru G3b (subdivision + note).
- Sisa setelah G3: **G2b (special enemies — wajib)**, G4 (ultimate), G5 (sprite).

---

## 17. Roadmap

- **G2+:** dim/aug/7th masuk spawn pool (classifier sudah bisa baca).
- **Arpeggio:** sequence noteOn → chord pattern dalam time window. Classifier yang dibangun sekarang langsung support.
- **v2 soundtrack:** instrumental sendiri (non-lirik — benar secara mekanik, vokal berantem sama fungsi beat di telinga pemain). Pindah ke song-driven perlu per-song section map; director sudah disiapkan agar sumber intensitas tinggal ditukar.

---

## 18. Standing rules untuk Claude Code

- JANGAN redesign arsitektur terkunci. JANGAN tambah runtime dependency.
- JANGAN sentuh kode di luar scope prompt saat ini. JANGAN tulis ulang test yang lulus.
- JANGAN jelaskan hal dasar; default ke aksi.
- Setelah tiap fase, append ke `progress.md`.
- Hanya minta user untuk aksi human-only (izinkan MIDI, main ke piano, nilai feel subjektif, live-test).
- Synthetic test = perlu-tapi-tidak-cukup. **Gerbang sebenarnya = live piano diverifikasi user.**
