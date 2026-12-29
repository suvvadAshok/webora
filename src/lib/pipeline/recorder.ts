import fs from "node:fs/promises";
import crypto from "node:crypto";
import { chromium, type Page } from "playwright";
import type { DemoProject, RecordingClip } from "../types";
import { appendLog, ensureProjectDirs, getProjectFile, saveProject } from "../store";

/**
 * Injects a realistic macOS-style vector pointer cursor + click ripple ring
 * (inspired by video-shotcraft human-paced interaction rules R2 & R3).
 */
async function injectRealisticCursor(page: Page) {
  await page.addStyleTag({
    content: `
      #webora-cursor {
        position: fixed;
        width: 28px;
        height: 28px;
        pointer-events: none;
        z-index: 2147483647;
        left: 960px;
        top: 540px;
        transform: translate(-3px, -2px);
        transition: left 0.65s cubic-bezier(0.22, 1, 0.36, 1), top 0.65s cubic-bezier(0.22, 1, 0.36, 1), transform 0.14s ease;
        filter: drop-shadow(0 4px 8px rgba(0, 0, 0, 0.32));
      }
      #webora-cursor.clicking {
        transform: translate(-3px, -2px) scale(0.86);
      }
      .webora-ripple {
        position: fixed;
        width: 14px;
        height: 14px;
        border-radius: 9999px;
        border: 2.5px solid rgba(99, 102, 241, 0.85);
        background: rgba(99, 102, 241, 0.18);
        pointer-events: none;
        z-index: 2147483646;
        transform: translate(-50%, -50%) scale(0.4);
        opacity: 0.95;
        animation: webora-ripple-out 0.55s cubic-bezier(0.2, 0.8, 0.2, 1) forwards;
      }
      @keyframes webora-ripple-out {
        to {
          transform: translate(-50%, -50%) scale(3.4);
          opacity: 0;
        }
      }
    `,
  });

  await page.evaluate(() => {
    if (!document.getElementById("webora-cursor")) {
      const wrap = document.createElement("div");
      wrap.id = "webora-cursor";
      wrap.innerHTML = `<svg width="28" height="28" viewBox="0 0 28 28" fill="none" xmlns="http://www.w3.org/2000/svg">
        <path d="M5 3L21.5 14.2L14.2 15.6L11.2 22.8L5 3Z" fill="#0f172a" stroke="#ffffff" stroke-width="2" stroke-linejoin="round"/>
      </svg>`;
      document.body.appendChild(wrap);
    }
  });
}

async function glideCursor(page: Page, x: number, y: number, clickPulse = false) {
  const clampedX = Math.max(24, Math.min(1896, Math.round(x)));
  const clampedY = Math.max(24, Math.min(1056, Math.round(y)));
  await page.mouse.move(clampedX, clampedY, { steps: 20 });
  await page.evaluate(
    ({ cx, cy }) => {
      const el = document.getElementById("webora-cursor");
      if (el) {
        el.style.left = `${cx}px`;
        el.style.top = `${cy}px`;
      }
    },
    { cx: clampedX, cy: clampedY }
  );
  await page.waitForTimeout(480);

  if (clickPulse) {
    await page.evaluate(
      ({ cx, cy }) => {
        const cur = document.getElementById("webora-cursor");
        if (cur) {
          cur.classList.add("clicking");
          setTimeout(() => cur.classList.remove("clicking"), 160);
        }
        const ring = document.createElement("div");
        ring.className = "webora-ripple";
        ring.style.left = `${cx}px`;
        ring.style.top = `${cy}px`;
        document.body.appendChild(ring);
        setTimeout(() => ring.remove(), 600);
      },
      { cx: clampedX, cy: clampedY }
    );
    await page.waitForTimeout(260);
  }
}

/**
 * Finds real visible interactive targets (action CTAs, cards, section headings) inside the
 * current viewport, explicitly skipping chat widgets, modals, and dropdown toggles.
 */
