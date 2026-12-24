import fs from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import ffmpegPath from "ffmpeg-static";
import type { DemoProject, HyperFramesQuality, SceneKey } from "../types";
import { appendLog, ensureProjectDirs, getProjectFile, saveProject } from "../store";
import { renderScriptMarkdown } from "./scriptwriter";
import { probeDurationSec } from "./media";

const execFileAsync = promisify(execFile);

interface SceneSlot {
  key: SceneKey;
  id: string;
  title: string;
  startSec: number;
  durationSec: number;
  onScreenText: string;
  voiceover: string;
  visualNotes: string[];
}

function escapeHtml(text: string): string {
  return String(text || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function escapeJsonAttr(obj: unknown): string {
  return escapeHtml(JSON.stringify(obj));
}

function sanitizeHex(color: string | undefined, fallback: string): string {
  if (!color) return fallback;
  const trimmed = color.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) return trimmed;
  if (/^#[0-9a-fA-F]{3}$/.test(trimmed)) {
    const [, r, g, b] = trimmed;
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  return fallback;
}

function cleanDisplayUrl(url: string): string {
  return url.replace(/^https?:\/\//i, "").replace(/\/+$/, "");
}

function truncate(text: string, maxLen: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= maxLen) return clean;
  return clean.slice(0, Math.max(1, maxLen - 1)).trimEnd() + "…";
}

function roundSec(n: number): number {
  return Math.max(0, Number(n.toFixed(2)));
}

function resolveFfprobePath(): string | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require("ffprobe-static") as { path?: string };
    if (mod?.path && existsSync(/*turbopackIgnore: true*/ mod.path)) {
      return mod.path;
    }
  } catch {
    // ignore
  }
  return null;
}

function resolveHyperFramesBin(): string {
  const localMjs = path.join(
    process.cwd(),
    "node_modules",
    "hyperframes",
    "bin",
    "hyperframes.mjs"
  );
  if (existsSync(/*turbopackIgnore: true*/ localMjs)) {
    return localMjs;
  }
  throw new Error(
    "HyperFrames CLI not found in node_modules/hyperframes. Run `npm install hyperframes`."
  );
}

async function runFfmpeg(args: string[]): Promise<void> {
  if (!ffmpegPath) {
    throw new Error("ffmpeg-static binary not found");
  }
  await execFileAsync(ffmpegPath, args, { maxBuffer: 1024 * 1024 * 25 });
}

async function runHyperFramesCli(
  args: string[],
  cwd: string
): Promise<{ stdout: string; stderr: string }> {
  const bin = resolveHyperFramesBin();
  const ffprobePath = resolveFfprobePath();
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    HYPERFRAMES_TELEMETRY: "0",
    ...(ffmpegPath ? { HYPERFRAMES_FFMPEG_PATH: ffmpegPath } : {}),
    ...(ffprobePath ? { HYPERFRAMES_FFPROBE_PATH: ffprobePath } : {}),
  };
  return execFileAsync(process.execPath, [bin, ...args], {
    cwd,
    env,
    maxBuffer: 1024 * 1024 * 30,
  });
}

function buildSceneSlots(project: DemoProject, totalDuration: number): SceneSlot[] {
  const order: Array<{ key: SceneKey; id: string; weight: number; fallbackTitle: string }> = [
    { key: "introduction", id: "intro", weight: 5, fallbackTitle: "Introduction" },
    { key: "problem", id: "problem", weight: 7, fallbackTitle: "The Challenge" },
    { key: "overview", id: "overview", weight: 8, fallbackTitle: "Website Overview" },
    { key: "features", id: "features", weight: 18, fallbackTitle: "Key Features" },
    { key: "how-it-works", id: "how-it-works", weight: 12, fallbackTitle: "How It Works" },
    { key: "closing", id: "closing", weight: 10, fallbackTitle: "Get Started" },
  ];

  const byKey = new Map(project.storyboard.map((s) => [s.key, s]));
  const rawWeights = order.map((item) => {
    const scene = byKey.get(item.key);
    const dur = scene ? Math.max(2, scene.endSec - scene.startSec) : item.weight;
    return dur;
  });
  const weightSum = rawWeights.reduce((a, b) => a + b, 0) || 60;

  let cursor = 0;
  return order.map((item, idx) => {
    const scene = byKey.get(item.key);
    const isLast = idx === order.length - 1;
    const dur = isLast
      ? roundSec(Math.max(2, totalDuration - cursor))
      : roundSec(Math.max(2, (rawWeights[idx] / weightSum) * totalDuration));
    const slot: SceneSlot = {
      key: item.key,
      id: item.id,
      title: scene?.title || item.fallbackTitle,
      startSec: roundSec(cursor),
      durationSec: dur,
      onScreenText: scene?.onScreenText || item.fallbackTitle,
      voiceover: scene?.voiceover || "",
      visualNotes: scene?.visualNotes || [],
    };
    cursor = roundSec(cursor + dur);
    return slot;
  });
}

