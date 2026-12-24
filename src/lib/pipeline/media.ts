import { execFile } from "node:child_process";
import { promisify } from "node:util";
import ffmpegPath from "ffmpeg-static";

const execFileAsync = promisify(execFile);

/**
 * Probes exact media duration in seconds using ffmpeg-static stderr output.
 */
export async function probeDurationSec(filePath: string): Promise<number | null> {
  if (!ffmpegPath) return null;
  try {
    await execFileAsync(ffmpegPath, ["-i", filePath], { maxBuffer: 1024 * 1024 * 4 });
    return null;
  } catch (err: unknown) {
    const stderr =
      typeof err === "object" && err !== null && "stderr" in err
        ? String((err as { stderr?: unknown }).stderr || "")
        : "";
    const match = stderr.match(/Duration:\s*(\d{2}):(\d{2}):(\d{2})\.(\d{2})/);
    if (!match) return null;
    const hrs = Number(match[1]);
    const mins = Number(match[2]);
    const secs = Number(match[3]);
    const cs = Number(match[4]);
    return Number((hrs * 3600 + mins * 60 + secs + cs / 100).toFixed(2));
  }
}