async function findVisibleTarget(
  page: Page,
  selectors: string[]
): Promise<{ x: number; y: number } | null> {
  return page.evaluate((sels) => {
    const noiseRe = /^(close|cancel|back|menu|send|voice|\+\d+|×|✕)$/i;
    for (const sel of sels) {
      const nodes = Array.from(document.querySelectorAll(sel));
      for (const node of nodes) {
        const htmlNode = node as HTMLElement;
        if (htmlNode.closest('[class*="chat" i], [id*="chat" i], [role="dialog"]')) continue;
        const txt = (htmlNode.textContent || "").replace(/\s+/g, " ").trim();
        if (noiseRe.test(txt) || /[▾▼⌄?]/.test(txt)) continue;
        const r = htmlNode.getBoundingClientRect();
        if (
          r.width >= 48 &&
          r.height >= 26 &&
          r.top >= 60 &&
          r.bottom <= window.innerHeight - 60 &&
          r.left >= 40 &&
          r.right <= window.innerWidth - 40
        ) {
          return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
        }
      }
    }
    return null;
  }, selectors);
}

/** Smooth cubic-eased scroll so page motion never feels linear or robotic (Rule R2). */
async function smoothScrollTo(page: Page, targetY: number, durationMs = 1100) {
  await page.evaluate(
    ({ toY, dur }) =>
      new Promise<void>((resolve) => {
        const startY = window.scrollY;
        const delta = toY - startY;
        if (Math.abs(delta) < 8) {
          resolve();
          return;
        }
        const t0 = performance.now();
        const step = (now: number) => {
          const p = Math.min(1, (now - t0) / dur);
          // cubic ease-in-out
          const eased = p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
          window.scrollTo(0, startY + delta * eased);
          if (p < 1) requestAnimationFrame(step);
          else resolve();
        };
        requestAnimationFrame(step);
      }),
    { toY: targetY, dur: durationMs }
  );
}