function buildIntroSceneHtml(
  project: DemoProject,
  slot: SceneSlot,
  width: number,
  height: number,
  isVertical: boolean
): string {
  const siteName = truncate(project.analysis.siteName || project.name, 36);
  const tagline = truncate(
    project.userContext?.productSummary ||
      project.analysis.tagline ||
      project.analysis.description ||
      "A smarter, simpler way to get work done.",
    105
  );
  const displayUrl = truncate(cleanDisplayUrl(project.url), 48);
  const monogram = (siteName.trim()[0] || "W").toUpperCase();
  const dur = slot.durationSec;
  const exitAt = roundSec(Math.max(1.2, dur - 0.55));
  const titleSize = isVertical ? 76 : 86;
  const subSize = isVertical ? 32 : 34;

  return `<template>
  <style>
    #root {
      position: absolute;
      inset: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      font-family: 'Inter', sans-serif;
      color: #f8fafc;
      overflow: hidden;
    }
    .intro-orb-1 {
      position: absolute;
      width: ${isVertical ? 680 : 760}px;
      height: ${isVertical ? 680 : 760}px;
      border-radius: 9999px;
      background: radial-gradient(circle, var(--primaryColor) 0%, transparent 70%);
      opacity: 0.28;
      top: -180px;
      left: -140px;
    }
    .intro-orb-2 {
      position: absolute;
      width: ${isVertical ? 620 : 680}px;
      height: ${isVertical ? 620 : 680}px;
      border-radius: 9999px;
      background: radial-gradient(circle, var(--accentColor) 0%, transparent 70%);
      opacity: 0.22;
      bottom: -200px;
      right: -120px;
    }
    .intro-wrap {
      position: relative;
      z-index: 2;
      width: ${isVertical ? "84%" : "76%"};
      display: flex;
      flex-direction: column;
      align-items: center;
      text-align: center;
      gap: ${isVertical ? 28 : 24}px;
    }
    .intro-badge {
      display: inline-flex;
      align-items: center;
      gap: 10px;
      padding: 10px 22px;
      border-radius: 999px;
      border: 1px solid rgba(255, 255, 255, 0.16);
      background: rgba(15, 23, 42, 0.72);
      font-family: 'Space Mono', monospace;
      font-size: ${isVertical ? 20 : 18}px;
      letter-spacing: 0.14em;
      text-transform: uppercase;
      color: #cbd5e1;
    }
    .intro-dot {
      width: 10px;
      height: 10px;
      border-radius: 999px;
      background: var(--accentColor);
    }
    .intro-mark {
      width: ${isVertical ? 104 : 96}px;
      height: ${isVertical ? 104 : 96}px;
      border-radius: 26px;
      background: linear-gradient(135deg, var(--primaryColor), var(--accentColor));
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: ${isVertical ? 52 : 48}px;
      font-weight: 900;
      color: #ffffff;
      box-shadow: 0 24px 60px rgba(0, 0, 0, 0.45);
    }
    .intro-title {
      margin: 0;
      font-size: ${titleSize}px;
      font-weight: 900;
      line-height: 1.06;
      letter-spacing: -0.03em;
      color: #ffffff;
    }
    .intro-sub {
      margin: 0;
      max-width: ${isVertical ? "94%" : "82%"};
      font-size: ${subSize}px;
      font-weight: 400;
      line-height: 1.4;
      color: #cbd5e1;
    }
    .intro-url {
      margin-top: 8px;
      padding: 10px 22px;
      border-radius: 12px;
      background: rgba(255, 255, 255, 0.08);
      border: 1px solid rgba(255, 255, 255, 0.14);
      font-family: 'Space Mono', monospace;
      font-size: ${isVertical ? 22 : 20}px;
      color: #e2e8f0;
    }
  </style>
  <div id="root" data-composition-id="intro" data-width="${width}" data-height="${height}">
    <div id="intro-orb-1" class="intro-orb-1" data-layout-ignore></div>
    <div id="intro-orb-2" class="intro-orb-2" data-layout-ignore></div>
    <div id="intro-wrap" class="intro-wrap">
      <div id="intro-badge" class="intro-badge">
        <span class="intro-dot" data-layout-ignore></span>
        <span>Product Walkthrough</span>
      </div>
      <div id="intro-mark" class="intro-mark">${escapeHtml(monogram)}</div>
      <h1 id="intro-title" class="intro-title" data-var-text="siteName">${escapeHtml(siteName)}</h1>
      <p id="intro-sub" class="intro-sub" data-var-text="tagline">${escapeHtml(tagline)}</p>
      <div id="intro-url" class="intro-url" data-var-text="siteUrl">${escapeHtml(displayUrl)}</div>
    </div>
  </div>
  <script>
    const tl = gsap.timeline({ paused: true });
    tl.fromTo("#intro-orb-1", { scale: 0.85, opacity: 0.12 }, { scale: 1.12, opacity: 0.32, duration: ${dur}, ease: "sine.inOut" }, 0);
    tl.fromTo("#intro-orb-2", { scale: 1.1, opacity: 0.12 }, { scale: 0.9, opacity: 0.28, duration: ${dur}, ease: "sine.inOut" }, 0);
    tl.fromTo("#intro-badge", { opacity: 0, y: 20 }, { opacity: 1, y: 0, duration: 0.45, ease: "power3.out" }, 0.15);
    tl.fromTo("#intro-mark", { opacity: 0, scale: 0.72, y: 24 }, { opacity: 1, scale: 1, y: 0, duration: 0.55, ease: "back.out(1.6)" }, 0.28);
    tl.fromTo("#intro-title", { opacity: 0, y: 32 }, { opacity: 1, y: 0, duration: 0.6, ease: "power4.out" }, 0.42);
    tl.fromTo("#intro-sub", { opacity: 0, y: 24 }, { opacity: 1, y: 0, duration: 0.55, ease: "power3.out" }, 0.65);
    tl.fromTo("#intro-url", { opacity: 0, y: 18 }, { opacity: 1, y: 0, duration: 0.45, ease: "power2.out" }, 0.88);
    tl.to("#intro-wrap", { opacity: 0, y: -24, duration: 0.45, ease: "power2.in" }, ${exitAt});
    window.__timelines["intro"] = tl;
  </script>
</template>`;
}

function buildProblemSceneHtml(
  project: DemoProject,
  slot: SceneSlot,
  width: number,
  height: number,
  isVertical: boolean
): string {
  const siteName = truncate(project.analysis.siteName || project.name, 34);
  const problemText = truncate(
    project.userContext?.problemSolved ||
      slot.voiceover ||
      "Disconnected tools and clunky workflows slow teams down every day.",
    120
  );
  const dur = slot.durationSec;
  const solutionAt = roundSec(Math.min(dur * 0.52, Math.max(1.4, dur - 2.2)));
  const exitAt = roundSec(Math.max(1.5, dur - 0.5));

  return `<template>
  <style>
    #root {
      position: absolute;
      inset: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      font-family: 'Inter', sans-serif;
      color: #f8fafc;
      overflow: hidden;
    }
    .prob-glow {
      position: absolute;
      width: ${isVertical ? 760 : 900}px;
      height: ${isVertical ? 520 : 480}px;
      border-radius: 999px;
      background: radial-gradient(circle, var(--primaryColor) 0%, transparent 72%);
      opacity: 0.2;
    }
    .prob-card {
      position: relative;
      z-index: 2;
      width: ${isVertical ? "84%" : "74%"};
      padding: ${isVertical ? "56px 48px" : "60px 68px"};
      border-radius: 32px;
      background: rgba(15, 23, 42, 0.82);
      border: 1px solid rgba(255, 255, 255, 0.14);
      display: flex;
      flex-direction: column;
      gap: 26px;
      box-shadow: 0 32px 90px rgba(0, 0, 0, 0.45);
    }
    .prob-eyebrow {
      font-family: 'Space Mono', monospace;
      font-size: ${isVertical ? 22 : 20}px;
      letter-spacing: 0.16em;
      text-transform: uppercase;
      color: var(--accentColor);
    }
    .prob-headline {
      margin: 0;
      font-size: ${isVertical ? 48 : 54}px;
      font-weight: 800;
      line-height: 1.2;
      letter-spacing: -0.025em;
      color: #ffffff;
    }
    .prob-bar-track {
      width: 100%;
      height: 6px;
      border-radius: 999px;
      background: rgba(255, 255, 255, 0.12);
      overflow: hidden;
    }
    .prob-bar-fill {
      width: 100%;
      height: 100%;
      border-radius: 999px;
      background: linear-gradient(90deg, var(--primaryColor), var(--accentColor));
      transform-origin: left center;
    }
    .prob-solution {
      display: flex;
      align-items: center;
      gap: 16px;
      font-size: ${isVertical ? 28 : 30}px;
      font-weight: 600;
      color: #e2e8f0;
    }
    .prob-pill {
      padding: 8px 18px;
      border-radius: 999px;
      background: var(--primaryColor);
      color: #ffffff;
      font-size: ${isVertical ? 22 : 20}px;
      font-weight: 700;
    }
  </style>
  <div id="root" data-composition-id="problem" data-width="${width}" data-height="${height}">
    <div id="prob-glow" class="prob-glow" data-layout-ignore></div>
    <div id="prob-card" class="prob-card">
      <div id="prob-eyebrow" class="prob-eyebrow">Why It Matters</div>
      <h2 id="prob-headline" class="prob-headline">${escapeHtml(problemText)}</h2>
      <div class="prob-bar-track" data-layout-ignore>
        <div id="prob-bar" class="prob-bar-fill" data-layout-ignore></div>
      </div>
      <div id="prob-solution" class="prob-solution">
        <span class="prob-pill">Solution</span>
        <span>Built to make this effortless with ${escapeHtml(siteName)}</span>
      </div>
    </div>
  </div>
  <script>
    const tl = gsap.timeline({ paused: true });
    tl.fromTo("#prob-card", { opacity: 0, y: 36, scale: 0.96 }, { opacity: 1, y: 0, scale: 1, duration: 0.55, ease: "power3.out" }, 0.1);
    tl.fromTo("#prob-eyebrow", { opacity: 0, x: -20 }, { opacity: 1, x: 0, duration: 0.4, ease: "power2.out" }, 0.25);
    tl.fromTo("#prob-headline", { opacity: 0, y: 22 }, { opacity: 1, y: 0, duration: 0.55, ease: "power3.out" }, 0.38);
    tl.fromTo("#prob-bar", { scaleX: 0 }, { scaleX: 1, duration: ${roundSec(Math.max(1, dur * 0.45))}, ease: "power2.inOut" }, 0.5);
    tl.fromTo("#prob-solution", { opacity: 0, y: 20 }, { opacity: 1, y: 0, duration: 0.5, ease: "power3.out" }, ${solutionAt});
    tl.to("#prob-card", { opacity: 0, y: -24, duration: 0.42, ease: "power2.in" }, ${exitAt});
    window.__timelines["problem"] = tl;
  </script>
</template>`;
}

