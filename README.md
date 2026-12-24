# Webora — Website Product Demo Video Studio

Automated AI-assisted product demo video production studio built from [project.md](./project.md).

## Pipeline Workflow

`Website → Feature Analysis → Script → Storyboard → Screen Recording → Voiceover → Render (16:9 + 9:16) → QA → Export`

## Features

- **Website Analysis (Playwright):** Launches a clean isolated Chromium profile, extracts live metadata, brand colours, navigation items, interactive CTAs/forms, captures desktop & mobile screenshots, populates the 11-item Inspection Checklist (Section 4.1), and documents strictly verified features (Section 4.2).
- **Script & 6-Scene Storyboard (Section 5):** Generates Introduction, Problem, Website Overview, Main Features, How It Works, and Closing scenes grounded exclusively in verified features. Works locally out-of-the-box, with optional Gemini or OpenAI API enhancement.
- **Automated 1920×1080 Screen Recording (Section 6):** Records clean Chromium walkthrough footage with guided cursor movement, smooth scrolling, and automatic hero thumbnail capture.
- **Voiceover & Captions (Section 7):** Generates neural narration audio via free **Edge-TTS** (with optional OpenAI TTS / ElevenLabs) and exports timed `.srt` subtitles.
- **FFmpeg H.264 MP4 Rendering (Section 3 & 10):** Exports 1920×1080 landscape (`16:9`) and 1080×1920 vertical (`9:16` Reels/Shorts) at 30 FPS with H.264 video, AAC audio, and branded lower-third overlays.
- **QA Review & Deliverables (Section 9 & 10):** Interactive QA checklist across Content, Visuals, Audio, and Final Output, plus one-click downloads for all 8 deliverables.

## Getting Started

```bash
npm install
npx playwright install chromium
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) in your browser.

### Optional API Keys

Copy `.env.example` to `.env.local` if you want to enable cloud AI providers:

- `GEMINI_API_KEY` — Gemini script & storyboard generation
- `OPENAI_API_KEY` — OpenAI script generation & OpenAI TTS
- `ELEVENLABS_API_KEY` — ElevenLabs neural voiceover