export async function runScreenRecording(project: DemoProject): Promise<DemoProject> {
  await ensureProjectDirs(project.id);

  const selectedPages = (project.analysis.pages || []).filter((p) => p.includeInVideo !== false);
  const pagesToRecord =
    selectedPages.length > 0
      ? selectedPages.map((p) => ({ url: p.url, path: p.path, title: p.h1 || p.title }))
      : [{ url: project.url, path: "/", title: project.name }];

  appendLog(
    project,
    "recording",
    "info",
    `Starting 1920×1080 human-paced Chromium walkthrough across ${pagesToRecord.length} page(s): ${pagesToRecord
      .map((p) => p.path)
      .join(" → ")}...`
  );

  const tempVideoDir = getProjectFile(project.id, "assets", "recordings", "_tmp");
  await fs.mkdir(tempVideoDir, { recursive: true });

  const browser = await chromium.launch({
    headless: true,
    args: ["--no-sandbox", "--disable-setuid-sandbox"],
  });

  try {
    const context = await browser.newContext({
      viewport: { width: 1920, height: 1080 },
      deviceScaleFactor: 1,
      recordVideo: {
        dir: tempVideoDir,
        size: { width: 1920, height: 1080 },
      },
    });

    const page = await context.newPage();
    const startMs = Date.now();
    const actuallyVisited: string[] = [];

    for (let idx = 0; idx < pagesToRecord.length; idx++) {
      const target = pagesToRecord[idx];
      try {
        await page.goto(target.url, { waitUntil: "domcontentloaded", timeout: 25000 });
        await page.waitForLoadState("networkidle", { timeout: 6000 }).catch(() => {});
        await page.evaluate(() => document.fonts?.ready).catch(() => {});
        await injectRealisticCursor(page);
        actuallyVisited.push(target.path);

        // Capture clean hero thumbnail before cursor moves over hero
        if (idx === 0) {
          const thumbRel = "exports/thumbnail.png";
          await page.screenshot({ path: getProjectFile(project.id, thumbRel), fullPage: false });
          project.deliverables.thumbnailPng = thumbRel;
        }

        // Hold on top fold so viewer absorbs the page clearly (Rule R1/R3)
        const heroCta = await findVisibleTarget(page, [
          "main a[class*='btn' i]",
          "main a[class*='button' i]",
          "main button",
          "h1",
        ]);
        await glideCursor(page, heroCta?.x ?? 960, heroCta?.y ?? 420, false);
        await page.waitForTimeout(idx === 0 ? 1800 : 1400);

        // Eased scroll through real page sections with element-aware cursor targeting
        const totalHeight = await page.evaluate(() => document.documentElement.scrollHeight || 1080);
        const scrollStops = idx === 0 && pagesToRecord.length === 1 ? 3 : 2;
        if (totalHeight > 1250) {
          for (let s = 1; s <= scrollStops; s++) {
            const targetY = Math.floor((totalHeight * s) / (scrollStops + 1));
            await smoothScrollTo(page, targetY, 1050);
            const focusEl = await findVisibleTarget(page, [
              "article",
              "[class*='card' i]",
              "main h2",
              "section button",
              "section a[class*='btn' i]",
            ]);
            await glideCursor(
              page,
              focusEl?.x ?? 720 + s * 140,
              focusEl?.y ?? 420 + (s % 2) * 90,
              s === 1
            );
            await page.waitForTimeout(1500);
          }
        } else {
          const cta = await findVisibleTarget(page, ["main button", "main a", "h2"]);
          await glideCursor(page, cta?.x ?? 840, cta?.y ?? 520, true);
          await page.waitForTimeout(1300);
        }

        // Glide to real nav link before transitioning to next page
        if (idx < pagesToRecord.length - 1) {
          await smoothScrollTo(page, 0, 750);
          const navTarget = await findVisibleTarget(page, ["header a", "nav a"]);
          await glideCursor(page, navTarget?.x ?? 760 + idx * 90, navTarget?.y ?? 64, true);
          await page.waitForTimeout(550);
        }
      } catch {
        appendLog(project, "recording", "warn", `Skipped recording ${target.path} (navigation timeout).`);
      }
    }

    // Return smoothly to Homepage hero for Closing CTA
    if (pagesToRecord.length > 1) {
      await page.goto(pagesToRecord[0].url, { waitUntil: "domcontentloaded", timeout: 20000 }).catch(() => {});
      await injectRealisticCursor(page).catch(() => {});
      const cta = await findVisibleTarget(page, ["main a[class*='btn' i]", "main button", "h1"]).catch(() => null);
      await glideCursor(page, cta?.x ?? 960, cta?.y ?? 420, false).catch(() => {});
      await page.waitForTimeout(1400);
    } else {
      await smoothScrollTo(page, 0, 900);
      await page.waitForTimeout(1200);
    }

    const video = page.video();
    await context.close();

    const durationSec = Math.max(5, Math.round((Date.now() - startMs) / 1000));
    const finalRel = "assets/recordings/walkthrough-1920x1080.webm";
    const finalAbs = getProjectFile(project.id, finalRel);

    if (video) {
      const recordedPath = await video.path();
      await fs.copyFile(recordedPath, finalAbs);
    }
    await fs.rm(tempVideoDir, { recursive: true, force: true });

    const clip: RecordingClip = {
      id: crypto.randomUUID(),
      sceneKey: "overview",
      label: `Multi-Page Walkthrough (${actuallyVisited.length} page${actuallyVisited.length === 1 ? "" : "s"})`,
      relativePath: finalRel,
      durationSec,
      resolution: "1920×1080",
      pagesVisited: actuallyVisited,
      recordedAt: new Date().toISOString(),
    };

    project.recordings = [clip];
    project.storyboard = project.storyboard.map((scene) => ({
      ...scene,
      recordingClipPath: finalRel,
    }));

    appendLog(
      project,
      "recording",
      "success",
      `Recorded ${durationSec}s realistic 1920×1080 walkthrough across ${actuallyVisited.length} page(s): ${actuallyVisited.join(
        " → "
      )}.`
    );

    return saveProject(project);
  } catch (err) {
    await fs.rm(tempVideoDir, { recursive: true, force: true }).catch(() => {});
    const message = err instanceof Error ? err.message : String(err);
    appendLog(project, "recording", "error", `Screen recording failed: ${message}`);
    await saveProject(project);
    throw err;
  } finally {
    await browser.close();
  }
}
