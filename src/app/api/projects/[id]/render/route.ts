import { NextResponse } from "next/server";
import { getProject } from "@/lib/store";
import { runVideoRender } from "@/lib/pipeline/renderer";
import { runHyperFramesRender } from "@/lib/pipeline/hyperframes-renderer";
import type { HyperFramesQuality, RenderEngine } from "@/lib/types";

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
  try {
    const body = (await req.json().catch(() => ({}))) as {
      engine?: RenderEngine;
      quality?: HyperFramesQuality;
    };
    if (body.engine === "ffmpeg" || body.engine === "hyperframes") {
      engine = body.engine;
    }
    if (body.quality === "draft" || body.quality === "looks" || body.quality === "delivery") {
      quality = body.quality;
    }
  } catch {
    // use defaults
  }

  try {
    const updated =
      engine === "hyperframes"
        ? await runHyperFramesRender(project, { quality })
        : await runVideoRender(project);
    return NextResponse.json({ project: updated });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Video render failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