function buildMediaFrameMarkup(
  sceneId: string,
  hasRecording: boolean,
  hasHeroShot: boolean,
  mediaStartSec: number,
  durationSec: number
): string {
  if (hasRecording) {
    return `<video
      id="${sceneId}-video"
      class="stage-media"
      src="assets/recording.mp4"
      muted
      playsinline
      data-start="0"
      data-duration="${durationSec}"
      data-media-start="${roundSec(mediaStartSec)}"
    ></video>`;
  }
  if (hasHeroShot) {
    return `<img
      id="${sceneId}-img"
      class="stage-media"
      src="assets/hero.png"
      alt="Website interface"
    />`;
  }
  return `<div id="${sceneId}-fallback" class="stage-fallback">Live Website Interface</div>`;
}

function buildOverviewSceneHtml(
  project: DemoProject,
  slot: SceneSlot,
  width: number,
  height: number,
  isVertical: boolean,
  hasRecording: boolean,
  hasHeroShot: boolean
): string {
  const displayUrl = truncate(cleanDisplayUrl(project.url), 44);
  const label = truncate(slot.onScreenText || "Clean & Intuitive Interface", 42);
  const dur = slot.durationSec;
  const exitAt = roundSec(Math.max(1.5, dur - 0.45));
  const mediaMarkup = buildMediaFrameMarkup("overview", hasRecording, hasHeroShot, slot.startSec, dur);

  return `<template>
  <style>
    #root {
      position: absolute;
      inset: 0;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      font-family: 'Inter', sans-serif;
      color: #f8fafc;
      overflow: hidden;
      padding: ${isVertical ? "150px 54px 290px" : "66px 96px 132px"};
      box-sizing: border-box;
    }
    .ov-header {
      width: 100%;
      display: flex;
      align-items: center;
      justify-content: space-between;
      margin-bottom: 18px;
      z-index: 3;
    }
    .ov-chip {
      display: inline-flex;
      align-items: center;
      gap: 10px;
      padding: 10px 20px;
      border-radius: 999px;
      background: rgba(15, 23, 42, 0.88);
      border: 1px solid rgba(255, 255, 255, 0.16);
      font-size: ${isVertical ? 24 : 22}px;
      font-weight: 700;
      color: #ffffff;
    }
    .ov-chip-dot {
      width: 10px;
      height: 10px;
      border-radius: 999px;
      background: var(--accentColor);
    }
    .ov-browser {
      width: 100%;
      flex: 1;
      min-height: 0;
      border-radius: 22px;
      overflow: hidden;
      border: 1px solid rgba(255, 255, 255, 0.16);
      background: #0b1120;
      box-shadow: 0 36px 90px rgba(0, 0, 0, 0.55);
      display: flex;
      flex-direction: column;
    }
    .ov-chrome {
      height: 44px;
      padding: 0 18px;
      background: #111827;
      border-bottom: 1px solid rgba(255, 255, 255, 0.08);
      display: flex;
      align-items: center;
      gap: 14px;
      flex-shrink: 0;
    }
    .ov-dots {
      display: flex;
      gap: 8px;
    }
    .ov-dot {
      width: 11px;
      height: 11px;
      border-radius: 999px;
    }
    .ov-urlbar {
      flex: 1;
      height: 26px;
      border-radius: 8px;
      background: rgba(255, 255, 255, 0.07);
      display: flex;
      align-items: center;
      padding: 0 14px;
      font-family: 'Space Mono', monospace;
      font-size: 14px;
      color: #94a3b8;
    }
    .ov-viewport {
      position: relative;
      flex: 1;
      min-height: 0;
      overflow: hidden;
      background: #090d16;
    }
    .stage-media {
      width: 100%;
      height: 100%;
      object-fit: cover;
      display: block;
    }
    .stage-fallback {
      width: 100%;
      height: 100%;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 32px;
      font-weight: 700;
      color: #94a3b8;
    }
  </style>
  <div id="root" data-composition-id="overview" data-width="${width}" data-height="${height}">
    <div id="ov-header" class="ov-header">
      <div class="ov-chip">
        <span class="ov-chip-dot" data-layout-ignore></span>
        <span>${escapeHtml(label)}</span>
      </div>
    </div>
    <div id="ov-browser" class="ov-browser">
      <div class="ov-chrome" data-layout-ignore>
        <div class="ov-dots">
          <span class="ov-dot" style="background:#ef4444"></span>
          <span class="ov-dot" style="background:#f59e0b"></span>
          <span class="ov-dot" style="background:#10b981"></span>
        </div>
        <div class="ov-urlbar">https://${escapeHtml(displayUrl)}</div>
      </div>
      <div class="ov-viewport" data-layout-allow-overflow>
        ${mediaMarkup}
      </div>
    </div>
  </div>
  <script>
    const tl = gsap.timeline({ paused: true });
    tl.fromTo("#ov-header", { opacity: 0, y: -16 }, { opacity: 1, y: 0, duration: 0.45, ease: "power3.out" }, 0.1);
    tl.fromTo("#ov-browser", { opacity: 0, y: 28, scale: 0.94 }, { opacity: 1, y: 0, scale: 1, duration: 0.65, ease: "power3.out" }, 0.12);
    tl.fromTo(".stage-media", { scale: 1.0 }, { scale: 1.055, duration: ${roundSec(Math.max(1.5, dur - 0.6))}, ease: "sine.inOut" }, 0.4);
    tl.to("#ov-browser", { opacity: 0, scale: 0.98, duration: 0.4, ease: "power2.in" }, ${exitAt});
    tl.to("#ov-header", { opacity: 0, duration: 0.35, ease: "power2.in" }, ${exitAt});
    window.__timelines["overview"] = tl;
  </script>
</template>`;
}

