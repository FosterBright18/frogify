# Frogify

A lush, high-performance **2.5D sunlit-pond lilypad rhythm game** inspired by [`webaudio-rhythm-generator`](https://github.com/FosterBright18/webaudio-rhythm-generator) — rebuilt from the ground up with realistically shaded frogs, veined lilypads, water caustics, unlockable species, pre-downloaded starter tracks, and local YouTube audio import.

> The original `webaudio-rhythm-generator` repository is left completely untouched.

---

## Features

- **Realistic 2.5D Pond Visuals (Pre-Baked for Speed):**
  - Dual counter-scrolling sunlight caustic layers, submerged river stones, subtle drifting koi silhouettes, diagonal sunbeams, and floating pollen.
  - Organic lilypad sprites (4 variants + receptor/missed states) with radial notch cutouts, branching leaf veins, beveled undersides, meniscus rim glow, directional drop shadows, and glistening dew droplets.
  - **8 anatomically shaded frog species** with idle/crouch/leap postures, height-scaled cast shadows, blinking glass eyes, wet-skin specular highlights, and species-matched ripple/droplet accents.
- **Extreme Performance Architecture:**
  - Why **pre-baked Canvas 2D**? Zero shader-compile stutter on frame 1, tiny bundle size, universal browser compatibility, and locked **60+ FPS** because complex gradients, leaf veins, caustics, and frog anatomy are rasterized *once* into offscreen canvases rather than redrawn every frame.
  - Zero-allocation typed-array object pools (`RipplePool`, `DropletPool`, `PollenPool`).
  - Hardware-clock-synced simulation (`AudioContext.currentTime`) decoupled from rendering.
  - DPR clamping, `Auto` / `Low` / `Medium` / `High` graphics presets, and an optional FPS / frame-time sparkline overlay.
- **Upgraded Beatmap Generator (`src/audio/beatmapGenerator.ts`):**
  - Fixes the overlapping-band `prevMag` bug from `webaudio-rhythm-generator` by updating magnitudes strictly once per FFT frame across non-overlapping frequency bands.
  - Log-compressed spectral flux, adaptive moving thresholds, IOI-smoothed BPM estimation, beat-grid quantization, chord support on `Hard`, and sustained hold-pad detection.
- **8 Unlockable Frog Species (`localStorage` persisted):**
  1. *Emerald Pond Frog* — starter
  2. *Golden Poison Dart* — clear any 1 song
  3. *Mossy Bark Tree Frog* — earn Grade A or higher on 1 song
  4. *Coral Glass Frog* — hit a 25+ combo
  5. *Koi-Spotted Bullfrog* — clear 3 distinct songs
  6. *Midnight Obsidian Frog* — score 18,000+ in a single run
  7. *Sapphire Stream Frog* — earn Grade S or higher on 2 songs
  8. *Iridescent Jewel Frog* — earn A or higher on all 5 starter songs (or hit a 75 combo)
- **5 Pre-Downloaded Starter Songs (Instant Offline Play):**
  - *Sunlit Ripples* (108 BPM)
  - *Lilypad Bounce* (122 BPM)
  - *Bamboo Brook* (132 BPM)
  - *Twilight Fireflies* (96 BPM)
  - *Monsoon Sprint* (146 BPM)
  - Stored locally in `public/songs/*.wav` with precomputed `Easy` / `Normal` / `Hard` charts (`*.beatmap.json`).
- **YouTube Link Import + Local Audio Drag-and-Drop:**
  - Lightweight local Express server (`server/index.mjs`) powered by `yt-dlp` + `ffmpeg` with strict URL validation, no shell interpolation, local caching (`.cache/youtube/`), byte-range streaming, and live SSE progress updates.
  - Drag-and-drop any `.mp3`, `.wav`, `.ogg`, or `.m4a` file to play instantly in the browser with zero backend required.

> **Copyright / Personal Use Notice:** YouTube link importing is intended for personal local use only. Please respect copyright law and YouTube's terms of service.

---

## Controls

| Action | Default |
| --- | --- |
| Lanes 1–4 | `D` `F` `J` `K` (remappable in Settings), Arrow Keys, `1` `2` `3` `4`, or Tap/Click |
| Play / Pause | `Space` |
| Restart | `R` |
| Close Modal / Drawer | `Esc` |

---

## Getting Started

```bash
npm install
npm run dev:full   # starts Vite frontend (5173) + YouTube backend (3001)
```

For frontend-only offline play (starter songs + local audio drop):

```bash
npm run dev
```

### Optional: Enable YouTube Imports

Install [`yt-dlp`](https://github.com/yt-dlp/yt-dlp) and [`ffmpeg`](https://ffmpeg.org/) on your `PATH`:

- **Windows:** `winget install yt-dlp.yt-dlp Gyan.FFmpeg`
- **macOS:** `brew install yt-dlp ffmpeg`
- **Linux:** `sudo apt install ffmpeg && pip install yt-dlp`

The Song Library automatically detects whether both binaries are installed and displays clear status guidance.

---

## Scripts

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start Vite dev server (frontend only) |
| `npm run dev:full` | Start Vite + local YouTube import server together |
| `npm run server` | Start Express backend on port `3001` |
| `npm run build` | Typecheck and build production bundle to `dist/` |
| `npm start` | Serve built `dist/` and API from Express (`3001`) |
| `npm run typecheck` | Run TypeScript strict type checking |
| `npm test` | Run Vitest unit tests |
| `npm run generate:songs` | Regenerate the 5 bundled `.wav` tracks and beatmaps |

---

## Project Structure

```text
frogify/
├── public/songs/          # 5 offline .wav tracks, precomputed beatmaps, manifest.json
├── scripts/               # Starter track generator & dev-full launcher
├── server/index.mjs       # Local Express YouTube import, caching, SSE progress & range streaming
├── src/
│   ├── audio/             # AudioEngine (Web Audio clock) & upgraded BeatmapGenerator
│   ├── game/              # RhythmSimulation, FROG_CATALOG, ProgressionStore
│   ├── input/             # Remappable keyboard & pointer/touch InputManager
│   ├── render/            # AssetBaker (pre-baked sprites/caustics), ParticlePools, PondRenderer
│   ├── ui/app.ts          # Song Library, Frog Locker, Results & Settings UI controller
│   ├── styles.css         # Sunlit-pond glassmorphic styling
│   ├── types.ts           # Shared TypeScript interfaces
│   └── main.ts            # App bootstrap
└── tests/                 # Vitest suites (beatmap, simulation, progression, YouTube URL)
```
