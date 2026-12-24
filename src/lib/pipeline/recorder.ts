import fs from "node:fs/promises";
import crypto from "node:crypto";
import { chromium, type Page } from "playwright";
import type { DemoProject, RecordingClip } from "../types";
import { appendLog, ensureProjectDirs, getProjectFile, saveProject } from "../store";

async function injectGuidedCursor(page: Page) {
  await page.addStyleTag({
    content: `
      #webora-cursor {
        position: fixed;
        width: 24px;
        height: 24px;
        border-radius: 9999px;
        background: rgba(99, 102, 241, 0.35);
        border: 2px solid #6366f1;
        box-shadow: 0 0 0 6px rgba(99, 102, 241, 0.14);
        pointer-events: none;
        z-index: 2147483647;
        transform: translate(-50%, -50%);
        transition: left 0.45s ease, top 0.45s ease;
        left: 50%;
        top: 50%;
      }
    `,
  });
  await page.evaluate(() => {
    if (!document.getElementById("webora-cursor")) {
      const dot = document.createElement("div");
      dot.id = "webora-cursor";
      document.body.appendChild(dot);
    }
  });
}

async function moveCursor(page: Page, x: number, y: number) {
  await page.mouse.move(x, y, { steps: 16 });
  await page.evaluate(
    ({ cx, cy }) => {
      const el = document.getElementById("webora-cursor");
      if (el) {
        el.style.left = `${cx}px`;
        el.style.top = `${cy}px`;
      }
    },
    { cx: x, cy: y }
  );
}

export async function runScreenRecording(project: DemoProject): Promise<DemoProject> {
  await ensureProjectDirs(project.id);

  // Build ordered list of pages to walk through from crawled pages
  const selectedPages = (project.analysis.pages || []).filter((p) => p.includeInVideo !== false);
  const pagesToRecord =
    selectedPages.length > 0
      ? selectedPages.map((p) => ({ url: p.url, path: p.path, title: p.h1 || p.title }))
      : [{ url: project.url, path: "/", title: project.name }];

  appendLog(
    project,
    "recording",
    "info",
    `Starting 1920×1080 multi-page Chromium walkthrough across ${pagesToRecord.length} page(s): ${pagesToRecord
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
        await injectGuidedCursor(page);
        actuallyVisited.push(target.path);

        // Hold on top fold so viewer absorbs the page clearly
        await moveCursor(page, 960, 420);
        await page.waitForTimeout(idx === 0 ? 2200 : 1800);

        // Capture hero thumbnail on first page
        if (idx === 0) {
          const thumbRel = "exports/thumbnail.png";
          await page.screenshot({ path: getProjectFile(project.id, thumbRel), fullPage: false });
          project.deliverables.thumbnailPng = thumbRel;
        }

        // Smooth scroll through page sections
        const totalHeight = await page.evaluate(() => document.documentElement.scrollHeight || 1080);
        const scrollStops = idx === 0 && pagesToRecord.length === 1 ? 3 : 2;
        if (totalHeight > 1250) {
          for (let s = 1; s <= scrollStops; s++) {
            const targetY = Math.floor((totalHeight * s) / (scrollStops + 1));
            await page.evaluate((y) => {
              window.scrollTo({ top: y, behavior: "smooth" });
            }, targetY);
            await moveCursor(page, 720 + s * 140, 380 + (s % 2) * 110);
            await page.waitForTimeout(2000);
          }
        } else {
          // Short page: gently glide cursor toward primary CTA
          await moveCursor(page, 820, 520);
          await page.waitForTimeout(1600);
        }

        // Briefly glide cursor to top nav before transitioning to next page
        if (idx < pagesToRecord.length - 1) {
          await page.evaluate(() => window.scrollTo({ top: 0, behavior: "smooth" }));
          await moveCursor(page, 760 + idx * 90, 72);
          await page.waitForTimeout(900);
        }
      } catch {
        appendLog(project, "recording", "warn", `Skipped recording ${target.path} (navigation timeout).`);
      }
    }

    // Return smoothly to Homepage hero for Closing CTA
    if (pagesToRecord.length > 1) {
      await page.goto(pagesToRecord[0].url, { waitUntil: "domcontentloaded", timeout: 20000 }).catch(() => {});
      await injectGuidedCursor(page).catch(() => {});
      await moveCursor(page, 960, 400).catch(() => {});
      await page.waitForTimeout(1800);
    } else {
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: "smooth" }));
      await page.waitForTimeout(1500);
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
      `Recorded ${durationSec}s live 1920×1080 walkthrough across ${actuallyVisited.length} page(s): ${actuallyVisited.join(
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
