import { NextResponse } from "next/server";
import { getProject } from "@/lib/store";
import { runScreenRecording } from "@/lib/pipeline/recorder";

export async function POST(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const project = await getProject(id);
  if (!project) {
    return NextResponse.json({ error: "Project not found" }, { status: 404 });
  }
  try {
    const updated = await runScreenRecording(project);
    return NextResponse.json({ project: updated });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Screen recording failed";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

