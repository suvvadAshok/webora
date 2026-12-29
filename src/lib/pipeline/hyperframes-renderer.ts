import fs from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import ffmpegPath from "ffmpeg-static";
import type {
  DemoProject,
  HyperFramesQuality,
  HyperFramesRenderOptions,
  SceneKey,
  ShotcraftBgmTrack,
} from "../types";
import { appendLog, ensureProjectDirs, getProjectFile, saveProject } from "../store";
import { pickRealCtas, renderScriptMarkdown } from "./scriptwriter";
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

interface CopiedMediaManifest {
  hasRecording: boolean;
  hasHeroShot: boolean;
  hasFullPage: boolean;
  collageAssets: Array<{ rel: string; label: string; kind: "page" | "cutout" }>;
  sfxFiles: Record<string, string>;
  bgmAssetRel: string | null;
}

const SHOTCRAFT_SFX_LIST = [
  "transition-soft.mp3",
  "transition-snap.mp3",
  "swoosh-quick.mp3",
  "whoosh-fast.mp3",
  "click-camera.mp3",
  "impact-cine.mp3",
] as const;

const SHOTCRAFT_BGM_MAP: Record<Exclude<ShotcraftBgmTrack, "none">, string> = {
  "house-vibez": "house-vibez.mp3",
  "cat-walk": "cat-walk.mp3",
  "tonight-hiphop": "tonight-hiphop.mp3",
};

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
    { key: "introduction", id: "intro", weight: 7, fallbackTitle: "Introduction" },
    { key: "problem", id: "problem", weight: 7, fallbackTitle: "The Challenge" },
    { key: "overview", id: "overview", weight: 9, fallbackTitle: "Website Overview" },
    { key: "features", id: "features", weight: 16, fallbackTitle: "Key Features" },
    { key: "how-it-works", id: "how-it-works", weight: 11, fallbackTitle: "How It Works" },
    { key: "closing", id: "closing", weight: 10, fallbackTitle: "Get Started" },
  ];

  const byKey = new Map(project.storyboard.map((s) => [s.key, s]));
  const rawWeights = order.map((item) => {
    const scene = byKey.get(item.key);
    const dur = scene ? Math.max(2.5, scene.endSec - scene.startSec) : item.weight;
    return dur;
  });
  const weightSum = rawWeights.reduce((a, b) => a + b, 0) || 60;

  let cursor = 0;
  return order.map((item, idx) => {
    const scene = byKey.get(item.key);
    const isLast = idx === order.length - 1;
    const dur = isLast
      ? roundSec(Math.max(2.5, totalDuration - cursor))
      : roundSec(Math.max(2.5, (rawWeights[idx] / weightSum) * totalDuration));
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

/**
 * Scene 1 — ShotCraft Brand Open + 2.5D Hero Macro Spotlight (SceneOpen recipe)
 * - Crosshair SVG draw-on -> glyph-by-glyph letterpress wordmark with accent under-glint
 * - Monospace kicker typewriter + blinking block cursor + 1s brand hold (Rule R1)
 * - Dissolves into real 2x website page with roving spotlight -> 2.5D tilted push-in
 *   and a floating 3D page-space annotation with sweeping marker highlight (Rules Q2, Q5, C3).
 */
function buildIntroSceneHtml(
  project: DemoProject,
  slot: SceneSlot,
  width: number,
  height: number,
  isVertical: boolean,
  media: CopiedMediaManifest
): string {
  const siteName = truncate(project.analysis.siteName || project.name, 26);
  const kicker = truncate(
    (project.userContext?.tone || "PRODUCT WALKTHROUGH").toUpperCase(),
    32
  );
  const tagline = truncate(
    project.userContext?.productSummary ||
      project.analysis.tagline ||
      project.analysis.description ||
      "Built for clarity and speed.",
    82
  );
  const displayUrl = truncate(cleanDisplayUrl(project.url), 44);
  const dur = slot.durationSec;
  const hasMacro = (media.hasHeroShot || media.hasFullPage) && dur >= 4.2;
  const brandOutAt = hasMacro ? roundSec(Math.min(dur * 0.46, 2.55)) : roundSec(Math.max(1.8, dur - 0.5));
  const macroInAt = roundSec(brandOutAt + 0.12);
  const exitAt = roundSec(Math.max(1.5, dur - 0.35));

  const glyphs = Array.from(siteName);
  const glyphSpans = glyphs
    .map(
      (ch, i) =>
        `<span id="intro-ch-${i}" class="intro-glyph">${
          ch === " " ? "&nbsp;" : escapeHtml(ch)
        }<span id="intro-gl-${i}" class="intro-glint" data-layout-ignore></span></span>`
    )
    .join("");

  const glyphTweens = glyphs
    .map((_, i) => {
      const tStart = roundSec(0.24 + i * 0.032);
      const glStart = roundSec(tStart + 0.24);
      return `tl.fromTo("#intro-ch-${i}", { opacity: 0, scale: 1.48, filter: "blur(5px)" }, { opacity: 1, scale: 1, filter: "blur(0px)", duration: 0.34, ease: "power3.out" }, ${tStart});
    tl.fromTo("#intro-gl-${i}", { opacity: 0, scaleX: 0 }, { opacity: 1, scaleX: 1, duration: 0.12, ease: "power2.out" }, ${glStart});
    tl.to("#intro-gl-${i}", { opacity: 0, duration: 0.16, ease: "power2.in" }, ${roundSec(glStart + 0.12)});`;
    })
    .join("\n    ");

  const macroSrc = media.hasHeroShot ? "assets/hero.png" : "assets/home-full.png";
  const realCtas = pickRealCtas(project);
  const primaryCta = truncate(realCtas[0] || "Get Started", 28);
  const noteLine1 = truncate(siteName, 20);
  const noteLine2 = primaryCta;

  const macroHtml = hasMacro
    ? `
    <div id="intro-macro" class="intro-macro" data-layout-allow-overflow>
      <div class="macro-persp" data-layout-ignore>
        <div id="macro-plane" class="macro-plane" data-layout-allow-overflow>
          <img src="${macroSrc}" alt="Website preview" class="macro-img" />
          <div id="macro-rim" class="macro-rim" data-layout-ignore></div>
          <div id="macro-note" class="macro-note" data-layout-ignore>
            <div class="macro-note-l1">${escapeHtml(noteLine1)}</div>
            <div class="macro-note-l2-wrap">
              <span id="macro-hl" class="macro-hl"></span>
              <span class="macro-note-l2">${escapeHtml(noteLine2)}</span>
            </div>
          </div>
          <div id="macro-cta-pill" class="macro-cta-pill" data-layout-ignore>
            <span class="macro-cta-dot"></span>
            <span>${escapeHtml(primaryCta)}</span>
            <span id="macro-ripple" class="macro-ripple"></span>
          </div>
          <svg id="macro-cursor" class="macro-cursor" width="34" height="34" viewBox="0 0 28 28" fill="none" data-layout-ignore>
            <path d="M5 3L21.5 14.2L14.2 15.6L11.2 22.8L5 3Z" fill="#0f172a" stroke="#ffffff" stroke-width="2" stroke-linejoin="round"/>
          </svg>
        </div>
      </div>
      <div id="macro-spot" class="macro-spot" data-layout-ignore></div>
    </div>`
    : "";

  const clickAt = roundSec(Math.min(exitAt - 0.35, macroInAt + 1.45));
  const macroTweens = hasMacro
    ? `
    tl.to("#intro-brand", { opacity: 0, y: -32, scale: 0.9, duration: 0.32, ease: "power2.in" }, ${brandOutAt});
    tl.fromTo("#intro-macro", { opacity: 0 }, { opacity: 1, duration: 0.35, ease: "power2.out" }, ${macroInAt});
    tl.fromTo("#macro-spot", { opacity: 0, x: -240, y: -80 }, { opacity: 1, x: 0, y: 0, duration: 0.95, ease: "power2.inOut" }, ${roundSec(macroInAt + 0.05)});
    tl.fromTo(
      "#macro-plane",
      { scale: 0.92, rotateX: 0, rotateY: 0, rotateZ: 0 },
      { scale: ${isVertical ? 1.15 : 1.13}, rotateX: 7, rotateY: ${isVertical ? 10 : 18}, rotateZ: 1.5, duration: ${roundSec(Math.max(1.2, dur - macroInAt - 0.55))}, ease: "power3.inOut" },
      ${roundSec(macroInAt + 0.35)}
    );
    tl.fromTo("#macro-note", { opacity: 0, y: 24, z: 40 }, { opacity: 1, y: 0, z: 90, duration: 0.45, ease: "power3.out" }, ${roundSec(macroInAt + 0.72)});
    tl.fromTo("#macro-hl", { scaleX: 0 }, { scaleX: 1, duration: 0.38, ease: "power2.out" }, ${roundSec(macroInAt + 0.96)});
    tl.fromTo("#macro-cta-pill", { opacity: 0, scale: 0.85, y: 18 }, { opacity: 1, scale: 1, y: 0, duration: 0.42, ease: "back.out(1.6)" }, ${roundSec(macroInAt + 0.9)});
    tl.fromTo("#macro-cursor", { opacity: 0, x: 140, y: 110 }, { opacity: 1, x: 0, y: 0, duration: 0.52, ease: "power3.out" }, ${roundSec(macroInAt + 0.98)});
    tl.to("#macro-cta-pill", { scale: 0.94, duration: 0.1, ease: "power2.in" }, ${clickAt});
    tl.to("#macro-cta-pill", { scale: 1, duration: 0.18, ease: "back.out(2)" }, ${roundSec(clickAt + 0.1)});
    tl.fromTo("#macro-ripple", { scale: 0.4, opacity: 0.95 }, { scale: 3.4, opacity: 0, duration: 0.48, ease: "power2.out" }, ${clickAt});
    tl.to("#intro-macro", { opacity: 0, duration: 0.32, ease: "power2.in" }, ${exitAt});`
    : `
    tl.to("#intro-brand", { opacity: 0, y: -24, duration: 0.38, ease: "power2.in" }, ${exitAt});`;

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
      width: ${isVertical ? 680 : 820}px;
      height: ${isVertical ? 680 : 820}px;
      border-radius: 9999px;
      background: radial-gradient(circle, var(--primaryColor) 0%, transparent 68%);
      opacity: 0.24;
      top: -220px;
      left: -160px;
    }
    .intro-orb-2 {
      position: absolute;
      width: ${isVertical ? 620 : 720}px;
      height: ${isVertical ? 620 : 720}px;
      border-radius: 9999px;
      background: radial-gradient(circle, var(--accentColor) 0%, transparent 68%);
      opacity: 0.18;
      bottom: -220px;
      right: -140px;
    }
    .intro-brand {
      position: relative;
      z-index: 4;
      width: ${isVertical ? "88%" : "82%"};
      display: flex;
      flex-direction: column;
      align-items: center;
      text-align: center;
      gap: 22px;
    }
    .intro-crosshair {
      display: block;
      margin-bottom: 4px;
    }
    .intro-wordmark {
      margin: 0;
      font-size: ${isVertical ? 76 : 104}px;
      font-weight: 800;
      line-height: 1.04;
      letter-spacing: -0.03em;
      color: #ffffff;
      display: inline-flex;
      flex-wrap: wrap;
      justify-content: center;
      align-items: flex-end;
    }
    .intro-glyph {
      position: relative;
      display: inline-block;
      transform-origin: center bottom;
    }
    .intro-glint {
      position: absolute;
      left: 0;
      right: 0;
      bottom: -6px;
      height: 3px;
      border-radius: 2px;
      background: var(--accentColor);
      transform-origin: center center;
    }
    .intro-kicker {
      display: inline-flex;
      align-items: center;
      gap: 10px;
      font-family: 'Space Mono', monospace;
      font-size: ${isVertical ? 24 : 22}px;
      letter-spacing: 0.16em;
      text-transform: uppercase;
      color: #cbd5e1;
      margin-top: 6px;
    }
    .intro-cursor {
      display: inline-block;
      width: 12px;
      height: 22px;
      background: var(--accentColor);
    }
    .intro-sub {
      margin: 0;
      max-width: ${isVertical ? "92%" : "72%"};
      font-size: ${isVertical ? 32 : 30}px;
      line-height: 1.38;
      color: #cbd5e1;
    }
    .intro-url {
      padding: 8px 20px;
      border-radius: 999px;
      background: rgba(255, 255, 255, 0.07);
      border: 1px solid rgba(255, 255, 255, 0.14);
      font-family: 'Space Mono', monospace;
      font-size: ${isVertical ? 22 : 20}px;
      color: #e2e8f0;
    }
    /* ShotCraft 2.5D Hero Macro Stage */
    .intro-macro {
      position: absolute;
      inset: 0;
      z-index: 3;
      display: flex;
      align-items: center;
      justify-content: center;
      opacity: 0;
      overflow: hidden;
    }
    .macro-persp {
      width: ${isVertical ? "92%" : "82%"};
      aspect-ratio: 16 / 9;
      perspective: 1350px;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    .macro-plane {
      position: relative;
      width: 100%;
      height: 100%;
      border-radius: 22px;
      overflow: visible;
      transform-style: preserve-3d;
      box-shadow: 0 42px 110px rgba(0, 0, 0, 0.65), 0 0 0 1px rgba(255, 255, 255, 0.16);
    }
    .macro-img {
      width: 100%;
      height: 100%;
      object-fit: cover;
      object-position: top center;
      border-radius: 22px;
      display: block;
    }
    .macro-rim {
      position: absolute;
      inset: 0;
      border-radius: 22px;
      box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.45);
      pointer-events: none;
    }
    .macro-note {
      position: absolute;
      left: ${isVertical ? "28px" : "44px"};
      bottom: ${isVertical ? "28px" : "46px"};
      padding: 20px 26px;
      border-radius: 18px;
      background: rgba(9, 13, 22, 0.9);
      border: 1px solid rgba(255, 255, 255, 0.18);
      box-shadow: 0 26px 60px rgba(0, 0, 0, 0.55);
      transform: translateZ(80px);
    }
    .macro-note-l1 {
      font-size: ${isVertical ? 32 : 34}px;
      font-weight: 800;
      color: #ffffff;
      line-height: 1.15;
    }
    .macro-note-l2-wrap {
      position: relative;
      display: inline-block;
      margin-top: 6px;
    }
    .macro-hl {
      position: absolute;
      left: -6px;
      right: -6px;
      top: 10%;
      bottom: 4%;
      border-radius: 6px;
      background: var(--primaryColor);
      opacity: 0.42;
      transform-origin: left center;
    }
    .macro-note-l2 {
      position: relative;
      font-size: ${isVertical ? 28 : 30}px;
      font-style: italic;
      font-weight: 700;
      color: #f8fafc;
    }
    .macro-spot {
      position: absolute;
      inset: -10%;
      background: radial-gradient(620px 440px at 54% 48%, rgba(255, 255, 255, 0.14), rgba(9, 13, 22, 0.08) 48%, rgba(9, 13, 22, 0.62) 100%);
      pointer-events: none;
    }
    .macro-cta-pill {
      position: absolute;
      right: ${isVertical ? "26px" : "44px"};
      bottom: ${isVertical ? "28px" : "46px"};
      display: inline-flex;
      align-items: center;
      gap: 12px;
      padding: 16px 28px;
      border-radius: 999px;
      background: linear-gradient(135deg, var(--primaryColor), var(--accentColor));
      color: #ffffff;
      font-size: ${isVertical ? 24 : 26}px;
      font-weight: 800;
      box-shadow: 0 22px 54px rgba(0, 0, 0, 0.55), 0 0 0 2px rgba(255, 255, 255, 0.25);
      transform: translateZ(95px);
    }
    .macro-cta-dot {
      width: 10px;
      height: 10px;
      border-radius: 999px;
      background: #ffffff;
    }
    .macro-ripple {
      position: absolute;
      left: 50%;
      top: 50%;
      width: 24px;
      height: 24px;
      margin: -12px 0 0 -12px;
      border-radius: 999px;
      border: 3px solid #ffffff;
      opacity: 0;
      pointer-events: none;
    }
    .macro-cursor {
      position: absolute;
      right: ${isVertical ? "48px" : "68px"};
      bottom: ${isVertical ? "20px" : "36px"};
      transform: translateZ(120px);
      filter: drop-shadow(0 6px 12px rgba(0, 0, 0, 0.45));
      pointer-events: none;
    }
  </style>
  <div id="root" data-composition-id="intro" data-width="${width}" data-height="${height}">
    <div id="intro-orb-1" class="intro-orb-1" data-layout-ignore></div>
    <div id="intro-orb-2" class="intro-orb-2" data-layout-ignore></div>
    <div id="intro-brand" class="intro-brand">
      <svg id="intro-cross" class="intro-crosshair" width="54" height="54" viewBox="0 0 64 64" data-layout-ignore>
        <line id="cross-v" x1="32" y1="4" x2="32" y2="60" stroke="var(--accentColor)" stroke-width="5" stroke-linecap="round" stroke-dasharray="60" stroke-dashoffset="60" />
        <line id="cross-h" x1="4" y1="32" x2="60" y2="32" stroke="var(--accentColor)" stroke-width="5" stroke-linecap="round" stroke-dasharray="60" stroke-dashoffset="60" />
      </svg>
      <h1 id="intro-title" class="intro-wordmark">${glyphSpans}</h1>
      <div id="intro-kicker" class="intro-kicker">
        <span>${escapeHtml(kicker)}</span>
        <span id="intro-cursor" class="intro-cursor" data-layout-ignore></span>
      </div>
      <p id="intro-sub" class="intro-sub" data-var-text="tagline">${escapeHtml(tagline)}</p>
      <div id="intro-url" class="intro-url" data-var-text="siteUrl">${escapeHtml(displayUrl)}</div>
    </div>
    ${macroHtml}
  </div>
  <script>
    const tl = gsap.timeline({ paused: true });
    tl.fromTo("#intro-orb-1", { scale: 0.85, opacity: 0.12 }, { scale: 1.12, opacity: 0.28, duration: ${dur}, ease: "sine.inOut" }, 0);
    tl.fromTo("#intro-orb-2", { scale: 1.1, opacity: 0.1 }, { scale: 0.9, opacity: 0.22, duration: ${dur}, ease: "sine.inOut" }, 0);
    tl.to("#cross-v", { strokeDashoffset: 0, duration: 0.28, ease: "power3.out" }, 0.04);
    tl.to("#cross-h", { strokeDashoffset: 0, duration: 0.28, ease: "power3.out" }, 0.16);
    tl.to("#intro-cross", { opacity: 0, scale: 0.7, duration: 0.3, ease: "power2.in" }, 0.82);
    ${glyphTweens}
    tl.fromTo("#intro-kicker", { opacity: 0, y: 12 }, { opacity: 1, y: 0, duration: 0.38, ease: "power3.out" }, 0.72);
    tl.fromTo("#intro-sub", { opacity: 0, y: 18 }, { opacity: 1, y: 0, duration: 0.45, ease: "power3.out" }, 0.92);
    tl.fromTo("#intro-url", { opacity: 0, y: 14 }, { opacity: 1, y: 0, duration: 0.4, ease: "power2.out" }, 1.1);
    ${macroTweens}
    window.__timelines["intro"] = tl;
  </script>
</template>`;
}

/**
 * Scene 2 — ShotCraft Editorial Kinetic Title Card (PaperTitleCard recipe, Rules R1, Q11, C2)
 * Word-by-word kinetic reveal with italic accent highlight + mobile-legible >=56px headline.
 */
function buildProblemSceneHtml(
  project: DemoProject,
  slot: SceneSlot,
  width: number,
  height: number,
  isVertical: boolean
): string {
  const siteName = truncate(project.analysis.siteName || project.name, 30);
  const rawProblem = truncate(
    project.userContext?.problemSolved ||
      slot.voiceover ||
      "Disconnected tools and slow workflows hold teams back every day.",
    96
  );
  const words = rawProblem.split(/\s+/).filter(Boolean).slice(0, 14);
  // Highlight 2 impactful words near the middle/end for editorial rhythm
  const accentIndices = new Set<number>([
    Math.min(words.length - 1, Math.max(1, Math.floor(words.length * 0.35))),
    Math.max(0, words.length - 2),
  ]);

  const dur = slot.durationSec;
  const solutionAt = roundSec(Math.min(dur * 0.56, Math.max(1.5, dur - 2.0)));
  const exitAt = roundSec(Math.max(1.6, dur - 0.42));

  const wordsHtml = words
    .map((w, i) => {
      const isAccent = accentIndices.has(i);
      return `<span id="pw-${i}" class="prob-word ${isAccent ? "prob-accent" : ""}">${escapeHtml(
        w
      )}</span>`;
    })
    .join(" ");

  const wordTweens = words
    .map((_, i) => {
      // Accelerating non-uniform stagger (Rule R2)
      const startAt = roundSec(0.22 + i * Math.max(0.055, 0.095 - i * 0.003));
      return `tl.fromTo("#pw-${i}", { opacity: 0, y: 26, filter: "blur(4px)" }, { opacity: 1, y: 0, filter: "blur(0px)", duration: 0.36, ease: "power3.out" }, ${startAt});`;
    })
    .join("\n    ");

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
      width: ${isVertical ? 820 : 1040}px;
      height: ${isVertical ? 540 : 520}px;
      border-radius: 999px;
      background: radial-gradient(circle, var(--primaryColor) 0%, transparent 72%);
      opacity: 0.22;
    }
    .prob-stage {
      position: relative;
      z-index: 2;
      width: ${isVertical ? "86%" : "78%"};
      padding: ${isVertical ? "56px 46px" : "62px 72px"};
      border-radius: 32px;
      background: rgba(12, 18, 34, 0.86);
      border: 1px solid rgba(255, 255, 255, 0.14);
      display: flex;
      flex-direction: column;
      gap: 28px;
      box-shadow: 0 36px 100px rgba(0, 0, 0, 0.5);
    }
    .prob-eyebrow {
      font-family: 'Space Mono', monospace;
      font-size: ${isVertical ? 24 : 22}px;
      letter-spacing: 0.16em;
      text-transform: uppercase;
      color: var(--accentColor);
    }
    .prob-headline {
      margin: 0;
      font-size: ${isVertical ? 56 : 62}px;
      font-weight: 800;
      line-height: 1.18;
      letter-spacing: -0.025em;
      color: #ffffff;
      display: flex;
      flex-wrap: wrap;
      column-gap: 16px;
      row-gap: 8px;
    }
    .prob-word {
      display: inline-block;
    }
    .prob-accent {
      font-style: italic;
      color: var(--accentColor);
    }
    .prob-rule-track {
      width: 100%;
      height: 5px;
      border-radius: 999px;
      background: rgba(255, 255, 255, 0.12);
      overflow: hidden;
    }
    .prob-rule-fill {
      width: 100%;
      height: 100%;
      border-radius: 999px;
      background: linear-gradient(90deg, var(--primaryColor), var(--accentColor));
      transform-origin: left center;
    }
    .prob-solution {
      display: flex;
      align-items: center;
      gap: 18px;
      font-size: ${isVertical ? 32 : 34}px;
      font-weight: 600;
      color: #e2e8f0;
      line-height: 1.3;
    }
    .prob-pill {
      padding: 8px 20px;
      border-radius: 999px;
      background: var(--primaryColor);
      color: #ffffff;
      font-size: ${isVertical ? 24 : 22}px;
      font-weight: 700;
      flex-shrink: 0;
    }
  </style>
  <div id="root" data-composition-id="problem" data-width="${width}" data-height="${height}">
    <div id="prob-glow" class="prob-glow" data-layout-ignore></div>
    <div id="prob-stage" class="prob-stage">
      <div id="prob-eyebrow" class="prob-eyebrow">Why It Matters</div>
      <h2 id="prob-headline" class="prob-headline">${wordsHtml}</h2>
      <div class="prob-rule-track" data-layout-ignore>
        <div id="prob-bar" class="prob-rule-fill" data-layout-ignore></div>
      </div>
      <div id="prob-solution" class="prob-solution">
        <span class="prob-pill">Solution</span>
        <span>${escapeHtml(siteName)} brings it together effortlessly</span>
      </div>
    </div>
  </div>
  <script>
    const tl = gsap.timeline({ paused: true });
    tl.fromTo("#prob-stage", { opacity: 0, y: 34, scale: 0.96 }, { opacity: 1, y: 0, scale: 1, duration: 0.5, ease: "power3.out" }, 0.06);
    tl.fromTo("#prob-eyebrow", { opacity: 0, x: -18 }, { opacity: 1, x: 0, duration: 0.36, ease: "power2.out" }, 0.14);
    ${wordTweens}
    tl.fromTo("#prob-bar", { scaleX: 0 }, { scaleX: 1, duration: ${roundSec(Math.max(1, dur * 0.42))}, ease: "power2.inOut" }, 0.45);
    tl.fromTo("#prob-solution", { opacity: 0, y: 20 }, { opacity: 1, y: 0, duration: 0.48, ease: "power3.out" }, ${solutionAt});
    tl.to("#prob-stage", { opacity: 0, y: -22, duration: 0.38, ease: "power2.in" }, ${exitAt});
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

/**
 * Scene 3 — ShotCraft 2.5D Multi-Section Tour + Animated Section & CTA Callouts
 * Pans/cycles through real captured sections inside a 2.5D tilted macOS browser,
 * illuminating each important section's headline, explanation, and CTA pill in sequence.
 */
function buildOverviewSceneHtml(
  project: DemoProject,
  slot: SceneSlot,
  width: number,
  height: number,
  isVertical: boolean,
  media: CopiedMediaManifest
): string {
  const displayUrl = truncate(cleanDisplayUrl(project.url), 44);
  const label = truncate(slot.onScreenText || "Key Sections & Navigation", 42);
  const dur = slot.durationSec;
  const settleAt = roundSec(Math.min(1.3, dur * 0.28));
  const exitAt = roundSec(Math.max(1.5, dur - 0.42));
  const mediaMarkup = buildMediaFrameMarkup(
    "overview",
    media.hasRecording,
    media.hasHeroShot,
    slot.startSec,
    dur
  );

  const realCtas = pickRealCtas(project);
  const sectionsSource =
    (project.analysis.importantSections || []).length > 0
      ? project.analysis.importantSections!.slice(0, 3).map((s) => ({
          heading: truncate(s.heading, 34),
          summary: truncate(s.summary, 78),
          cta: truncate(s.ctaLabel || realCtas[0] || "Explore", 24),
          page: s.pagePath || "/",
        }))
      : (project.analysis.pages || []).slice(0, 3).map((p, idx) => ({
          heading: truncate(p.h1 || p.title, 34),
          summary: truncate(p.summary || "Explore this dedicated section directly.", 78),
          cta: truncate(realCtas[idx] || realCtas[0] || "Explore", 24),
          page: p.path || "/",
        }));

  const tourItems =
    sectionsSource.length > 0
      ? sectionsSource
      : [
          {
            heading: truncate(project.analysis.siteName || project.name, 34),
            summary: truncate(project.analysis.tagline || "Clear navigation and live workflows.", 78),
            cta: truncate(realCtas[0] || "Get Started", 24),
            page: "/",
          },
        ];

  const ctaBarHtml = realCtas
    .slice(0, 3)
    .map(
      (cta, i) =>
        `<span id="ov-cta-${i}" class="ov-cta-chip">${escapeHtml(truncate(cta, 22))}</span>`
    )
    .join("");

  const perItem = Math.max(1.4, (dur - 0.9) / tourItems.length);
  const calloutCardsHtml = tourItems
    .map(
      (item, i) => `
      <div id="ov-sec-${i}" class="ov-sec-card" data-layout-ignore>
        <div class="ov-sec-meta">
          <span class="ov-sec-idx">SECTION 0${i + 1}</span>
          <span class="ov-sec-path">${escapeHtml(item.page)}</span>
        </div>
        <div class="ov-sec-title">${escapeHtml(item.heading)}</div>
        <div class="ov-sec-desc">${escapeHtml(item.summary)}</div>
        <div class="ov-sec-cta">
          <span class="ov-sec-cta-dot"></span>
          <span>${escapeHtml(item.cta)}</span>
        </div>
      </div>`
    )
    .join("");

  const calloutTweens = tourItems
    .map((_, i) => {
      const startAt = roundSec(0.45 + i * perItem);
      const endAt = roundSec(Math.min(exitAt - 0.12, startAt + perItem - 0.22));
      return `tl.fromTo("#ov-sec-${i}", { opacity: 0, y: 26, scale: 0.94 }, { opacity: 1, y: 0, scale: 1, duration: 0.42, ease: "back.out(1.3)" }, ${startAt});
    tl.to("#ov-cta-${i % Math.max(1, Math.min(3, realCtas.length))}", { backgroundColor: "var(--primaryColor)", color: "#ffffff", scale: 1.06, duration: 0.3, ease: "power2.out" }, ${startAt});
    ${
      i < tourItems.length - 1
        ? `tl.to("#ov-sec-${i}", { opacity: 0, y: -18, duration: 0.28, ease: "power2.in" }, ${endAt});`
        : ""
    }`;
    })
    .join("\n    ");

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
      padding: ${isVertical ? "142px 44px 280px" : "52px 84px 128px"};
      box-sizing: border-box;
    }
    .ov-header {
      width: 100%;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      margin-bottom: 16px;
      z-index: 4;
    }
    .ov-chip {
      display: inline-flex;
      align-items: center;
      gap: 12px;
      padding: 10px 22px;
      border-radius: 999px;
      background: rgba(15, 23, 42, 0.92);
      border: 1px solid rgba(255, 255, 255, 0.16);
      font-size: ${isVertical ? 26 : 23}px;
      font-weight: 700;
      color: #ffffff;
    }
    .ov-chip-dot {
      width: 11px;
      height: 11px;
      border-radius: 999px;
      background: var(--accentColor);
    }
    .ov-cta-bar {
      display: flex;
      align-items: center;
      gap: 10px;
    }
    .ov-cta-chip {
      padding: 8px 16px;
      border-radius: 999px;
      background: rgba(255, 255, 255, 0.08);
      border: 1px solid rgba(255, 255, 255, 0.16);
      font-size: ${isVertical ? 19 : 17}px;
      font-weight: 700;
      color: #cbd5e1;
    }
    .ov-persp {
      width: 100%;
      flex: 1;
      min-height: 0;
      perspective: 1550px;
      display: flex;
    }
    .ov-browser {
      width: 100%;
      height: 100%;
      border-radius: 22px;
      overflow: hidden;
      border: 1px solid rgba(255, 255, 255, 0.18);
      background: #0b1120;
      box-shadow: 0 42px 100px rgba(0, 0, 0, 0.6), inset 0 1px 0 rgba(255, 255, 255, 0.2);
      display: flex;
      flex-direction: column;
      transform-style: preserve-3d;
    }
    .ov-chrome {
      height: 46px;
      padding: 0 18px;
      background: linear-gradient(180deg, #172033 0%, #0f172a 100%);
      border-bottom: 1px solid rgba(255, 255, 255, 0.09);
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
      width: 12px;
      height: 12px;
      border-radius: 999px;
    }
    .ov-urlbar {
      flex: 1;
      height: 28px;
      border-radius: 8px;
      background: rgba(255, 255, 255, 0.08);
      display: flex;
      align-items: center;
      padding: 0 14px;
      font-family: 'Space Mono', monospace;
      font-size: 16px;
      color: #cbd5e1;
    }
    .ov-viewport {
      position: relative;
      flex: 1;
      min-height: 0;
      overflow: hidden;
      background: #090d16;
    }
    .ov-dof {
      position: absolute;
      left: 0;
      right: 0;
      top: 0;
      height: 180px;
      backdrop-filter: blur(5px);
      -webkit-backdrop-filter: blur(5px);
      mask-image: linear-gradient(to bottom, rgba(0, 0, 0, 0.9) 0%, rgba(0, 0, 0, 0) 100%);
      -webkit-mask-image: linear-gradient(to bottom, rgba(0, 0, 0, 0.9) 0%, rgba(0, 0, 0, 0) 100%);
      pointer-events: none;
      z-index: 3;
    }
    .ov-sec-card {
      position: absolute;
      right: ${isVertical ? "22px" : "34px"};
      bottom: ${isVertical ? "22px" : "32px"};
      width: ${isVertical ? "86%" : "490px"};
      padding: 22px 26px;
      border-radius: 20px;
      background: rgba(9, 13, 22, 0.92);
      border: 1px solid rgba(255, 255, 255, 0.18);
      box-shadow: 0 28px 70px rgba(0, 0, 0, 0.65);
      display: flex;
      flex-direction: column;
      gap: 8px;
      opacity: 0;
      z-index: 5;
    }
    .ov-sec-meta {
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-family: 'Space Mono', monospace;
      font-size: 15px;
      letter-spacing: 0.12em;
      color: var(--accentColor);
    }
    .ov-sec-path {
      color: #94a3b8;
    }
    .ov-sec-title {
      font-size: ${isVertical ? 28 : 26}px;
      font-weight: 800;
      color: #ffffff;
      line-height: 1.2;
    }
    .ov-sec-desc {
      font-size: ${isVertical ? 21 : 19}px;
      color: #cbd5e1;
      line-height: 1.35;
    }
    .ov-sec-cta {
      margin-top: 6px;
      align-self: flex-start;
      display: inline-flex;
      align-items: center;
      gap: 8px;
      padding: 8px 18px;
      border-radius: 999px;
      background: linear-gradient(135deg, var(--primaryColor), var(--accentColor));
      color: #ffffff;
      font-size: 18px;
      font-weight: 700;
    }
    .ov-sec-cta-dot {
      width: 8px;
      height: 8px;
      border-radius: 999px;
      background: #ffffff;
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
      <div class="ov-cta-bar" data-layout-ignore>${ctaBarHtml}</div>
    </div>
    <div class="ov-persp">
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
          <div id="ov-dof" class="ov-dof" data-layout-ignore></div>
          ${calloutCardsHtml}
        </div>
      </div>
    </div>
  </div>
  <script>
    const tl = gsap.timeline({ paused: true });
    tl.fromTo("#ov-header", { opacity: 0, y: -14 }, { opacity: 1, y: 0, duration: 0.42, ease: "power3.out" }, 0.08);
    tl.fromTo(
      "#ov-browser",
      { opacity: 0, y: 36, scale: 0.91, rotateX: 9, rotateY: ${isVertical ? -6 : -11} },
      { opacity: 1, y: 0, scale: 1, rotateX: 0, rotateY: 0, duration: ${settleAt}, ease: "power3.out" },
      0.08
    );
    tl.fromTo("#ov-dof", { opacity: 0.9 }, { opacity: 0, duration: ${settleAt}, ease: "power2.out" }, 0.15);
    tl.fromTo(".stage-media", { scale: 1.0, yPercent: 0 }, { scale: 1.07, yPercent: -2.5, duration: ${roundSec(Math.max(1.5, dur - 0.55))}, ease: "sine.inOut" }, 0.35);
    ${calloutTweens}
    tl.to("#ov-browser", { opacity: 0, scale: 0.985, duration: 0.36, ease: "power2.in" }, ${exitAt});
    tl.to("#ov-header", { opacity: 0, duration: 0.32, ease: "power2.in" }, ${exitAt});
    window.__timelines["overview"] = tl;
  </script>
</template>`;
}

/**
 * Scene 4 — ShotCraft Interactive Section-by-Section Deep Dive + Stage Switching
 * - Syncs left stage preview layers (real page/cutout screenshots) with each feature card
 * - Cards illuminate actively one by one with page path + section CTA pill
 * - Single clipped SVG perimeter beam scan around the hero stage (Rule Q4).
 */
function buildFeaturesSceneHtml(
  project: DemoProject,
  slot: SceneSlot,
  width: number,
  height: number,
  isVertical: boolean,
  media: CopiedMediaManifest
): string {
  const dur = slot.durationSec;
  const exitAt = roundSec(Math.max(1.8, dur - 0.42));
  const realCtas = pickRealCtas(project);
  const importantSections = project.analysis.importantSections || [];
  const verified = project.features.filter((f) => f.verified).slice(0, 3);

  const featureCards =
    importantSections.length >= 2
      ? importantSections.slice(0, 3).map((s, idx) => ({
          name: truncate(s.heading, 34),
          desc: truncate(s.summary, 76),
          page: s.pagePath || "/",
          cta: truncate(s.ctaLabel || realCtas[idx] || realCtas[0] || "Explore", 24),
          thumb: media.collageAssets[idx]?.rel,
        }))
      : verified.length > 0
      ? verified.map((f, idx) => ({
          name: truncate(f.name, 34),
          desc: truncate(f.purpose || f.expectedResult, 76),
          page: f.pagePath || "/",
          cta: truncate(realCtas[idx] || realCtas[0] || "Explore", 24),
          thumb: media.collageAssets[idx]?.rel,
        }))
      : [
          { name: "Streamlined Interface", desc: "Clean navigation built for everyday speed.", page: "/", cta: realCtas[0] || "Explore", thumb: media.collageAssets[0]?.rel },
          { name: "Interactive Workflows", desc: "Verified actions that deliver clear results.", page: "/", cta: realCtas[1] || realCtas[0] || "Explore", thumb: media.collageAssets[1]?.rel },
          { name: "Built for Clarity", desc: "Everything organised in one cohesive platform.", page: "/", cta: realCtas[0] || "Get Started", thumb: media.collageAssets[2]?.rel },
        ];

  const mediaMarkup = buildMediaFrameMarkup(
    "features",
    media.hasRecording,
    media.hasHeroShot,
    slot.startSec,
    dur
  );

  // Real page/cutout stage overlay layers that sweep in as each section card becomes active
  const stageOverlaysHtml = featureCards
    .map((card, idx) =>
      card.thumb
        ? `<div id="feat-layer-${idx}" class="feat-stage-layer" data-layout-ignore>
            <img src="${card.thumb}" alt="" class="feat-layer-img" />
            <div class="feat-layer-badge">
              <span>${escapeHtml(card.page)}</span>
              <span class="feat-layer-cta">${escapeHtml(card.cta)}</span>
            </div>
          </div>`
        : ""
    )
    .join("");

  const perCard = Math.max(1.5, (dur - 1.2) / Math.max(1, featureCards.length));
  const cardStarts = featureCards.map((_, idx) => roundSec(0.32 + idx * perCard));

  const cardTweens = featureCards
    .map((card, idx) => {
      const startAt = cardStarts[idx];
      const dimPrev =
        idx > 0
          ? `tl.to("#feat-card-${idx - 1}", { opacity: 0.62, scale: 0.98, borderColor: "rgba(255,255,255,0.12)", duration: 0.32, ease: "power2.out" }, ${startAt});`
          : "";
      const stageLayerTween = card.thumb
        ? `tl.fromTo("#feat-layer-${idx}", { opacity: 0, x: 40, scale: 1.04 }, { opacity: 1, x: 0, scale: 1, duration: 0.5, ease: "power3.out" }, ${roundSec(startAt + 0.08)});
    ${
      idx > 0
        ? `tl.to("#feat-layer-${idx - 1}", { opacity: 0, duration: 0.35, ease: "power2.in" }, ${roundSec(startAt + 0.05)});`
        : ""
    }`
        : "";
      return `${dimPrev}
    tl.fromTo("#feat-card-${idx}", { opacity: 0, ${
        isVertical ? "y: 34" : "x: 46"
      }, scale: 0.94 }, { opacity: 1, ${
        isVertical ? "y: 0" : "x: 0"
      }, scale: 1.01, borderColor: "var(--accentColor)", duration: 0.48, ease: "back.out(1.25)" }, ${startAt});
    ${stageLayerTween}`;
    })
    .join("\n    ");

  const cardsHtml = featureCards
    .map(
      (card, idx) => `
      <div id="feat-card-${idx}" class="feat-card">
        <div class="feat-num">0${idx + 1}</div>
        <div class="feat-copy">
          <div class="feat-top-row">
            <span class="feat-name">${escapeHtml(card.name)}</span>
          </div>
          <div class="feat-desc">${escapeHtml(card.desc)}</div>
          <div class="feat-meta-row">
            <span class="feat-page-tag">${escapeHtml(card.page)}</span>
            <span class="feat-cta-tag">${escapeHtml(card.cta)}</span>
          </div>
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
      gap: ${isVertical ? 24 : 32}px;
      font-family: 'Inter', sans-serif;
      color: #f8fafc;
      overflow: hidden;
      padding: ${isVertical ? "136px 44px 280px" : "60px 80px 132px"};
      box-sizing: border-box;
    }
    .feat-stage {
      flex: ${isVertical ? "1.15" : "1.45"};
      min-width: 0;
      min-height: 0;
      border-radius: 24px;
      overflow: hidden;
      border: 1px solid rgba(255, 255, 255, 0.16);
      background: #0b1120;
      box-shadow: 0 32px 86px rgba(0, 0, 0, 0.55);
      position: relative;
    }
    .feat-stage-layer {
      position: absolute;
      inset: 0;
      opacity: 0;
      z-index: 2;
      background: #0b1120;
    }
    .feat-layer-img {
      width: 100%;
      height: 100%;
      object-fit: cover;
      object-position: top center;
      display: block;
    }
    .feat-layer-badge {
      position: absolute;
      left: 22px;
      bottom: 22px;
      display: inline-flex;
      align-items: center;
      gap: 12px;
      padding: 10px 18px;
      border-radius: 999px;
      background: rgba(9, 13, 22, 0.9);
      border: 1px solid rgba(255, 255, 255, 0.18);
      font-family: 'Space Mono', monospace;
      font-size: 16px;
      color: #e2e8f0;
      box-shadow: 0 12px 32px rgba(0, 0, 0, 0.5);
    }
    .feat-layer-cta {
      padding: 4px 12px;
      border-radius: 999px;
      background: var(--primaryColor);
      color: #ffffff;
      font-family: 'Inter', sans-serif;
      font-weight: 700;
    }
    .feat-beam-svg {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      pointer-events: none;
      z-index: 4;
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
      gap: 16px;
      min-width: 0;
    }
    .feat-heading {
      font-family: 'Space Mono', monospace;
      font-size: ${isVertical ? 24 : 20}px;
      letter-spacing: 0.14em;
      text-transform: uppercase;
      color: var(--accentColor);
      margin-bottom: 2px;
    }
    .feat-card {
      display: flex;
      align-items: flex-start;
      gap: 16px;
      padding: ${isVertical ? "20px 22px" : "20px 22px"};
      border-radius: 20px;
      background: rgba(15, 23, 42, 0.9);
      border: 2px solid rgba(255, 255, 255, 0.12);
      box-shadow: 0 18px 46px rgba(0, 0, 0, 0.38);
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
      flex: 1;
    }
    .feat-name {
      font-size: ${isVertical ? 26 : 24}px;
      font-weight: 700;
      color: #ffffff;
      line-height: 1.22;
    }
    .feat-desc {
      font-size: ${isVertical ? 20 : 18}px;
      color: #cbd5e1;
      line-height: 1.35;
    }
    .feat-meta-row {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 8px;
      margin-top: 4px;
    }
    .feat-page-tag {
      font-family: 'Space Mono', monospace;
      font-size: 14px;
      padding: 3px 10px;
      border-radius: 8px;
      background: rgba(255, 255, 255, 0.08);
      color: #94a3b8;
    }
    .feat-cta-tag {
      font-size: 15px;
      font-weight: 700;
      padding: 3px 12px;
      border-radius: 999px;
      background: rgba(99, 102, 241, 0.25);
      border: 1px solid rgba(255, 255, 255, 0.16);
      color: #f8fafc;
    }
  </style>
  <div id="root" data-composition-id="features" data-width="${width}" data-height="${height}">
    <div id="feat-stage" class="feat-stage" data-layout-allow-overflow>
      ${mediaMarkup}
      ${stageOverlaysHtml}
      <!-- Single ShotCraft perimeter beam clipped inside the rounded stage (Rule Q4) -->
      <svg class="feat-beam-svg" viewBox="0 0 1000 620" preserveAspectRatio="none" data-layout-ignore>
        <rect
          id="feat-beam-outer"
          x="3" y="3" width="994" height="614" rx="22"
          fill="none"
          stroke="var(--accentColor)"
          stroke-width="6"
          stroke-linecap="round"
          pathLength="1"
          stroke-dasharray="0.16 1"
          stroke-dashoffset="0"
          opacity="0"
        />
        <rect
          id="feat-beam-core"
          x="3" y="3" width="994" height="614" rx="22"
          fill="none"
          stroke="#ffffff"
          stroke-width="2.5"
          stroke-linecap="round"
          pathLength="1"
          stroke-dasharray="0.14 1"
          stroke-dashoffset="0"
          opacity="0"
        />
      </svg>
    </div>
    <div id="feat-rail" class="feat-rail">
      <div id="feat-heading" class="feat-heading">Important Sections &amp; CTAs</div>
      ${cardsHtml}
    </div>
  </div>
  <script>
    const tl = gsap.timeline({ paused: true });
    tl.fromTo("#feat-stage", { opacity: 0, scale: 0.94 }, { opacity: 1, scale: 1, duration: 0.52, ease: "power3.out" }, 0.08);
    tl.fromTo("#feat-heading", { opacity: 0, y: 12 }, { opacity: 1, y: 0, duration: 0.38, ease: "power2.out" }, 0.16);
    tl.fromTo(".stage-media", { scale: 1.01 }, { scale: 1.06, duration: ${roundSec(Math.max(2, dur - 0.55))}, ease: "sine.inOut" }, 0.3);
    // Single perimeter beam lap around hero stage (Rule Q4)
    tl.to(["#feat-beam-outer", "#feat-beam-core"], { opacity: 0.92, duration: 0.14 }, 0.55);
    tl.fromTo(["#feat-beam-outer", "#feat-beam-core"], { strokeDashoffset: 0 }, { strokeDashoffset: -1, duration: 1.15, ease: "power1.inOut" }, 0.55);
    tl.to(["#feat-beam-outer", "#feat-beam-core"], { opacity: 0, duration: 0.25 }, 1.6);
    ${cardTweens}
    tl.to("#feat-stage", { opacity: 0, duration: 0.36, ease: "power2.in" }, ${exitAt});
    tl.to("#feat-rail", { opacity: 0, duration: 0.36, ease: "power2.in" }, ${exitAt});
    window.__timelines["features"] = tl;
  </script>
</template>`;
}

/**
 * Scene 5 — Interactive Multi-Step Journey + Live CTA Click Simulation (Rules Q6, Q11)
 */
function buildHowItWorksSceneHtml(
  project: DemoProject,
  slot: SceneSlot,
  width: number,
  height: number,
  isVertical: boolean,
  media: CopiedMediaManifest
): string {
  const dur = slot.durationSec;
  const exitAt = roundSec(Math.max(1.5, dur - 0.42));
  const realCtas = pickRealCtas(project);
  const primaryCta = truncate(realCtas[0] || "Get Started", 28);
  const secondaryCta = realCtas[1] ? truncate(realCtas[1], 24) : null;

  const steps = [
    truncate(slot.visualNotes[0] || "Open the platform", 34),
    truncate(slot.visualNotes[1] || "Explore key sections", 34),
    truncate(slot.visualNotes[2] || `Click "${primaryCta}"`, 34),
  ];
  const mediaMarkup = buildMediaFrameMarkup(
    "hiw",
    media.hasRecording,
    media.hasHeroShot,
    slot.startSec,
    dur
  );
  const stepGap = (dur - 1.1) / 3;
  const ctaBarAt = roundSec(Math.min(exitAt - 0.9, 0.22 + stepGap * 1.6));
  const ctaClickAt = roundSec(Math.min(exitAt - 0.45, ctaBarAt + 0.65));

  return `<template>
  <style>
    #root {
      position: absolute;
      inset: 0;
      display: flex;
      flex-direction: column;
      gap: 18px;
      font-family: 'Inter', sans-serif;
      color: #f8fafc;
      overflow: hidden;
      padding: ${isVertical ? "136px 44px 280px" : "56px 84px 128px"};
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
      background: rgba(15, 23, 42, 0.88);
      border: 2px solid rgba(255, 255, 255, 0.14);
    }
    .hiw-badge {
      width: 38px;
      height: 38px;
      border-radius: 10px;
      background: var(--primaryColor);
      color: #ffffff;
      font-family: 'Space Mono', monospace;
      font-size: 18px;
      font-weight: 700;
      display: flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
    }
    .hiw-label {
      font-size: ${isVertical ? 24 : 21}px;
      font-weight: 600;
      color: #f1f5f9;
      line-height: 1.25;
    }
    .hiw-stage {
      position: relative;
      flex: 1;
      min-height: 0;
      border-radius: 24px;
      overflow: hidden;
      border: 1px solid rgba(255, 255, 255, 0.16);
      background: #0b1120;
      box-shadow: 0 32px 84px rgba(0, 0, 0, 0.52);
    }
    .hiw-action-dock {
      position: absolute;
      left: 50%;
      bottom: 28px;
      transform: translateX(-50%);
      display: inline-flex;
      align-items: center;
      gap: 14px;
      padding: 14px 22px;
      border-radius: 999px;
      background: rgba(9, 13, 22, 0.92);
      border: 1px solid rgba(255, 255, 255, 0.2);
      box-shadow: 0 24px 60px rgba(0, 0, 0, 0.65);
      opacity: 0;
      z-index: 5;
    }
    .hiw-cta-btn {
      position: relative;
      padding: 12px 26px;
      border-radius: 999px;
      background: linear-gradient(135deg, var(--primaryColor), var(--accentColor));
      color: #ffffff;
      font-size: ${isVertical ? 22 : 22}px;
      font-weight: 800;
      white-space: nowrap;
    }
    .hiw-cta-sec {
      padding: 10px 20px;
      border-radius: 999px;
      background: rgba(255, 255, 255, 0.08);
      border: 1px solid rgba(255, 255, 255, 0.18);
      color: #e2e8f0;
      font-size: 19px;
      font-weight: 600;
      white-space: nowrap;
    }
    .hiw-ripple {
      position: absolute;
      left: 50%;
      top: 50%;
      width: 24px;
      height: 24px;
      margin: -12px 0 0 -12px;
      border-radius: 999px;
      border: 3px solid #ffffff;
      opacity: 0;
      pointer-events: none;
    }
    .hiw-cursor {
      position: absolute;
      right: ${secondaryCta ? "48%" : "18%"};
      bottom: 8px;
      filter: drop-shadow(0 6px 12px rgba(0, 0, 0, 0.5));
      opacity: 0;
      z-index: 6;
      pointer-events: none;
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
      <div id="hiw-dock" class="hiw-action-dock" data-layout-ignore>
        <div id="hiw-cta-btn" class="hiw-cta-btn">
          <span>${escapeHtml(primaryCta)}</span>
          <span id="hiw-ripple" class="hiw-ripple"></span>
        </div>
        ${secondaryCta ? `<div class="hiw-cta-sec">${escapeHtml(secondaryCta)}</div>` : ""}
        <svg id="hiw-cursor" class="hiw-cursor" width="32" height="32" viewBox="0 0 28 28" fill="none">
          <path d="M5 3L21.5 14.2L14.2 15.6L11.2 22.8L5 3Z" fill="#0f172a" stroke="#ffffff" stroke-width="2" stroke-linejoin="round"/>
        </svg>
      </div>
    </div>
  </div>
  <script>
    const tl = gsap.timeline({ paused: true });
    tl.fromTo("#hiw-stage", { opacity: 0, y: 24, scale: 0.96 }, { opacity: 1, y: 0, scale: 1, duration: 0.52, ease: "power3.out" }, 0.08);
    tl.fromTo(".stage-media", { scale: 1.0 }, { scale: 1.05, duration: ${roundSec(Math.max(1.5, dur - 0.55))}, ease: "sine.inOut" }, 0.35);
    tl.fromTo("#hiw-step-0", { opacity: 0.38, y: 12 }, { opacity: 1, y: 0, borderColor: "var(--accentColor)", duration: 0.42, ease: "power3.out" }, 0.18);
    tl.fromTo("#hiw-step-1", { opacity: 0.38, y: 12 }, { opacity: 1, y: 0, borderColor: "var(--accentColor)", duration: 0.42, ease: "power3.out" }, ${roundSec(0.18 + stepGap)});
    tl.fromTo("#hiw-step-2", { opacity: 0.38, y: 12 }, { opacity: 1, y: 0, borderColor: "var(--accentColor)", duration: 0.42, ease: "power3.out" }, ${roundSec(0.18 + stepGap * 2)});
    // Interactive CTA action dock + simulated cursor click & ripple
    tl.fromTo("#hiw-dock", { opacity: 0, y: 26, scale: 0.92 }, { opacity: 1, y: 0, scale: 1, duration: 0.44, ease: "back.out(1.4)" }, ${ctaBarAt});
    tl.fromTo("#hiw-cursor", { opacity: 0, x: 110, y: 70 }, { opacity: 1, x: 0, y: 0, duration: 0.5, ease: "power3.out" }, ${roundSec(ctaBarAt + 0.12)});
    tl.to("#hiw-cta-btn", { scale: 0.94, duration: 0.1, ease: "power2.in" }, ${ctaClickAt});
    tl.to("#hiw-cta-btn", { scale: 1, duration: 0.18, ease: "back.out(2)" }, ${roundSec(ctaClickAt + 0.1)});
    tl.fromTo("#hiw-ripple", { scale: 0.4, opacity: 0.95 }, { scale: 3.6, opacity: 0, duration: 0.5, ease: "power2.out" }, ${ctaClickAt});
    tl.to("#hiw-stage", { opacity: 0, duration: 0.36, ease: "power2.in" }, ${exitAt});
    tl.to("#hiw-top", { opacity: 0, duration: 0.36, ease: "power2.in" }, ${exitAt});
    window.__timelines["how-it-works"] = tl;
  </script>
</template>`;
}

/**
 * Scene 6 — ShotCraft Launch-Event "Group Photo" Finale (SceneOutroLive recipe, Rules Q8, R1, Q11)
 * - Crane-in camera over defocused site backdrop
 * - Real captured page screenshots & element cutouts fly in from 4 directions with overshoot
 * - Elements recede slightly as letterpress wordmark + stage spotlight + ambient dust +
 *   expanding accent rule with launch side-hairlines + prominent CTA & URL stamp center stage!
 */
function buildClosingSceneHtml(
  project: DemoProject,
  slot: SceneSlot,
  width: number,
  height: number,
  isVertical: boolean,
  media: CopiedMediaManifest
): string {
  const siteName = truncate(project.analysis.siteName || project.name, 26);
  const tagline = truncate(
    project.userContext?.productSummary ||
      project.analysis.tagline ||
      "Experience the platform today.",
    86
  );
  const realCtas = pickRealCtas(project);
  const ctaLabel = truncate(realCtas[0] || "Get Started Today", 28);
  const secondaryCtas = realCtas.slice(1, 4).map((c) => truncate(c, 22));
  const displayUrl = truncate(cleanDisplayUrl(project.url), 44);
  const dur = slot.durationSec;

  // Deterministic ambient dust motes (inspired by SceneOutroLive DUST)
  const dustHtml = Array.from({ length: 14 }, (_, i) => {
    const left = (i * 137 + 61) % 92 + 4;
    const top = (i * 89 + 19) % 86 + 7;
    const size = 3 + (i % 3);
    return `<div id="dust-${i}" class="close-dust" style="left:${left}%;top:${top}%;width:${size}px;height:${size}px;" data-layout-ignore></div>`;
  }).join("");

  // Group-photo slots around the center wordmark
  const collageSpecs = isVertical
    ? [
        { left: "6%", top: "6%", w: 380, h: 220, rot: -5, dx: -320, dy: -140, cue: 0.08 },
        { left: "58%", top: "8%", w: 380, h: 220, rot: 4, dx: 320, dy: -140, cue: 0.16 },
        { left: "5%", top: "73%", w: 380, h: 220, rot: 3, dx: -320, dy: 180, cue: 0.24 },
        { left: "58%", top: "75%", w: 380, h: 220, rot: -4, dx: 320, dy: 180, cue: 0.32 },
      ]
    : [
        { left: "3%", top: "7%", w: 380, h: 225, rot: -5, dx: -440, dy: -120, cue: 0.08 },
        { left: "76%", top: "6%", w: 380, h: 225, rot: 4, dx: 440, dy: -120, cue: 0.16 },
        { left: "4%", top: "68%", w: 380, h: 225, rot: 3, dx: -420, dy: 220, cue: 0.24 },
        { left: "75%", top: "67%", w: 380, h: 225, rot: -4, dx: 420, dy: 220, cue: 0.32 },
        { left: "39%", top: "3%", w: 390, h: 140, rot: -1, dx: 0, dy: -220, cue: 0.4 },
        { left: "39%", top: "81%", w: 390, h: 140, rot: 1.5, dx: 0, dy: 220, cue: 0.48 },
      ];

  const usableCollage = media.collageAssets.slice(0, collageSpecs.length);
  const collageHtml = usableCollage
    .map((asset, i) => {
      const sp = collageSpecs[i];
      return `<div id="collage-${i}" class="close-collage-item" style="left:${sp.left};top:${sp.top};width:${sp.w}px;height:${sp.h}px;" data-layout-ignore>
        <img src="${asset.rel}" alt="" class="close-collage-img" />
      </div>`;
    })
    .join("");

  const collageTweens = usableCollage
    .map((_, i) => {
      const sp = collageSpecs[i];
      return `tl.fromTo(
      "#collage-${i}",
      { opacity: 0, x: ${sp.dx}, y: ${sp.dy}, rotation: ${sp.rot * 2}, scale: 1.12 },
      { opacity: 0.85, x: 0, y: 0, rotation: ${sp.rot}, scale: 1, duration: 0.56, ease: "back.out(1.35)" },
      ${sp.cue}
    );
    tl.to("#collage-${i}", { opacity: 0.48, scale: 0.96, duration: 0.45, ease: "power2.out" }, 0.85);`;
    })
    .join("\n    ");

  const letters = Array.from(siteName);
  const titleLettersHtml = letters
    .map(
      (ch, i) =>
        `<span id="close-ch-${i}" class="close-letter">${
          ch === " " ? "&nbsp;" : escapeHtml(ch)
        }</span>`
    )
    .join("");

  const letterTweens = letters
    .map((_, i) => {
      const tStart = roundSec(0.72 + i * 0.028);
      return `tl.fromTo("#close-ch-${i}", { opacity: 0, y: 26, scale: 1.32, filter: "blur(6px)" }, { opacity: 1, y: 0, scale: 1, filter: "blur(0px)", duration: 0.34, ease: "power3.out" }, ${tStart});`;
    })
    .join("\n    ");

  const backdropHtml = media.hasHeroShot
    ? `<img src="assets/hero.png" alt="" class="close-backdrop-img" data-layout-ignore />`
    : "";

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
    .close-crane {
      position: absolute;
      inset: 0;
      perspective: 1400px;
      overflow: hidden;
    }
    .close-crane-inner {
      position: absolute;
      inset: 0;
      transform-origin: 50% 48%;
    }
    .close-backdrop-img {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      object-fit: cover;
      filter: blur(18px) saturate(0.8);
      opacity: 0.24;
    }
    .close-scrim {
      position: absolute;
      inset: 0;
      background: radial-gradient(1200px 800px at 50% 48%, rgba(9, 13, 22, 0.82), rgba(9, 13, 22, 0.62) 60%, rgba(9, 13, 22, 0.9) 100%);
    }
    .close-collage-item {
      position: absolute;
      border-radius: 16px;
      overflow: hidden;
      border: 1px solid rgba(255, 255, 255, 0.18);
      box-shadow: 0 24px 60px rgba(0, 0, 0, 0.55);
      background: #0f172a;
    }
    .close-collage-img {
      width: 100%;
      height: 100%;
      object-fit: cover;
      object-position: top center;
      display: block;
    }
    .close-stage-light {
      position: absolute;
      width: ${isVertical ? 840 : 1080}px;
      height: ${isVertical ? 700 : 540}px;
      border-radius: 9999px;
      background: radial-gradient(circle, var(--primaryColor) 0%, transparent 70%);
      opacity: 0.32;
      z-index: 2;
    }
    .close-dust {
      position: absolute;
      border-radius: 9999px;
      background: var(--accentColor);
      opacity: 0.28;
      z-index: 3;
    }
    .close-wrap {
      position: relative;
      z-index: 5;
      width: ${isVertical ? "86%" : "72%"};
      display: flex;
      flex-direction: column;
      align-items: center;
      text-align: center;
      gap: 24px;
      padding: ${isVertical ? "44px 34px" : "44px 56px"};
      border-radius: 32px;
      background: rgba(9, 13, 22, 0.72);
      border: 1px solid rgba(255, 255, 255, 0.14);
      box-shadow: 0 36px 100px rgba(0, 0, 0, 0.6);
    }
    .close-title {
      margin: 0;
      font-size: ${isVertical ? 76 : 94}px;
      font-weight: 900;
      line-height: 1.04;
      letter-spacing: -0.03em;
      color: #ffffff;
      display: inline-flex;
      flex-wrap: wrap;
      justify-content: center;
    }
    .close-letter {
      display: inline-block;
    }
    .close-rule-wrap {
      position: relative;
      width: 240px;
      height: 6px;
    }
    .close-rule {
      position: absolute;
      inset: 0;
      border-radius: 999px;
      background: linear-gradient(90deg, var(--primaryColor), var(--accentColor));
      transform-origin: center center;
    }
    .close-hairline-l, .close-hairline-r {
      position: absolute;
      top: 2.5px;
      height: 1px;
      width: 180px;
      background: var(--accentColor);
    }
    .close-hairline-l { right: 100%; transform-origin: right center; }
    .close-hairline-r { left: 100%; transform-origin: left center; }
    .close-sub {
      margin: 0;
      max-width: ${isVertical ? "94%" : "86%"};
      font-size: ${isVertical ? 32 : 34}px;
      color: #cbd5e1;
      line-height: 1.36;
    }
    .close-cta {
      margin-top: 6px;
      padding: ${isVertical ? "22px 48px" : "22px 54px"};
      border-radius: 999px;
      background: linear-gradient(135deg, var(--primaryColor), var(--accentColor));
      color: #ffffff;
      font-size: ${isVertical ? 32 : 30}px;
      font-weight: 800;
      letter-spacing: -0.01em;
      box-shadow: 0 24px 60px rgba(0, 0, 0, 0.5);
    }
    .close-sec-ctas {
      display: flex;
      flex-wrap: wrap;
      justify-content: center;
      gap: 12px;
    }
    .close-sec-chip {
      padding: 8px 20px;
      border-radius: 999px;
      background: rgba(255, 255, 255, 0.08);
      border: 1px solid rgba(255, 255, 255, 0.16);
      font-size: ${isVertical ? 22 : 20}px;
      font-weight: 600;
      color: #e2e8f0;
    }
    .close-url {
      font-family: 'Space Mono', monospace;
      font-size: ${isVertical ? 30 : 28}px;
      font-weight: 700;
      color: #f8fafc;
      padding: 10px 26px;
      border-radius: 12px;
      background: rgba(255, 255, 255, 0.09);
      border: 1px solid rgba(255, 255, 255, 0.18);
    }
  </style>
  <div id="root" data-composition-id="closing" data-width="${width}" data-height="${height}">
    <div class="close-crane" data-layout-ignore>
      <div id="close-crane-inner" class="close-crane-inner" data-layout-ignore>
        ${backdropHtml}
        <div class="close-scrim" data-layout-ignore></div>
        ${collageHtml}
      </div>
    </div>
    <div id="close-stage-light" class="close-stage-light" data-layout-ignore></div>
    ${dustHtml}
    <div id="close-wrap" class="close-wrap">
      <h2 id="close-title" class="close-title">${titleLettersHtml}</h2>
      <div class="close-rule-wrap" data-layout-ignore>
        <div id="close-rule" class="close-rule"></div>
        <div id="close-hl-l" class="close-hairline-l"></div>
        <div id="close-hl-r" class="close-hairline-r"></div>
      </div>
      <p id="close-sub" class="close-sub" data-var-text="tagline">${escapeHtml(tagline)}</p>
      <div id="close-cta" class="close-cta" data-var-text="ctaLabel">${escapeHtml(ctaLabel)}</div>
      ${
        secondaryCtas.length > 0
          ? `<div id="close-sec-ctas" class="close-sec-ctas" data-layout-ignore>${secondaryCtas
              .map((c) => `<span class="close-sec-chip">${escapeHtml(c)}</span>`)
              .join("")}</div>`
          : ""
      }
      <div id="close-url" class="close-url" data-var-text="siteUrl">${escapeHtml(displayUrl)}</div>
    </div>
  </div>
  <script>
    const tl = gsap.timeline({ paused: true });
    // Crane-in camera over the group photo
    tl.fromTo("#close-crane-inner", { scale: 1.08, rotateX: 5 }, { scale: 1.01, rotateX: 0, duration: 1.3, ease: "power3.out" }, 0);
    tl.to("#close-crane-inner", { scale: 1.04, duration: ${roundSec(Math.max(1.2, dur - 1.3))}, ease: "sine.inOut" }, 1.3);
    ${collageTweens}
    tl.fromTo("#close-stage-light", { scale: 0.78, opacity: 0 }, { scale: 1.08, opacity: 0.36, duration: 0.9, ease: "power2.out" }, 0.65);
    tl.fromTo(".close-dust", { y: 24, opacity: 0 }, { y: -42, opacity: 0.32, duration: ${dur}, stagger: 0.05, ease: "sine.inOut" }, 0);
    tl.fromTo("#close-wrap", { opacity: 0, scale: 0.94 }, { opacity: 1, scale: 1, duration: 0.45, ease: "power3.out" }, 0.62);
    ${letterTweens}
    tl.fromTo("#close-rule", { scaleX: 0 }, { scaleX: 1, duration: 0.42, ease: "power3.out" }, 1.05);
    tl.fromTo(["#close-hl-l", "#close-hl-r"], { scaleX: 0, opacity: 0.9 }, { scaleX: 1, opacity: 0, duration: 0.55, ease: "power2.out" }, 1.05);
    tl.fromTo("#close-sub", { opacity: 0, y: 18 }, { opacity: 1, y: 0, duration: 0.46, ease: "power3.out" }, 1.2);
    tl.fromTo("#close-cta", { opacity: 0, scale: 0.86, y: 18 }, { opacity: 1, scale: 1, y: 0, duration: 0.52, ease: "back.out(1.6)" }, 1.38);
    ${
      secondaryCtas.length > 0
        ? `tl.fromTo("#close-sec-ctas", { opacity: 0, y: 14 }, { opacity: 1, y: 0, duration: 0.42, ease: "power2.out" }, 1.52);`
        : ""
    }
    tl.fromTo("#close-url", { opacity: 0, y: 14 }, { opacity: 1, y: 0, duration: 0.42, ease: "power2.out" }, 1.62);
    window.__timelines["closing"] = tl;
  </script>
</template>`;
}

/**
 * Warm FlashCut transitions straddling scene cuts (video-shotcraft FlashCut.tsx recipe).
 */
function buildTransitionsSceneHtml(
  slots: SceneSlot[],
  totalDuration: number,
  width: number,
  height: number
): string {
  const cutTimes = slots
    .slice(1)
    .map((s) => roundSec(Math.max(0.2, Math.min(totalDuration - 0.35, s.startSec - 0.14))));

  const flashesHtml = cutTimes
    .map((_, idx) => `<div id="flash-${idx}" class="flash-bloom" data-layout-ignore></div>`)
    .join("\n    ");

  const flashTweens = cutTimes
    .map(
      (t, idx) =>
        `tl.fromTo("#flash-${idx}", { opacity: 0 }, { opacity: 0.62, duration: 0.14, ease: "power2.out" }, ${t});
    tl.to("#flash-${idx}", { opacity: 0, duration: 0.2, ease: "power2.in" }, ${roundSec(t + 0.14)});`
    )
    .join("\n    ");

  return `<template>
  <style>
    #root {
      position: absolute;
      inset: 0;
      pointer-events: none;
    }
    .flash-bloom {
      position: absolute;
      inset: 0;
      opacity: 0;
      background: radial-gradient(ellipse at 50% 46%, rgba(255, 250, 240, 0.94), rgba(255, 244, 224, 0.42) 55%, transparent 82%);
    }
  </style>
  <div id="root" data-composition-id="transitions" data-width="${width}" data-height="${height}">
    ${flashesHtml}
  </div>
  <script>
    const tl = gsap.timeline({ paused: true });
    ${flashTweens}
    window.__timelines["transitions"] = tl;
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
      left: ${isVertical ? "7%" : "11%"};
      right: ${isVertical ? "7%" : "11%"};
      bottom: ${isVertical ? "10.5%" : "4.8%"};
      display: flex;
      justify-content: center;
      align-items: flex-end;
    }
    .cap-pill {
      padding: ${isVertical ? "16px 28px" : "14px 28px"};
      border-radius: 16px;
      background: rgba(9, 13, 22, 0.9);
      border: 1px solid rgba(255, 255, 255, 0.16);
      color: #ffffff;
      font-size: ${isVertical ? 36 : 32}px;
      font-weight: 700;
      line-height: 1.32;
      text-align: center;
      box-shadow: 0 14px 36px rgba(0, 0, 0, 0.5);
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

function buildSfxAudioTags(
  slots: SceneSlot[],
  totalDuration: number,
  sfxFiles: Record<string, string>
): string {
  const byId = new Map(slots.map((s) => [s.id, s]));
  const cues: Array<{ id: string; file: string; start: number; dur: number; vol: number }> = [];

  const addCue = (id: string, file: string, start: number, dur: number, vol: number) => {
    const rel = sfxFiles[file];
    if (!rel) return;
    const clampedStart = roundSec(Math.max(0.05, start));
    const maxDur = roundSec(totalDuration - clampedStart - 0.05);
    if (maxDur < 0.2) return;
    cues.push({
      id,
      file: rel,
      start: clampedStart,
      dur: roundSec(Math.min(dur, maxDur)),
      vol,
    });
  };

  // ShotCraft scene-pinned sound design (Rules S1-S3)
  addCue("sfx-intro-open", "transition-soft.mp3", 0.25, 1.2, 0.32);

  const prob = byId.get("problem");
  if (prob) addCue("sfx-problem-swoosh", "swoosh-quick.mp3", prob.startSec, 0.9, 0.34);

  const ov = byId.get("overview");
  if (ov) addCue("sfx-overview-whoosh", "whoosh-fast.mp3", ov.startSec, 1.2, 0.38);

  const feat = byId.get("features");
  if (feat) {
    addCue("sfx-feat-snap", "transition-snap.mp3", feat.startSec, 0.9, 0.35);
    addCue("sfx-feat-click", "click-camera.mp3", feat.startSec + 0.55, 0.7, 0.42);
  }

  const hiw = byId.get("how-it-works");
  if (hiw) addCue("sfx-hiw-swoosh", "swoosh-quick.mp3", hiw.startSec, 0.9, 0.34);

  const closing = byId.get("closing");
  if (closing) {
    addCue("sfx-close-flyin", "transition-soft.mp3", closing.startSec, 1.1, 0.36);
    addCue("sfx-close-impact", "impact-cine.mp3", closing.startSec + 0.72, 1.8, 0.46);
  }

  return cues
    .map(
      (c) => `      <audio
        id="${c.id}"
        class="clip"
        src="${c.file}"
        data-start="${c.start}"
        data-duration="${c.dur}"
        data-volume="${c.vol}"
        data-track-index="4"
      ></audio>`
    )
    .join("\n");
}

function buildRootIndexHtml(
  project: DemoProject,
  slots: SceneSlot[],
  totalDuration: number,
  width: number,
  height: number,
  hasCaptions: boolean,
  audioAssetRel: string | null,
  audioDurationSec: number | null,
  media: CopiedMediaManifest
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
  const ctaLabel = truncate(pickRealCtas(project)[0] || "Get Started Today", 32);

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

  const transitionsHost = `      <div
        id="transitions"
        data-composition-id="transitions"
        data-composition-src="compositions/transitions.html"
        data-start="0"
        data-duration="${totalDuration}"
        data-track-index="2"
        data-track-kind="graphics"
        data-width="${width}"
        data-height="${height}"
        style="z-index: 4;"
      ></div>`;

  const captionsHost = hasCaptions
    ? `      <div
        id="captions"
        data-composition-id="captions"
        data-composition-src="compositions/captions.html"
        data-start="0"
        data-duration="${totalDuration}"
        data-track-index="3"
        data-track-kind="captions"
        data-width="${width}"
        data-height="${height}"
        style="z-index: 6;"
      ></div>`
    : "";

  const safeAudioDur = audioDurationSec
    ? roundSec(Math.min(totalDuration, audioDurationSec))
    : totalDuration;

  const voiceoverTag = audioAssetRel
    ? `      <audio
        id="voiceover-audio"
        class="clip"
        src="${audioAssetRel}"
        data-start="0"
        data-duration="${safeAudioDur}"
        data-volume="1"
        data-track-index="4"
      ></audio>`
    : "";

  const sfxTags = buildSfxAudioTags(slots, totalDuration, media.sfxFiles);

  // Voiceover-ducked BGM bed (Rule S2: duck under spoken narration so voice stays clear)
  const bgmVolume = audioAssetRel ? 0.13 : 0.3;
  const bgmTag = media.bgmAssetRel
    ? `      <audio
        id="shotcraft-bgm"
        class="clip"
        src="${media.bgmAssetRel}"
        data-start="0"
        data-duration="${totalDuration}"
        data-volume="${bgmVolume}"
        data-fade-in="0.8"
        data-fade-out="1.4"
        data-track-index="5"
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
    <title>${escapeHtml(siteName)} — ShotCraft Product Demo</title>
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
${transitionsHost}
${captionsHost}
${voiceoverTag}
${sfxTags}
${bgmTag}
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

async function copyShotcraftMedia(params: {
  project: DemoProject;
  assetsDir: string;
  preparedRecordingAbs: string | null;
  heroShotAbs: string | null;
  enableSfx: boolean;
  bgmTrack: ShotcraftBgmTrack;
}): Promise<CopiedMediaManifest> {
  const { project, assetsDir, preparedRecordingAbs, heroShotAbs, enableSfx, bgmTrack } = params;
  const manifest: CopiedMediaManifest = {
    hasRecording: false,
    hasHeroShot: false,
    hasFullPage: false,
    collageAssets: [],
    sfxFiles: {},
    bgmAssetRel: null,
  };

  if (preparedRecordingAbs && existsSync(/*turbopackIgnore: true*/ preparedRecordingAbs)) {
    await fs.copyFile(preparedRecordingAbs, path.join(assetsDir, "recording.mp4"));
    manifest.hasRecording = true;
  }

  if (heroShotAbs && existsSync(/*turbopackIgnore: true*/ heroShotAbs)) {
    await fs.copyFile(heroShotAbs, path.join(assetsDir, "hero.png"));
    manifest.hasHeroShot = true;
  }

  // Copy 2x full-page texture if captured
  const fullPageRel = project.analysis.shotcraftAssets?.homeFullPagePath;
  if (fullPageRel) {
    const fullAbs = getProjectFile(project.id, fullPageRel);
    if (existsSync(/*turbopackIgnore: true*/ fullAbs)) {
      await fs.copyFile(fullAbs, path.join(assetsDir, "home-full.png"));
      manifest.hasFullPage = true;
    }
  }

  // Gather real element cutouts + crawled page screenshots for group-photo finale & feature thumbs
  const collageDir = path.join(assetsDir, "collage");
  await fs.mkdir(collageDir, { recursive: true });
  let collageIdx = 0;

  const cutouts = project.analysis.shotcraftAssets?.cutouts || [];
  for (const cut of cutouts) {
    if (collageIdx >= 6) break;
    const srcAbs = getProjectFile(project.id, cut.relativePath);
    if (!existsSync(/*turbopackIgnore: true*/ srcAbs)) continue;
    collageIdx += 1;
    const dstName = `item-${collageIdx}.png`;
    await fs.copyFile(srcAbs, path.join(collageDir, dstName));
    manifest.collageAssets.push({
      rel: `assets/collage/${dstName}`,
      label: cut.label,
      kind: "cutout",
    });
  }

  const desktopShots = project.analysis.screenshots.filter((s) => s.viewport === "desktop");
  for (const shot of desktopShots) {
    if (collageIdx >= 6) break;
    const srcAbs = getProjectFile(project.id, shot.relativePath);
    if (!existsSync(/*turbopackIgnore: true*/ srcAbs)) continue;
    collageIdx += 1;
    const dstName = `item-${collageIdx}.png`;
    await fs.copyFile(srcAbs, path.join(collageDir, dstName));
    manifest.collageAssets.push({
      rel: `assets/collage/${dstName}`,
      label: shot.label,
      kind: "page",
    });
  }

  // Copy bundled Mixkit ShotCraft SFX
  if (enableSfx) {
    const sfxOutDir = path.join(assetsDir, "sfx");
    await fs.mkdir(sfxOutDir, { recursive: true });
    const sfxSrcDir = path.join(process.cwd(), "public", "audio", "shotcraft", "sfx");
    for (const fileName of SHOTCRAFT_SFX_LIST) {
      const src = path.join(sfxSrcDir, fileName);
      if (existsSync(/*turbopackIgnore: true*/ src)) {
        await fs.copyFile(src, path.join(sfxOutDir, fileName));
        manifest.sfxFiles[fileName] = `assets/sfx/${fileName}`;
      }
    }
  }

  // Copy optional bundled Mixkit ShotCraft BGM
  if (bgmTrack !== "none") {
    const bgmFile = SHOTCRAFT_BGM_MAP[bgmTrack];
    const bgmSrc = path.join(process.cwd(), "public", "audio", "shotcraft", "bgm", bgmFile);
    if (existsSync(/*turbopackIgnore: true*/ bgmSrc)) {
      await fs.copyFile(bgmSrc, path.join(/*turbopackIgnore: true*/ assetsDir, bgmFile));
      manifest.bgmAssetRel = `assets/${bgmFile}`;
    }
  }

  return manifest;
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
  enableSfx: boolean;
  bgmTrack: ShotcraftBgmTrack;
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
    enableSfx,
    bgmTrack,
  } = params;

  const isVertical = height > width;
  const compositionsDir = path.join(outDir, "compositions");
  const assetsDir = path.join(outDir, "assets");
  await fs.mkdir(compositionsDir, { recursive: true });
  await fs.mkdir(assetsDir, { recursive: true });

  const media = await copyShotcraftMedia({
    project,
    assetsDir,
    preparedRecordingAbs,
    heroShotAbs,
    enableSfx,
    bgmTrack,
  });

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
    buildIntroSceneHtml(project, slotMap.get("intro")!, width, height, isVertical, media),
    "utf-8"
  );
  await fs.writeFile(
    path.join(compositionsDir, "problem.html"),
    buildProblemSceneHtml(project, slotMap.get("problem")!, width, height, isVertical),
    "utf-8"
  );
  await fs.writeFile(
    path.join(compositionsDir, "overview.html"),
    buildOverviewSceneHtml(project, slotMap.get("overview")!, width, height, isVertical, media),
    "utf-8"
  );
  await fs.writeFile(
    path.join(compositionsDir, "features.html"),
    buildFeaturesSceneHtml(project, slotMap.get("features")!, width, height, isVertical, media),
    "utf-8"
  );
  await fs.writeFile(
    path.join(compositionsDir, "how-it-works.html"),
    buildHowItWorksSceneHtml(project, slotMap.get("how-it-works")!, width, height, isVertical, media),
    "utf-8"
  );
  await fs.writeFile(
    path.join(compositionsDir, "closing.html"),
    buildClosingSceneHtml(project, slotMap.get("closing")!, width, height, isVertical, media),
    "utf-8"
  );
  await fs.writeFile(
    path.join(compositionsDir, "transitions.html"),
    buildTransitionsSceneHtml(slots, totalDuration, width, height),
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
      audioDur,
      media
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
  options?: HyperFramesRenderOptions
): Promise<DemoProject> {
  await ensureProjectDirs(project.id);
  const quality: HyperFramesQuality = options?.quality || "looks";
  const enableSfx = options?.enableSfx !== false;
  const bgmTrack: ShotcraftBgmTrack = options?.bgmTrack || "house-vibez";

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
    `Generating ShotCraft-enhanced HyperFrames compositions (${targetDuration}s, quality: ${quality}, SFX: ${
      enableSfx ? "on" : "off"
    }, BGM: ${bgmTrack}) for 16:9 & 9:16...`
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
    // 1. Write both 16:9 and 9:16 ShotCraft-enhanced HyperFrames projects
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
      enableSfx,
      bgmTrack,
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
      enableSfx,
      bgmTrack,
    });

    // 2. Validate 16:9 composition with HyperFrames lint before rendering
    try {
      await runHyperFramesCli(["lint", "--json"], hf16x9Dir);
    } catch (lintErr) {
      const lintMsg = lintErr instanceof Error ? lintErr.message : String(lintErr);
      appendLog(project, "render", "warn", `HyperFrames lint warning: ${lintMsg.slice(0, 220)}`);
    }

    // 3. Render 16:9 Landscape MP4
    appendLog(project, "render", "info", `Rendering 1920×1080 ShotCraft landscape MP4 with HyperFrames...`);
    await saveProject(project);
    await runHyperFramesCli(
      ["render", "--quality", quality, "-o", landscapeAbs],
      hf16x9Dir
    );

    // 4. Render 9:16 Vertical MP4
    appendLog(project, "render", "info", `Rendering 1080×1920 ShotCraft vertical MP4 with HyperFrames...`);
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
      `ShotCraft HyperFrames rendered ${targetDuration}s MP4s: ${landscapeRel} (1920×1080) & ${verticalRel} (1080×1920).`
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
