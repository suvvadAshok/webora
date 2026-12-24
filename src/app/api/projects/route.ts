import { NextResponse } from "next/server";
import { createProject, listProjects } from "@/lib/store";
import type { CreateProjectInput } from "@/lib/types";

export async function GET() {
  try {
    const projects = await listProjects();
    return NextResponse.json({ projects });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to list projects";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as CreateProjectInput;
    if (!body?.url) {
      return NextResponse.json({ error: "Website URL is required" }, { status: 400 });
    }
    const project = await createProject(body);
    return NextResponse.json({ project }, { status: 201 });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to create project";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}

