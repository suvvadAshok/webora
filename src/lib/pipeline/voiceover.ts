import fs from "node:fs/promises";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import ffmpegPath from "ffmpeg-static";
import { MsEdgeTTS, OUTPUT_FORMAT } from "msedge-tts";
import type { DemoProject, SubtitleCue } from "../types";
import { appendLog, ensureProjectDirs, getProjectFile, saveProject } from "../store";
import { probeDurationSec } from "./media";

const execFileAsync = promisify(execFile);

export interface VoiceoverOptions {
  provider?: "edge-tts" | "openai" | "elevenlabs" | "local-fallback";
  voice?: string;
  apiKey?: string;
}

function formatSrtTime(seconds: number): string {
  const totalMs = Math.max(0, Math.round(seconds * 1000));
  const hrs = Math.floor(totalMs / 3600000);
  const mins = Math.floor((totalMs % 3600000) / 60000);
  const secs = Math.floor((totalMs % 60000) / 1000);
  const ms = totalMs % 1000;
  return `${String(hrs).padStart(2, "0")}:${String(mins).padStart(2, "0")}:${String(secs).padStart(
    2,
    "0"
  )},${String(ms).padStart(3, "0")}`;
}

export function buildSrtContent(cues: SubtitleCue[]): string {
  return cues
    .map(
      (cue) =>
        `${cue.index}\n${formatSrtTime(cue.startSec)} --> ${formatSrtTime(cue.endSec)}\n${cue.text.trim()}\n`
    )
    .join("\n");
}

/**
 * Splits a scene's narration into concise, readable caption chunks (max ~11 words per line)
 * and distributes timing proportionally by character length inside the exact [startSec, endSec]
 * spoken audio window of that scene.
 */
function splitSceneIntoSyncedCues(
  text: string,
  sceneStart: number,
  sceneEnd: number,
  startIndex: number
): SubtitleCue[] {
  const cleaned = text.replace(/\s+/g, " ").trim();
  if (!cleaned) return [];

  // Split by sentence boundaries first, then wrap long sentences into ~10-word phrases
  const rawSentences = cleaned.split(/(?<=[.!?])\s+/).filter(Boolean);
  const chunks: string[] = [];

  for (const sentence of rawSentences) {
    const words = sentence.split(/\s+/);
    if (words.length <= 12) {
      chunks.push(sentence);
    } else {
      const targetChunks = Math.ceil(words.length / 10);
      const wordsPerChunk = Math.ceil(words.length / targetChunks);
      for (let i = 0; i < words.length; i += wordsPerChunk) {
        chunks.push(words.slice(i, i + wordsPerChunk).join(" "));
      }
    }
  }

  const totalDur = Math.max(0.5, sceneEnd - sceneStart);
  const totalWeight = chunks.reduce((sum, c) => sum + Math.max(4, c.length), 0);

  let cursor = sceneStart;
  return chunks.map((chunk, i) => {
    const weight = Math.max(4, chunk.length);
    const dur = i === chunks.length - 1 ? sceneEnd - cursor : (totalDur * weight) / totalWeight;
    const cueStart = Number(cursor.toFixed(2));
    const cueEnd = Number(Math.min(sceneEnd, cursor + Math.max(0.4, dur)).toFixed(2));
    cursor = cueEnd;
    return {
      index: startIndex + i,
      startSec: cueStart,
      endSec: cueEnd,
      text: chunk,
    };
  });
}

async function generateEdgeTts(text: string, voice: string, outFile: string): Promise<boolean> {
  try {
    const tts = new MsEdgeTTS();
    await tts.setMetadata(voice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3);
    const outDir = path.dirname(outFile);
    await fs.mkdir(outDir, { recursive: true });
    const tmpDir = path.join(outDir, `_edge_tmp_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`);
    await fs.mkdir(tmpDir, { recursive: true });
    try {
      const result = await tts.toFile(tmpDir, text);
      const produced =
        typeof result === "string"
          ? result
          : (result as { audioFilePath?: string })?.audioFilePath || path.join(tmpDir, "audio.mp3");
      await fs.copyFile(produced, outFile);
      return true;
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
    }
  } catch {
    return false;
  }
}

async function generateOpenAiTts(
  text: string,
  voice: string,
  apiKey: string,
  outFile: string
): Promise<boolean> {
  try {
    const res = await fetch("https://api.openai.com/v1/audio/speech", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: "tts-1",
        voice: voice || "alloy",
        input: text,
      }),
    });
    if (!res.ok) return false;
    const buffer = Buffer.from(await res.arrayBuffer());
    await fs.writeFile(outFile, buffer);
    return true;
  } catch {
    return false;
  }
}

async function generateElevenLabsTts(
  text: string,
  voiceId: string,
  apiKey: string,
  outFile: string
): Promise<boolean> {
  try {
    const vid = voiceId || process.env.ELEVENLABS_VOICE_ID || "21m00Tcm4TlvDq8ikWAM";
    const res = await fetch(
      `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(vid)}`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "xi-api-key": apiKey,
        },
        body: JSON.stringify({
          text,
          model_id: "eleven_multilingual_v2",
        }),
      }
    );
    if (!res.ok) return false;
    const buffer = Buffer.from(await res.arrayBuffer());
    await fs.writeFile(outFile, buffer);
    return true;
  } catch {
    return false;
  }
}

async function generateSilentAudio(durationSec: number, outFile: string): Promise<void> {
  if (!ffmpegPath) throw new Error("FFmpeg binary not available");
  await execFileAsync(ffmpegPath, [
    "-y",
    "-f",
    "lavfi",
    "-i",
    "anullsrc=r=44100:cl=stereo",
    "-t",
    String(Math.max(0.2, durationSec)),
    "-c:a",
    "libmp3lame",
    "-b:a",
    "128k",
    outFile,
  ]);
}

