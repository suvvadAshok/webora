import { NextResponse } from "next/server";
import { getProject } from "@/lib/store";
import { runVoiceoverGeneration } from "@/lib/pipeline/voiceover";

export async function POST(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const project = await getProject(id);
  if (!project) {
    return NextResponse.json({ error: "Project not found" }, { status: 404 });
  }
  try {
    const body = await req.json().catch(() => ({}));
    const updated = await runVoiceoverGeneration(project, {
      provider: body?.provider,
      voice: body?.voice,
      apiKey: body?.apiKey,
    });
    return NextResponse.json({ project: updated });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Voiceover generation failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