function buildFeaturesSceneHtml(
  project: DemoProject,
  slot: SceneSlot,
  width: number,
  height: number,
  isVertical: boolean,
  hasRecording: boolean,
  hasHeroShot: boolean
): string {
  const dur = slot.durationSec;
  const exitAt = roundSec(Math.max(1.8, dur - 0.45));
  const verified = project.features.filter((f) => f.verified).slice(0, 3);
  const featureCards =
    verified.length > 0
      ? verified.map((f) => ({
          name: truncate(f.name, 34),
          desc: truncate(f.purpose || f.expectedResult, 76),
        }))
      : [
          { name: "Streamlined Interface", desc: "Clean navigation built for everyday speed." },
          { name: "Interactive Workflows", desc: "Verified actions that deliver clear results." },
          { name: "Built for Clarity", desc: "Everything organised in one cohesive platform." },
        ];

  const mediaMarkup = buildMediaFrameMarkup("features", hasRecording, hasHeroShot, slot.startSec, dur);
  const perCard = (dur - 1.2) / Math.max(1, featureCards.length);
  const cardTweens = featureCards
    .map((_, idx) => {
      const startAt = roundSec(0.35 + idx * perCard);
      return `tl.fromTo("#feat-card-${idx}", { opacity: 0, ${isVertical ? "y: 26" : "x: 34"} }, { opacity: 1, ${
        isVertical ? "y: 0" : "x: 0"
      }, duration: 0.5, ease: "power3.out" }, ${startAt});`;
    })
    .join("\n    ");

  const cardsHtml = featureCards
    .map(
      (card, idx) => `
      <div id="feat-card-${idx}" class="feat-card">
        <div class="feat-num">0${idx + 1}</div>
        <div class="feat-copy">
          <div class="feat-name">${escapeHtml(card.name)}</div>
          <div class="feat-desc">${escapeHtml(card.desc)}</div>
        </div>
      </div>`
    )
    .join("");

  return `<template>
  <style>
    #root {
      position: absolute;
      inset: 0;
      display: flex;
      flex-direction: ${isVertical ? "column" : "row"};
      align-items: stretch;
      gap: ${isVertical ? 28 : 34}px;
      font-family: 'Inter', sans-serif;
      color: #f8fafc;
      overflow: hidden;
      padding: ${isVertical ? "140px 54px 290px" : "68px 86px 136px"};
      box-sizing: border-box;
    }
    .feat-stage {
      flex: ${isVertical ? "1.15" : "1.55"};
      min-width: 0;
      min-height: 0;
      border-radius: 24px;
      overflow: hidden;
      border: 1px solid rgba(255, 255, 255, 0.16);
      background: #0b1120;
      box-shadow: 0 28px 80px rgba(0, 0, 0, 0.5);
      position: relative;
    }
    .stage-media {
      width: 100%;
      height: 100%;
      object-fit: cover;
      display: block;
    }
    .stage-fallback {
      width: 100%;
      height: 100%;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 28px;
      font-weight: 700;
      color: #94a3b8;
    }
    .feat-rail {
      flex: 1;
      display: flex;
      flex-direction: column;
      justify-content: center;
      gap: 18px;
      min-width: 0;
    }
    .feat-heading {
      font-family: 'Space Mono', monospace;
      font-size: ${isVertical ? 22 : 18}px;
      letter-spacing: 0.14em;
      text-transform: uppercase;
      color: var(--accentColor);
      margin-bottom: 4px;
    }
    .feat-card {
      display: flex;
      align-items: flex-start;
      gap: 18px;
      padding: ${isVertical ? "22px 24px" : "24px 26px"};
      border-radius: 20px;
      background: rgba(15, 23, 42, 0.86);
      border: 1px solid rgba(255, 255, 255, 0.13);
      box-shadow: 0 14px 40px rgba(0, 0, 0, 0.35);
    }
    .feat-num {
      width: 44px;
      height: 44px;
      border-radius: 12px;
      background: linear-gradient(135deg, var(--primaryColor), var(--accentColor));
      color: #ffffff;
      font-family: 'Space Mono', monospace;
      font-size: 18px;
      font-weight: 700;
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }
    .feat-copy {
      display: flex;
      flex-direction: column;
      gap: 6px;
      min-width: 0;
    }
    .feat-name {
      font-size: ${isVertical ? 26 : 24}px;
      font-weight: 700;
      color: #ffffff;
      line-height: 1.25;
    }
    .feat-desc {
      font-size: ${isVertical ? 20 : 18}px;
      color: #cbd5e1;
      line-height: 1.38;
    }
  </style>
  <div id="root" data-composition-id="features" data-width="${width}" data-height="${height}">
    <div id="feat-stage" class="feat-stage" data-layout-allow-overflow>
      ${mediaMarkup}
    </div>
    <div id="feat-rail" class="feat-rail">
      <div id="feat-heading" class="feat-heading">Verified Key Features</div>
      ${cardsHtml}
    </div>
  </div>
  <script>
    const tl = gsap.timeline({ paused: true });
    tl.fromTo("#feat-stage", { opacity: 0, scale: 0.95 }, { opacity: 1, scale: 1, duration: 0.55, ease: "power3.out" }, 0.08);
    tl.fromTo("#feat-heading", { opacity: 0, y: 12 }, { opacity: 1, y: 0, duration: 0.4, ease: "power2.out" }, 0.18);
    tl.fromTo(".stage-media", { scale: 1.02 }, { scale: 1.07, duration: ${roundSec(Math.max(2, dur - 0.6))}, ease: "sine.inOut" }, 0.3);
    ${cardTweens}
    tl.to("#feat-stage", { opacity: 0, duration: 0.4, ease: "power2.in" }, ${exitAt});
    tl.to("#feat-rail", { opacity: 0, duration: 0.4, ease: "power2.in" }, ${exitAt});
    window.__timelines["features"] = tl;
  </script>
</template>`;
}

