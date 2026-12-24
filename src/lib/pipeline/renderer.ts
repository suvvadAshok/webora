import fs from "node:fs/promises";
import { existsSync } from "node:fs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import ffmpegPath from "ffmpeg-static";
import type { DemoProject } from "../types";
import { appendLog, ensureProjectDirs, getProjectFile, saveProject } from "../store";
import { renderScriptMarkdown } from "./scriptwriter";
import { probeDurationSec } from "./media";

const execFileAsync = promisify(execFile);

function formatAssTime(seconds: number): string {
  const totalCs = Math.max(0, Math.round(seconds * 100));
  const hrs = Math.floor(totalCs / 360000);
  const mins = Math.floor((totalCs % 360000) / 6000);
  const secs = Math.floor((totalCs % 6000) / 100);
  const cs = totalCs % 100;
  return `${hrs}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}.${String(
    cs
  ).padStart(2, "0")}`;
}

function escapeAssText(text: string): string {
  return text
    .replace(/\\/g, "\\\\")
    .replace(/\{/g, "(")
    .replace(/\}/g, ")")
    .replace(/[\r\n]+/g, " ")
    .trim();
}

function escapeFilterPath(filePath: string): string {
  return filePath
    .replace(/\\/g, "/")
    .replace(/:/g, "\\:")
    .replace(/'/g, "\\'");
}

function buildLandscapeAss(project: DemoProject, durationSec: number): string {
  const siteTitle = escapeAssText(project.analysis.siteName || project.name);
  const siteUrl = escapeAssText(project.url.replace(/^https?:\/\//, "").replace(/\/$/, ""));
  const tagline = escapeAssText(
    (
      project.userContext?.productSummary ||
      project.analysis.tagline ||
      project.analysis.description ||
      "Product Walkthrough"
    ).slice(0, 74)
  );
  const introEnd = Math.min(4.5, durationSec * 0.2);
  const closingStart = Math.max(introEnd + 1, durationSec - 5);

  const lines: string[] = [
    "[Script Info]",
    "ScriptType: v4.00+",
    "PlayResX: 1920",
    "PlayResY: 1080",
    "WrapStyle: 0",
    "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    // Top-left Intro Title & Tagline (Alignment 7 = Top-Left) so bottom captions never collide
    "Style: IntroTitle,DejaVu Sans,46,&H00FFFFFF,&H000000FF,&H000F172A,&H900F172A,1,0,0,0,100,100,0,0,1,2,1,7,56,56,22,1",
    "Style: IntroSub,DejaVu Sans,26,&H00E2E8F0,&H000000FF,&H000F172A,&H900F172A,0,0,0,0,100,100,0,0,1,2,1,7,56,56,76,1",
    // Top-center Closing CTA banner (Alignment 8 = Top-Center)
    "Style: ClosingCTA,DejaVu Sans,42,&H00F8BD38,&H000000FF,&H000F172A,&HA00F172A,1,0,0,0,100,100,0,0,1,2,1,8,80,80,34,1",
    // Bottom-center Captions (Alignment 2 = Bottom-Center), active for 100% of spoken cues
    "Style: Caption,DejaVu Sans,36,&H00FFFFFF,&H000000FF,&H000F172A,&HB80F172A,1,0,0,0,100,100,0,0,3,12,0,2,140,140,38,1",
    "",
    "[Events]",
    "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
    `Dialogue: 1,${formatAssTime(0)},${formatAssTime(introEnd)},IntroTitle,,0,0,0,,${siteTitle}`,
    `Dialogue: 1,${formatAssTime(0)},${formatAssTime(introEnd)},IntroSub,,0,0,0,,${tagline}`,
    `Dialogue: 1,${formatAssTime(closingStart)},${formatAssTime(durationSec)},ClosingCTA,,0,0,0,,Get started at ${siteUrl}`,
  ];

  // Emit ALL timed subtitle cues in exact sync with voiceover audio (from 0.00s to end)
  for (const cue of project.voiceover.cues) {
    const start = Math.max(0, cue.startSec);
    const end = Math.min(durationSec, cue.endSec);
    if (end > start + 0.15 && cue.text.trim()) {
      lines.push(
        `Dialogue: 0,${formatAssTime(start)},${formatAssTime(end)},Caption,,0,0,0,,${escapeAssText(
          cue.text
        )}`
      );
    }
  }

  return lines.join("\n") + "\n";
}

function buildVerticalAss(project: DemoProject, durationSec: number): string {
  const siteTitle = escapeAssText(project.analysis.siteName || project.name);
  const siteUrl = escapeAssText(project.url.replace(/^https?:\/\//, "").replace(/\/$/, ""));

  const lines: string[] = [
    "[Script Info]",
    "ScriptType: v4.00+",
    "PlayResX: 1080",
    "PlayResY: 1920",
    "WrapStyle: 0",
    "",
    "[V4+ Styles]",
    "Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding",
    "Style: TopTitle,DejaVu Sans,56,&H00FFFFFF,&H000000FF,&H000F172A,&H900F172A,1,0,0,0,100,100,0,0,1,2,1,8,48,48,56,1",
    "Style: TopUrl,DejaVu Sans,32,&H00F8BD38,&H000000FF,&H000F172A,&H900F172A,0,0,0,0,100,100,0,0,1,2,1,8,48,48,132,1",
    "Style: VCaption,DejaVu Sans,40,&H00FFFFFF,&H000000FF,&H000F172A,&HB80F172A,1,0,0,0,100,100,0,0,3,14,0,2,64,64,250,1",
    "",
    "[Events]",
    "Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text",
    `Dialogue: 1,${formatAssTime(0)},${formatAssTime(durationSec)},TopTitle,,0,0,0,,${siteTitle}`,
    `Dialogue: 1,${formatAssTime(0)},${formatAssTime(durationSec)},TopUrl,,0,0,0,,${siteUrl}`,
  ];

  for (const cue of project.voiceover.cues) {
    const start = Math.max(0, cue.startSec);
    const end = Math.min(durationSec, cue.endSec);
    if (end > start + 0.15 && cue.text.trim()) {
      lines.push(
        `Dialogue: 0,${formatAssTime(start)},${formatAssTime(end)},VCaption,,0,0,0,,${escapeAssText(
          cue.text
        )}`
      );
    }
  }

  return lines.join("\n") + "\n";
}

async function runFfmpeg(args: string[]): Promise<void> {
  if (!ffmpegPath) {
    throw new Error("ffmpeg-static binary not found");
  }
  await execFileAsync(ffmpegPath, args, { maxBuffer: 1024 * 1024 * 25 });
}

export async function runVideoRender(project: DemoProject): Promise<DemoProject> {
  await ensureProjectDirs(project.id);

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

  // Probe exact real durations so we NEVER cut off voiceover or multi-page recordings at 45s
  const audioDur = audioExists && audioAbs ? await probeDurationSec(audioAbs) : null;
  const recDur = recordingExists && recordingAbs ? await probeDurationSec(recordingAbs) : null;
  const storyboardDur = project.storyboard.reduce((m, s) => Math.max(m, s.endSec), 0) || 60;

  let targetDuration: number;
  if (audioDur && audioDur > 1) {
    // Match exact voiceover duration + 0.8s clean tail so no spoken words are ever cut off
    targetDuration = Number((audioDur + 0.8).toFixed(2));
  } else if (recDur && recDur > 1) {
    targetDuration = Number(recDur.toFixed(2));
  } else {
    targetDuration = Math.max(15, storyboardDur);
  }

  appendLog(
    project,
    "render",
    "info",
    `Rendering ${targetDuration}s H.264 MP4s (voiceover: ${audioDur ?? "none"}s, recording: ${
      recDur ?? "none"
    }s) in 1920×1080 & 1080×1920 with synced captions...`
  );

  const landscapeRel =
    project.durationPreset === "extended-120s"
      ? "exports/extended-16x9.mp4"
      : "exports/demo-16x9.mp4";
  const landscapeAbs = getProjectFile(project.id, landscapeRel);

  const verticalRel = "exports/social-9x16.mp4";
  const verticalAbs = getProjectFile(project.id, verticalRel);

  const landscapeAssAbs = getProjectFile(project.id, "exports", "_landscape-overlay.ass");
  const verticalAssAbs = getProjectFile(project.id, "exports", "_vertical-overlay.ass");
  await fs.writeFile(landscapeAssAbs, buildLandscapeAss(project, targetDuration), "utf-8");
  await fs.writeFile(verticalAssAbs, buildVerticalAss(project, targetDuration), "utf-8");

  try {
    // 1. Render 16:9 Landscape MP4 (1920x1080, 30fps, H.264)
    const landscapeInputs: string[] = [];
    let baseFilter = "";

    if (recordingExists && recordingAbs) {
      // Gently time-fit multi-page recording to match targetDuration so every filmed page is shown cleanly
      let ptsFilter = "";
      let needsLoop = true;
      if (recDur && recDur > 1) {
        const ratio = targetDuration / recDur;
        const ptsFactor = Math.max(0.4, Math.min(1.5, ratio));
        ptsFilter = `setpts=${ptsFactor.toFixed(4)}*PTS,`;
        // Only loop if the time-fitted recording is still shorter than targetDuration
        needsLoop = recDur * ptsFactor < targetDuration - 0.25;
      }
      if (needsLoop) {
        landscapeInputs.push("-stream_loop", "-1", "-i", recordingAbs);
      } else {
        landscapeInputs.push("-i", recordingAbs);
      }
      baseFilter = `${ptsFilter}scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2:color=#0f172a,fps=30,format=yuv420p`;
    } else if (heroShotAbs && existsSync(/*turbopackIgnore: true*/ heroShotAbs)) {
      landscapeInputs.push("-loop", "1", "-i", heroShotAbs);
      baseFilter =
        "scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2:color=#0f172a,fps=30,format=yuv420p";
    } else {
      landscapeInputs.push("-f", "lavfi", "-i", "color=c=#0f172a:s=1920x1080:r=30");
      baseFilter = "format=yuv420p";
    }

    if (audioExists && audioAbs) {
      landscapeInputs.push("-i", audioAbs);
    } else {
      landscapeInputs.push("-f", "lavfi", "-i", "anullsrc=r=44100:cl=stereo");
    }

    const introEnd = Math.min(4.5, targetDuration * 0.2);
    const closingStart = Math.max(introEnd + 1, targetDuration - 5);

    const overlayChain = [
      baseFilter,
      // Top banner backdrop for Intro (0..introEnd) and Closing CTA (closingStart..end)
      `drawbox=x=0:y=0:w=iw:h=124:color=#0f172a@0.78:t=fill:enable='between(t,0,${introEnd.toFixed(
        2
      )})+gte(t,${closingStart.toFixed(2)})'`,
      `ass='${escapeFilterPath(landscapeAssAbs)}'`,
    ].join(",");

    await runFfmpeg([
      "-y",
      ...landscapeInputs,
      "-t",
      String(targetDuration),
      "-vf",
      overlayChain,
      "-map",
      "0:v:0",
      "-map",
      "1:a:0",
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-crf",
      "23",
      "-r",
      "30",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      "-b:a",
      "128k",
      "-movflags",
      "+faststart",
      landscapeAbs,
    ]);

    // 2. Render 9:16 Vertical Social MP4 (1080x1920, 30fps, H.264) for Reels & Shorts
    // Use clean scaled video without duplicating landscape captions by sourcing original video + vertical ASS
    const verticalInputs: string[] = [];
    let vPreFilter = "";
    if (recordingExists && recordingAbs) {
      let ptsFilter = "";
      let needsLoop = true;
      if (recDur && recDur > 1) {
        const ratio = targetDuration / recDur;
        const ptsFactor = Math.max(0.4, Math.min(1.5, ratio));
        ptsFilter = `setpts=${ptsFactor.toFixed(4)}*PTS,`;
        needsLoop = recDur * ptsFactor < targetDuration - 0.25;
      }
      if (needsLoop) {
        verticalInputs.push("-stream_loop", "-1", "-i", recordingAbs);
      } else {
        verticalInputs.push("-i", recordingAbs);
      }
      vPreFilter = ptsFilter;
    } else if (heroShotAbs && existsSync(/*turbopackIgnore: true*/ heroShotAbs)) {
      verticalInputs.push("-loop", "1", "-i", heroShotAbs);
    } else {
      verticalInputs.push("-f", "lavfi", "-i", "color=c=#0f172a:s=1920x1080:r=30");
    }

    if (audioExists && audioAbs) {
      verticalInputs.push("-i", audioAbs);
    } else {
      verticalInputs.push("-f", "lavfi", "-i", "anullsrc=r=44100:cl=stereo");
    }

    const verticalFilter = [
      `[0:v]${vPreFilter}split=2[bg][fg]`,
      "[bg]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,boxblur=20:5[bgblur]",
      "[fg]scale=1040:-2[fgscaled]",
      `[bgblur][fgscaled]overlay=(W-w)/2:(H-h)/2,fps=30,format=yuv420p,drawbox=x=0:y=0:w=iw:h=215:color=#0f172a@0.72:t=fill,ass='${escapeFilterPath(
        verticalAssAbs
      )}'[vout]`,
    ].join(";");

    await runFfmpeg([
      "-y",
      ...verticalInputs,
      "-t",
      String(targetDuration),
      "-filter_complex",
      verticalFilter,
      "-map",
      "[vout]",
      "-map",
      "1:a:0",
      "-c:v",
      "libx264",
      "-preset",
      "veryfast",
      "-crf",
      "24",
      "-r",
      "30",
      "-pix_fmt",
      "yuv420p",
      "-c:a",
      "aac",
      "-b:a",
      "128k",
      "-movflags",
      "+faststart",
      verticalAbs,
    ]);

    await fs.rm(landscapeAssAbs, { force: true }).catch(() => {});
    await fs.rm(verticalAssAbs, { force: true }).catch(() => {});

    // 3. Ensure thumbnail exists
    if (!project.deliverables.thumbnailPng && heroShotAbs && existsSync(/*turbopackIgnore: true*/ heroShotAbs)) {
      const thumbRel = "exports/thumbnail.png";
      await fs.copyFile(heroShotAbs, getProjectFile(project.id, thumbRel));
      project.deliverables.thumbnailPng = thumbRel;
    }

    // 4. Write final script & editable project bundle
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
    project.deliverables.renderEngine = "ffmpeg";
    project.deliverables.renderedAt = new Date().toISOString();

    project.qaChecklist = project.qaChecklist.map((q) =>
      q.id === "qa-mp4" ? { ...q, checked: true } : q
    );

    appendLog(
      project,
      "render",
      "success",
      `Exported ${targetDuration}s H.264 MP4 deliverables: ${landscapeRel} (1920×1080) & ${verticalRel} (1080×1920).`
    );

    return saveProject(project);
  } catch (err) {
    await fs.rm(landscapeAssAbs, { force: true }).catch(() => {});
    await fs.rm(verticalAssAbs, { force: true }).catch(() => {});
    const message = err instanceof Error ? err.message : String(err);
    appendLog(project, "render", "error", `FFmpeg render failed: ${message}`);
    await saveProject(project);
    throw err;
  }
}
