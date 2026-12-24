import { NextResponse } from "next/server";
import { getProject } from "@/lib/store";
import { runScriptGeneration } from "@/lib/pipeline/scriptwriter";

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
    const updated = await runScriptGeneration(project, {
      provider: body?.provider,
      apiKey: body?.apiKey,
    });
    return NextResponse.json({ project: updated });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Script generation failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