function buildHowItWorksSceneHtml(
  project: DemoProject,
  slot: SceneSlot,
  width: number,
  height: number,
  isVertical: boolean,
  hasRecording: boolean,
  hasHeroShot: boolean
): string {
  const dur = slot.durationSec;
  const exitAt = roundSec(Math.max(1.5, dur - 0.45));
  const steps = [
    truncate(slot.visualNotes[0] || "Open the platform", 34),
    truncate(slot.visualNotes[1] || "Run your workflow", 34),
    truncate(slot.visualNotes[2] || "See instant results", 34),
  ];
  const mediaMarkup = buildMediaFrameMarkup("hiw", hasRecording, hasHeroShot, slot.startSec, dur);
  const stepGap = (dur - 1.2) / 3;

  return `<template>
  <style>
    #root {
      position: absolute;
      inset: 0;
      display: flex;
      flex-direction: column;
      gap: 22px;
      font-family: 'Inter', sans-serif;
      color: #f8fafc;
      overflow: hidden;
      padding: ${isVertical ? "140px 54px 290px" : "62px 96px 132px"};
      box-sizing: border-box;
    }
    .hiw-top {
      display: flex;
      flex-direction: ${isVertical ? "column" : "row"};
      gap: 14px;
      z-index: 2;
    }
    .hiw-step {
      flex: 1;
      display: flex;
      align-items: center;
      gap: 14px;
      padding: 16px 20px;
      border-radius: 16px;
      background: rgba(15, 23, 42, 0.85);
      border: 1px solid rgba(255, 255, 255, 0.14);
    }
    .hiw-badge {
      width: 34px;
      height: 34px;
      border-radius: 10px;
      background: var(--primaryColor);
      color: #ffffff;
      font-family: 'Space Mono', monospace;
      font-size: 16px;
      font-weight: 700;
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }
    .hiw-label {
      font-size: ${isVertical ? 22 : 20}px;
      font-weight: 600;
      color: #f1f5f9;
      line-height: 1.25;
    }
    .hiw-stage {
      flex: 1;
      min-height: 0;
      border-radius: 24px;
      overflow: hidden;
      border: 1px solid rgba(255, 255, 255, 0.16);
      background: #0b1120;
      box-shadow: 0 30px 80px rgba(0, 0, 0, 0.5);
    }
    .stage-media {
      width: 100%;
      height: 100%;
      object-fit: cover;
      display: block;
    }
    .stage-fallback {
      width: 100%;
      height: 100%;
      display: flex;
      align-items: center;
      justify-content: center;
      font-size: 28px;
      font-weight: 700;
      color: #94a3b8;
    }
  </style>
  <div id="root" data-composition-id="how-it-works" data-width="${width}" data-height="${height}">
    <div id="hiw-top" class="hiw-top">
      ${steps
        .map(
          (st, idx) => `
      <div id="hiw-step-${idx}" class="hiw-step">
        <div class="hiw-badge">${idx + 1}</div>
        <div class="hiw-label">${escapeHtml(st)}</div>
      </div>`
        )
        .join("")}
    </div>
    <div id="hiw-stage" class="hiw-stage" data-layout-allow-overflow>
      ${mediaMarkup}
    </div>
  </div>
  <script>
    const tl = gsap.timeline({ paused: true });
    tl.fromTo("#hiw-stage", { opacity: 0, y: 24, scale: 0.96 }, { opacity: 1, y: 0, scale: 1, duration: 0.55, ease: "power3.out" }, 0.08);
    tl.fromTo(".stage-media", { scale: 1.0 }, { scale: 1.05, duration: ${roundSec(Math.max(1.5, dur - 0.6))}, ease: "sine.inOut" }, 0.35);
    tl.fromTo("#hiw-step-0", { opacity: 0.35, y: 14 }, { opacity: 1, y: 0, duration: 0.45, ease: "power3.out" }, 0.2);
    tl.fromTo("#hiw-step-1", { opacity: 0.35, y: 14 }, { opacity: 1, y: 0, duration: 0.45, ease: "power3.out" }, ${roundSec(0.2 + stepGap)});
    tl.fromTo("#hiw-step-2", { opacity: 0.35, y: 14 }, { opacity: 1, y: 0, duration: 0.45, ease: "power3.out" }, ${roundSec(0.2 + stepGap * 2)});
    tl.to("#hiw-stage", { opacity: 0, duration: 0.4, ease: "power2.in" }, ${exitAt});
    tl.to("#hiw-top", { opacity: 0, duration: 0.4, ease: "power2.in" }, ${exitAt});
    window.__timelines["how-it-works"] = tl;
  </script>
</template>`;
}

function buildClosingSceneHtml(
  project: DemoProject,
  slot: SceneSlot,
  width: number,
  height: number,
  isVertical: boolean
): string {
  const siteName = truncate(project.analysis.siteName || project.name, 36);
  const tagline = truncate(
    project.userContext?.productSummary ||
      project.analysis.tagline ||
      "Experience the platform today.",
    96
  );
  const ctaLabel = truncate(project.userContext?.preferredCta || "Get Started Today", 32);
  const displayUrl = truncate(cleanDisplayUrl(project.url), 48);
  const dur = slot.durationSec;

  return `<template>
  <style>
    #root {
      position: absolute;
      inset: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      font-family: 'Inter', sans-serif;
      color: #f8fafc;
      overflow: hidden;
    }
    .close-glow {
      position: absolute;
      width: ${isVertical ? 820 : 980}px;
      height: ${isVertical ? 820 : 620}px;
      border-radius: 9999px;
      background: radial-gradient(circle, var(--primaryColor) 0%, transparent 70%);
      opacity: 0.32;
    }
    .close-wrap {
      position: relative;
      z-index: 2;
      width: ${isVertical ? "84%" : "74%"};
      display: flex;
      flex-direction: column;
      align-items: center;
      text-align: center;
      gap: 26px;
    }
    .close-title {
      margin: 0;
      font-size: ${isVertical ? 72 : 82}px;
      font-weight: 900;
      line-height: 1.06;
      letter-spacing: -0.03em;
      color: #ffffff;
    }
    .close-sub {
      margin: 0;
      max-width: ${isVertical ? "94%" : "82%"};
      font-size: ${isVertical ? 30 : 32}px;
      color: #cbd5e1;
      line-height: 1.38;
    }
    .close-cta {
      margin-top: 8px;
      padding: ${isVertical ? "22px 46px" : "22px 52px"};
      border-radius: 999px;
      background: linear-gradient(135deg, var(--primaryColor), var(--accentColor));
      color: #ffffff;
      font-size: ${isVertical ? 30 : 28}px;
      font-weight: 800;
      letter-spacing: -0.01em;
      box-shadow: 0 24px 60px rgba(0, 0, 0, 0.45);
    }
    .close-url {
      font-family: 'Space Mono', monospace;
      font-size: ${isVertical ? 26 : 24}px;
      color: #e2e8f0;
      padding: 10px 24px;
      border-radius: 12px;
      background: rgba(255, 255, 255, 0.08);
      border: 1px solid rgba(255, 255, 255, 0.14);
    }
  </style>
  <div id="root" data-composition-id="closing" data-width="${width}" data-height="${height}">
    <div id="close-glow" class="close-glow" data-layout-ignore></div>
    <div id="close-wrap" class="close-wrap">
      <h2 id="close-title" class="close-title" data-var-text="siteName">${escapeHtml(siteName)}</h2>
      <p id="close-sub" class="close-sub" data-var-text="tagline">${escapeHtml(tagline)}</p>
      <div id="close-cta" class="close-cta" data-var-text="ctaLabel">${escapeHtml(ctaLabel)}</div>
      <div id="close-url" class="close-url" data-var-text="siteUrl">${escapeHtml(displayUrl)}</div>
    </div>
  </div>
  <script>
    const tl = gsap.timeline({ paused: true });
    tl.fromTo("#close-glow", { scale: 0.8, opacity: 0.15 }, { scale: 1.08, opacity: 0.34, duration: ${dur}, ease: "sine.inOut" }, 0);
    tl.fromTo("#close-title", { opacity: 0, y: 28 }, { opacity: 1, y: 0, duration: 0.55, ease: "power4.out" }, 0.15);
    tl.fromTo("#close-sub", { opacity: 0, y: 22 }, { opacity: 1, y: 0, duration: 0.5, ease: "power3.out" }, 0.35);
    tl.fromTo("#close-cta", { opacity: 0, scale: 0.86, y: 18 }, { opacity: 1, scale: 1, y: 0, duration: 0.55, ease: "back.out(1.6)" }, 0.55);
    tl.fromTo("#close-url", { opacity: 0, y: 14 }, { opacity: 1, y: 0, duration: 0.45, ease: "power2.out" }, 0.78);
    window.__timelines["closing"] = tl;
  </script>
</template>`;
}