async function synthesizeSegment(
  text: string,
  provider: "edge-tts" | "openai" | "elevenlabs" | "local-fallback",
  voice: string,
  apiKey: string | undefined,
  outFile: string
): Promise<boolean> {
  if (provider === "openai") {
    const key = apiKey || process.env.OPENAI_API_KEY;
    if (key) return generateOpenAiTts(text, voice, key, outFile);
    return false;
  }
  if (provider === "elevenlabs") {
    const key = apiKey || process.env.ELEVENLABS_API_KEY;
    if (key) return generateElevenLabsTts(text, voice, key, outFile);
    return false;
  }
  if (provider === "edge-tts") {
    return generateEdgeTts(text, voice, outFile);
  }
  return false;
}

export async function runVoiceoverGeneration(
  project: DemoProject,
  options: VoiceoverOptions = {}
): Promise<DemoProject> {
  await ensureProjectDirs(project.id);
  if (!ffmpegPath) throw new Error("FFmpeg binary not available");

  const requestedProvider = options.provider || project.voiceover.provider || "edge-tts";
  const voice = options.voice || project.voiceover.voice || "en-US-AriaNeural";

  const audioRel = "assets/audio/voiceover.mp3";
  const audioAbs = getProjectFile(project.id, audioRel);
  const segDir = getProjectFile(project.id, "assets", "audio", "_segments");
  await fs.mkdir(segDir, { recursive: true });

  appendLog(
    project,
    "voiceover",
    "info",
    `Synthesizing per-scene synced voiceover (${project.storyboard.length} scenes) via ${requestedProvider} (${voice})...`
  );

  const SCENE_GAP_SEC = 0.35;
  const pauseFile = path.join(segDir, "pause.mp3");
  await generateSilentAudio(SCENE_GAP_SEC, pauseFile);

  let usedProvider: DemoProject["voiceover"]["provider"] = requestedProvider;
  let anySucceeded = false;
  const concatInputs: string[] = [];
  const cues: SubtitleCue[] = [];
  let cursorSec = 0;

  try {
    const updatedStoryboard = [...project.storyboard];

    for (let i = 0; i < updatedStoryboard.length; i++) {
      const scene = updatedStoryboard[i];
      const segFile = path.join(segDir, `scene-${i + 1}.mp3`);
      const text = scene.voiceover.trim();
      const fallbackDur = Math.max(3, scene.endSec - scene.startSec || 5);

      let ok = false;
      if (text) {
        ok = await synthesizeSegment(text, requestedProvider, voice, options.apiKey, segFile);
      }
      if (ok) {
        anySucceeded = true;
      } else {
        await generateSilentAudio(fallbackDur, segFile);
      }

      const exactDur = (await probeDurationSec(segFile)) ?? fallbackDur;
      const sceneStart = Number(cursorSec.toFixed(2));
      const sceneEnd = Number((cursorSec + exactDur).toFixed(2));

      updatedStoryboard[i] = {
        ...scene,
        startSec: sceneStart,
        endSec: sceneEnd,
      };

      const sceneCues = splitSceneIntoSyncedCues(text, sceneStart, sceneEnd, cues.length + 1);
      cues.push(...sceneCues);

      concatInputs.push(segFile);
      cursorSec = sceneEnd;

      if (i < updatedStoryboard.length - 1) {
        concatInputs.push(pauseFile);
        cursorSec += SCENE_GAP_SEC;
      }
    }

    if (!anySucceeded) {
      usedProvider = "local-fallback";
      appendLog(
        project,
        "voiceover",
        "warn",
        `Primary TTS provider (${requestedProvider}) unavailable or offline. Generated silent placeholder track.`
      );
    }

    // Concatenate all scene audio clips + exact pauses with uniform 44100Hz stereo resampling
    const ffmpegArgs: string[] = ["-y"];
    for (const inp of concatInputs) {
      ffmpegArgs.push("-i", inp);
    }
    const filterParts = concatInputs.map(
      (_, idx) => `[${idx}:a]aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo[a${idx}]`
    );
    const concatStreamRefs = concatInputs.map((_, idx) => `[a${idx}]`).join("");
    const filterComplex = `${filterParts.join(";")};${concatStreamRefs}concat=n=${concatInputs.length}:v=0:a=1[outa]`;

    ffmpegArgs.push(
      "-filter_complex",
      filterComplex,
      "-map",
      "[outa]",
      "-c:a",
      "libmp3lame",
      "-b:a",
      "128k",
      audioAbs
    );

    await execFileAsync(ffmpegPath, ffmpegArgs, { maxBuffer: 1024 * 1024 * 20 });

    const finalDuration = (await probeDurationSec(audioAbs)) ?? Number(cursorSec.toFixed(2));

    const srtRel = "exports/subtitles.srt";
    await fs.writeFile(getProjectFile(project.id, srtRel), buildSrtContent(cues), "utf-8");

    project.storyboard = updatedStoryboard;
    project.voiceover = {
      provider: usedProvider,
      voice,
      audioPath: audioRel,
      srtPath: srtRel,
      durationSec: finalDuration,
      cues,
      generatedAt: new Date().toISOString(),
    };
    project.deliverables.voiceoverAudio = audioRel;
    project.deliverables.subtitleSrt = srtRel;

    appendLog(
      project,
      "voiceover",
      "success",
      `Synced voiceover (${usedProvider}, ${finalDuration}s exact duration) and ${cues.length} timed subtitle cues exported to ${srtRel}.`
    );

    return saveProject(project);
  } finally {
    await fs.rm(segDir, { recursive: true, force: true }).catch(() => {});
  }
}
