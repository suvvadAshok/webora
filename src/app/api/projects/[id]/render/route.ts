import { NextResponse } from "next/server";
import { getProject } from "@/lib/store";
import { runVideoRender } from "@/lib/pipeline/renderer";
import { runHyperFramesRender } from "@/lib/pipeline/hyperframes-renderer";
import type { HyperFramesQuality, RenderEngine, ShotcraftBgmTrack } from "@/lib/types";

const VALID_BGM: ShotcraftBgmTrack[] = ["none", "house-vibez", "cat-walk", "tonight-hiphop"];

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const project = await getProject(id);
  if (!project) {
    return NextResponse.json({ error: "Project not found" }, { status: 404 });
  }

  let engine: RenderEngine = "hyperframes";
  let quality: HyperFramesQuality = "looks";
  let enableSfx = true;
  let bgmTrack: ShotcraftBgmTrack = "house-vibez";
  try {
    const body = (await req.json().catch(() => ({}))) as {
      engine?: RenderEngine;
      quality?: HyperFramesQuality;
      enableSfx?: boolean;
      bgmTrack?: ShotcraftBgmTrack;
    };
    if (body.engine === "ffmpeg" || body.engine === "hyperframes") {
      engine = body.engine;
    }
    if (body.quality === "draft" || body.quality === "looks" || body.quality === "delivery") {
      quality = body.quality;
    }
    if (typeof body.enableSfx === "boolean") {
      enableSfx = body.enableSfx;
    }
    if (body.bgmTrack && VALID_BGM.includes(body.bgmTrack)) {
      bgmTrack = body.bgmTrack;
    }
  } catch {
    // use defaults
  }

  try {
    const updated =
      engine === "hyperframes"
        ? await runHyperFramesRender(project, { quality, enableSfx, bgmTrack })
        : await runVideoRender(project);
    return NextResponse.json({ project: updated });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Video render failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