function buildCaptionsSceneHtml(
  project: DemoProject,
  totalDuration: number,
  width: number,
  height: number,
  isVertical: boolean
): string {
  const validCues = project.voiceover.cues
    .map((cue, idx) => {
      const start = roundSec(Math.max(0, cue.startSec));
      const end = roundSec(Math.min(totalDuration - 0.05, cue.endSec));
      const duration = roundSec(end - start);
      return {
        idx,
        start,
        duration,
        text: cue.text.replace(/\s+/g, " ").trim(),
      };
    })
    .filter((c) => c.duration >= 0.2 && c.text.length > 0);

  const clipsHtml = validCues
    .map(
      (c) => `
    <div id="cap-clip-${c.idx}" class="clip cap-slot" data-start="${c.start}" data-duration="${c.duration}">
      <div id="cap-pill-${c.idx}" class="cap-pill" data-layout-allow-caption-zone>${escapeHtml(c.text)}</div>
    </div>`
    )
    .join("");

  const tweensJs = validCues
    .map(
      (c) =>
        `tl.fromTo("#cap-pill-${c.idx}", { opacity: 0, y: 10 }, { opacity: 1, y: 0, duration: 0.18, ease: "power2.out" }, ${c.start});`
    )
    .join("\n    ");

  return `<template>
  <style>
    #root {
      position: absolute;
      inset: 0;
      pointer-events: none;
      font-family: 'Inter', sans-serif;
    }
    .cap-slot {
      position: absolute;
      left: ${isVertical ? "8%" : "12%"};
      right: ${isVertical ? "8%" : "12%"};
      bottom: ${isVertical ? "11%" : "5.5%"};
      display: flex;
      justify-content: center;
      align-items: flex-end;
    }
    .cap-pill {
      padding: ${isVertical ? "16px 28px" : "14px 28px"};
      border-radius: 16px;
      background: rgba(9, 13, 22, 0.88);
      border: 1px solid rgba(255, 255, 255, 0.14);
      color: #ffffff;
      font-size: ${isVertical ? 34 : 30}px;
      font-weight: 700;
      line-height: 1.32;
      text-align: center;
      box-shadow: 0 12px 32px rgba(0, 0, 0, 0.45);
    }
  </style>
  <div id="root" data-composition-id="captions" data-width="${width}" data-height="${height}">
    ${clipsHtml}
  </div>
  <script>
    const tl = gsap.timeline({ paused: true });
    ${tweensJs}
    window.__timelines["captions"] = tl;
  </script>
</template>`;
}

function buildRootIndexHtml(
  project: DemoProject,
  slots: SceneSlot[],
  totalDuration: number,
  width: number,
  height: number,
  hasCaptions: boolean,
  audioAssetRel: string | null,
  audioDurationSec: number | null
): string {
  const siteName = truncate(project.analysis.siteName || project.name, 36);
  const tagline = truncate(
    project.userContext?.productSummary ||
      project.analysis.tagline ||
      project.analysis.description ||
      "Product Walkthrough",
    105
  );
  const siteUrl = truncate(cleanDisplayUrl(project.url), 48);
  const primaryColor = sanitizeHex(project.analysis.primaryColor, "#6366f1");
  const accentColor = sanitizeHex(project.analysis.accentColor, "#22d3ee");
  const ctaLabel = truncate(project.userContext?.preferredCta || "Get Started Today", 32);

  const variables = [
    { id: "siteName", type: "string", label: "Website Name", default: siteName },
    { id: "tagline", type: "string", label: "Tagline", default: tagline },
    { id: "siteUrl", type: "string", label: "Website URL", default: siteUrl },
    { id: "ctaLabel", type: "string", label: "CTA Label", default: ctaLabel },
    { id: "primaryColor", type: "color", label: "Primary Brand Color", default: primaryColor },
    { id: "accentColor", type: "color", label: "Accent Color", default: accentColor },
  ];

  const sceneHosts = slots
    .map(
      (slot) => `      <div
        id="${slot.id}"
        data-composition-id="${slot.id}"
        data-composition-src="compositions/${slot.id}.html"
        data-start="${slot.startSec}"
        data-duration="${slot.durationSec}"
        data-track-index="1"
        data-track-kind="graphics"
        data-width="${width}"
        data-height="${height}"
        style="z-index: 2;"
      ></div>`
    )
    .join("\n");

  const captionsHost = hasCaptions
    ? `      <div
        id="captions"
        data-composition-id="captions"
        data-composition-src="compositions/captions.html"
        data-start="0"
        data-duration="${totalDuration}"
        data-track-index="2"
        data-track-kind="captions"
        data-width="${width}"
        data-height="${height}"
        style="z-index: 5;"
      ></div>`
    : "";

  const safeAudioDur = audioDurationSec
    ? roundSec(Math.min(totalDuration, audioDurationSec))
    : totalDuration;

  const audioTag = audioAssetRel
    ? `      <audio
        id="voiceover-audio"
        class="clip"
        src="${audioAssetRel}"
        data-start="0"
        data-duration="${safeAudioDur}"
        data-volume="1"
        data-track-index="3"
      ></audio>`
    : "";

  return `<!DOCTYPE html>
<html
  lang="en"
  data-composition-variables="${escapeJsonAttr(variables)}"
>
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>${escapeHtml(siteName)} — Product Demo</title>
    <style>
      :root {
        --primaryColor: ${primaryColor};
        --accentColor: ${accentColor};
      }
      html, body {
        margin: 0;
        padding: 0;
        width: 100%;
        height: 100%;
        overflow: hidden;
        background: #090d16;
      }
      #root {
        position: relative;
        width: ${width}px;
        height: ${height}px;
        overflow: hidden;
      }
      #canvas-bg {
        position: absolute;
        inset: 0;
        z-index: 0;
        background: linear-gradient(155deg, #090d16 0%, #0f172a 55%, #090d16 100%);
      }
    </style>
  </head>
  <body>
    <div
      id="root"
      data-composition-id="main"
      data-start="0"
      data-duration="${totalDuration}"
      data-width="${width}"
      data-height="${height}"
      data-fps="30"
    >
      <div id="canvas-bg" data-layout-ignore></div>
${sceneHosts}
${captionsHost}
${audioTag}
    </div>
    <script src="https://cdn.jsdelivr.net/npm/gsap@3/dist/gsap.min.js"></script>
    <script>
      window.__timelines = window.__timelines || {};
      window.__timelines["main"] = gsap.timeline({ paused: true });
    </script>
  </body>
</html>
`;
}

