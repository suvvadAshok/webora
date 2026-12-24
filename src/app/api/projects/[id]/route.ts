import { NextResponse } from "next/server";
import { deleteProject, getProject, saveProject } from "@/lib/store";
import type { DemoProject } from "@/lib/types";

export async function GET(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const project = await getProject(id);
  if (!project) {
    return NextResponse.json({ error: "Project not found" }, { status: 404 });
  }
  return NextResponse.json({ project });
}

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const existing = await getProject(id);
  if (!existing) {
    return NextResponse.json({ error: "Project not found" }, { status: 404 });
  }
  try {
    const patch = (await req.json()) as Partial<DemoProject>;
    const updated: DemoProject = {
      ...existing,
      ...patch,
      id: existing.id,
      createdAt: existing.createdAt,
      analysis: patch.analysis ? { ...existing.analysis, ...patch.analysis } : existing.analysis,
      userContext: patch.userContext
        ? { ...(existing.userContext || {}), ...patch.userContext } as DemoProject["userContext"]
        : existing.userContext,
      voiceover: patch.voiceover ? { ...existing.voiceover, ...patch.voiceover } : existing.voiceover,
      deliverables: patch.deliverables
        ? { ...existing.deliverables, ...patch.deliverables }
        : existing.deliverables,
    };
    const saved = await saveProject(updated);
    return NextResponse.json({ project: saved });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to update project";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

export async function DELETE(
  _req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const ok = await deleteProject(id);
  if (!ok) {
    return NextResponse.json({ error: "Failed to delete project" }, { status: 500 });
  }
  return NextResponse.json({ deleted: true });
}