async function writeHyperFramesProject(params: {
  project: DemoProject;
  outDir: string;
  width: number;
  height: number;
  slots: SceneSlot[];
  totalDuration: number;
  preparedRecordingAbs: string | null;
  heroShotAbs: string | null;
  audioAbs: string | null;
  audioDur: number | null;
}): Promise<void> {
  const {
    project,
    outDir,
    width,
    height,
    slots,
    totalDuration,
    preparedRecordingAbs,
    heroShotAbs,
    audioAbs,
    audioDur,
  } = params;

  const isVertical = height > width;
  const compositionsDir = path.join(outDir, "compositions");
  const assetsDir = path.join(outDir, "assets");
  await fs.mkdir(compositionsDir, { recursive: true });
  await fs.mkdir(assetsDir, { recursive: true });

  let hasRecording = false;
  if (preparedRecordingAbs && existsSync(/*turbopackIgnore: true*/ preparedRecordingAbs)) {
    await fs.copyFile(preparedRecordingAbs, path.join(assetsDir, "recording.mp4"));
    hasRecording = true;
  }

  let hasHeroShot = false;
  if (heroShotAbs && existsSync(/*turbopackIgnore: true*/ heroShotAbs)) {
    await fs.copyFile(heroShotAbs, path.join(assetsDir, "hero.png"));
    hasHeroShot = true;
  }

  let audioAssetRel: string | null = null;
  if (audioAbs && existsSync(/*turbopackIgnore: true*/ audioAbs)) {
    const ext = path.extname(audioAbs) || ".mp3";
    const fileName = `voiceover${ext}`;
    await fs.copyFile(audioAbs, path.join(assetsDir, fileName));
    audioAssetRel = `assets/${fileName}`;
  }

  const slotMap = new Map(slots.map((s) => [s.id, s]));

  await fs.writeFile(
    path.join(compositionsDir, "intro.html"),
    buildIntroSceneHtml(project, slotMap.get("intro")!, width, height, isVertical),
    "utf-8"
  );
  await fs.writeFile(
    path.join(compositionsDir, "problem.html"),
    buildProblemSceneHtml(project, slotMap.get("problem")!, width, height, isVertical),
    "utf-8"
  );
  await fs.writeFile(
    path.join(compositionsDir, "overview.html"),
    buildOverviewSceneHtml(
      project,
      slotMap.get("overview")!,
      width,
      height,
      isVertical,
      hasRecording,
      hasHeroShot
    ),
    "utf-8"
  );
  await fs.writeFile(
    path.join(compositionsDir, "features.html"),
    buildFeaturesSceneHtml(
      project,
      slotMap.get("features")!,
      width,
      height,
      isVertical,
      hasRecording,
      hasHeroShot
    ),
    "utf-8"
  );
  await fs.writeFile(
    path.join(compositionsDir, "how-it-works.html"),
    buildHowItWorksSceneHtml(
      project,
      slotMap.get("how-it-works")!,
      width,
      height,
      isVertical,
      hasRecording,
      hasHeroShot
    ),
    "utf-8"
  );
  await fs.writeFile(
    path.join(compositionsDir, "closing.html"),
    buildClosingSceneHtml(project, slotMap.get("closing")!, width, height, isVertical),
    "utf-8"
  );

  const hasCaptions = project.voiceover.cues.some((c) => c.text.trim().length > 0);
  if (hasCaptions) {
    await fs.writeFile(
      path.join(compositionsDir, "captions.html"),
      buildCaptionsSceneHtml(project, totalDuration, width, height, isVertical),
      "utf-8"
    );
  }

  await fs.writeFile(
    path.join(outDir, "index.html"),
    buildRootIndexHtml(
      project,
      slots,
      totalDuration,
      width,
      height,
      hasCaptions,
      audioAssetRel,
      audioDur
    ),
    "utf-8"
  );
}

/**
 * Normalizes the Playwright recording into a clean, muted, frame-accurate H.264 MP4
 * of exact targetDuration so HyperFrames Chromium seeking is fast and never hits EOF.
 */
async function prepareNormalizedRecording(
  recordingAbs: string,
  outMp4Abs: string,
  recDur: number | null,
  targetDuration: number
): Promise<void> {
  const inputs: string[] = [];
  let ptsFilter = "";
  let needsLoop = true;

  if (recDur && recDur > 1) {
    const ratio = targetDuration / recDur;
    const ptsFactor = Math.max(0.45, Math.min(1.5, ratio));
    ptsFilter = `setpts=${ptsFactor.toFixed(4)}*PTS,`;
    needsLoop = recDur * ptsFactor < targetDuration - 0.25;
  }

  if (needsLoop) {
    inputs.push("-stream_loop", "-1", "-i", recordingAbs);
  } else {
    inputs.push("-i", recordingAbs);
  }

  const vf = `${ptsFilter}scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2:color=#090d16,fps=30,format=yuv420p`;

  await runFfmpeg([
    "-y",
    ...inputs,
    "-t",
    String(targetDuration),
    "-an",
    "-vf",
    vf,
    "-c:v",
    "libx264",
    "-preset",
    "veryfast",
    "-crf",
    "22",
    "-g",
    "30",
    "-movflags",
    "+faststart",
    outMp4Abs,
  ]);
}

export async function runHyperFramesRender(
  project: DemoProject,
  options?: { quality?: HyperFramesQuality }
): Promise<DemoProject> {
  await ensureProjectDirs(project.id);
  const quality: HyperFramesQuality = options?.quality || "looks";

  const hasRecording = project.recordings.length > 0;
  const recordingAbs = hasRecording
    ? getProjectFile(project.id, project.recordings[0].relativePath)
    : null;
  const heroShot = project.analysis.screenshots.find((s) => s.viewport === "desktop");
  const heroShotAbs = heroShot ? getProjectFile(project.id, heroShot.relativePath) : null;

  const hasAudio = Boolean(project.voiceover.audioPath);
  const audioAbs = hasAudio ? getProjectFile(project.id, project.voiceover.audioPath!) : null;

  const recordingExists = Boolean(recordingAbs && existsSync(/*turbopackIgnore: true*/ recordingAbs));
  const audioExists = Boolean(audioAbs && existsSync(/*turbopackIgnore: true*/ audioAbs));

  const audioDur = audioExists && audioAbs ? await probeDurationSec(audioAbs) : null;
  const recDur = recordingExists && recordingAbs ? await probeDurationSec(recordingAbs) : null;
  const storyboardDur = project.storyboard.reduce((m, s) => Math.max(m, s.endSec), 0) || 60;

  let targetDuration: number;
  if (audioDur && audioDur > 1) {
    targetDuration = roundSec(audioDur + 0.8);
  } else if (recDur && recDur > 1) {
    targetDuration = roundSec(recDur);
  } else {
    targetDuration = Math.max(15, storyboardDur);
  }

  appendLog(
    project,
    "render",
    "info",
    `Generating animated HyperFrames compositions (${targetDuration}s, quality: ${quality}) for 16:9 & 9:16...`
  );
  await saveProject(project);

  const slots = buildSceneSlots(project, targetDuration);

  const normalizedRecAbs = getProjectFile(project.id, "exports", "_hf-recording.mp4");
  let preparedRecordingAbs: string | null = null;
  if (recordingExists && recordingAbs) {
    await prepareNormalizedRecording(recordingAbs, normalizedRecAbs, recDur, targetDuration);
    preparedRecordingAbs = normalizedRecAbs;
  }

  const hf16x9RelDir = "exports/hyperframes-16x9";
  const hf9x16RelDir = "exports/hyperframes-9x16";
  const hf16x9Dir = getProjectFile(project.id, hf16x9RelDir);
  const hf9x16Dir = getProjectFile(project.id, hf9x16RelDir);

  const landscapeRel =
    project.durationPreset === "extended-120s"
      ? "exports/extended-16x9.mp4"
      : "exports/demo-16x9.mp4";
  const landscapeAbs = getProjectFile(project.id, landscapeRel);

  const verticalRel = "exports/social-9x16.mp4";
  const verticalAbs = getProjectFile(project.id, verticalRel);

  try {
    // 1. Write both 16:9 and 9:16 HyperFrames projects
    await writeHyperFramesProject({
      project,
      outDir: hf16x9Dir,
      width: 1920,
      height: 1080,
      slots,
      totalDuration: targetDuration,
      preparedRecordingAbs,
      heroShotAbs,
      audioAbs: audioExists ? audioAbs : null,
      audioDur,
    });

    await writeHyperFramesProject({
      project,
      outDir: hf9x16Dir,
      width: 1080,
      height: 1920,
      slots,
      totalDuration: targetDuration,
      preparedRecordingAbs,
      heroShotAbs,
      audioAbs: audioExists ? audioAbs : null,
      audioDur,
    });

    // 2. Validate 16:9 composition with HyperFrames lint before rendering
    try {
      await runHyperFramesCli(["lint", "--json"], hf16x9Dir);
    } catch (lintErr) {
      const lintMsg = lintErr instanceof Error ? lintErr.message : String(lintErr);
      appendLog(project, "render", "warn", `HyperFrames lint warning: ${lintMsg.slice(0, 220)}`);
    }

    // 3. Render 16:9 Landscape MP4
    appendLog(project, "render", "info", `Rendering 1920×1080 landscape MP4 with HyperFrames...`);
    await saveProject(project);
    await runHyperFramesCli(
      ["render", "--quality", quality, "-o", landscapeAbs],
      hf16x9Dir
    );

    // 4. Render 9:16 Vertical MP4
    appendLog(project, "render", "info", `Rendering 1080×1920 vertical MP4 with HyperFrames...`);
    await saveProject(project);
    await runHyperFramesCli(
      ["render", "--quality", quality, "-o", verticalAbs],
      hf9x16Dir
    );

    await fs.rm(normalizedRecAbs, { force: true }).catch(() => {});

    // 5. Ensure thumbnail & editable deliverables exist
    if (
      !project.deliverables.thumbnailPng &&
      heroShotAbs &&
      existsSync(/*turbopackIgnore: true*/ heroShotAbs)
    ) {
      const thumbRel = "exports/thumbnail.png";
      await fs.copyFile(heroShotAbs, getProjectFile(project.id, thumbRel));
      project.deliverables.thumbnailPng = thumbRel;
    }

    const mdRel = "exports/script-storyboard.md";
    await fs.writeFile(getProjectFile(project.id, mdRel), renderScriptMarkdown(project), "utf-8");

    const bundleRel = "exports/project-bundle.json";
    await fs.writeFile(
      getProjectFile(project.id, bundleRel),
      JSON.stringify(project, null, 2),
      "utf-8"
    );

    if (project.durationPreset === "extended-120s") {
      project.deliverables.extendedVideo16x9 = landscapeRel;
    } else {
      project.deliverables.mainVideo16x9 = landscapeRel;
    }
    project.deliverables.verticalVideo9x16 = verticalRel;
    project.deliverables.scriptStoryboardMd = mdRel;
    project.deliverables.projectJson = bundleRel;
    project.deliverables.hyperframes16x9Index = `${hf16x9RelDir}/index.html`;
    project.deliverables.hyperframes9x16Index = `${hf9x16RelDir}/index.html`;
    project.deliverables.renderEngine = "hyperframes";
    project.deliverables.renderedAt = new Date().toISOString();

    project.qaChecklist = project.qaChecklist.map((q) =>
      q.id === "qa-mp4" ? { ...q, checked: true } : q
    );

    appendLog(
      project,
      "render",
      "success",
      `HyperFrames rendered ${targetDuration}s animated MP4s: ${landscapeRel} (1920×1080) & ${verticalRel} (1080×1920). Editable HTML projects saved in ${hf16x9RelDir} & ${hf9x16RelDir}.`
    );

    return saveProject(project);
  } catch (err) {
    await fs.rm(normalizedRecAbs, { force: true }).catch(() => {});
    const message = err instanceof Error ? err.message : String(err);
    appendLog(project, "render", "error", `HyperFrames render failed: ${message}`);
    await saveProject(project);
    throw err;
  }
}
