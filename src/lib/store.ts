import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";
import type {
  CreateProjectInput,
  DemoProject,
  InspectionChecklistItem,
  PipelineLogEntry,
  PipelineStage,
  QAChecklistItem,
  StoryboardScene,
  TargetAudience,
  UserBriefContext,
} from "./types";

export function defaultUserContext(partial?: Partial<UserBriefContext>): UserBriefContext {
  return {
    productSummary: partial?.productSummary?.trim() || "",
    problemSolved: partial?.problemSolved?.trim() || "",
    keyFeaturesFocus: partial?.keyFeaturesFocus?.trim() || "",
    keyPages: Array.isArray(partial?.keyPages)
      ? partial.keyPages.map((p) => p.trim()).filter(Boolean)
      : [],
    maxPagesToCrawl:
      typeof partial?.maxPagesToCrawl === "number" && partial.maxPagesToCrawl >= 1
        ? Math.min(8, Math.max(1, Math.round(partial.maxPagesToCrawl)))
        : 5,
    preferredCta: partial?.preferredCta?.trim() || "",
    tone: partial?.tone || "Modern SaaS",
  };
}

const DATA_ROOT = path.join(process.cwd(), ".webora-data", "projects");

export function getProjectDir(projectId: string): string {
  const safeId = projectId.replace(/[^a-zA-Z0-9_-]/g, "");
  return path.join(DATA_ROOT, safeId);
}

export function getProjectFile(projectId: string, ...segments: string[]): string {
  const base = getProjectDir(projectId);
  const resolved = path.resolve(base, ...segments);
  if (!resolved.startsWith(path.resolve(base))) {
    throw new Error("Invalid file path outside project workspace");
  }
  return resolved;
}

export function defaultInspectionChecklist(): InspectionChecklistItem[] {
  return [
    { id: "visit-homepage", label: "Visit the website homepage", checked: false },
    { id: "main-purpose", label: "Understand the main purpose of the website", checked: false },
    { id: "target-audience", label: "Identify the target audience", checked: false },
    { id: "navigation", label: "Explore all important navigation items", checked: false },
    { id: "main-features", label: "Identify the main features", checked: false },
    { id: "primary-journey", label: "Test the primary user journey", checked: false },
    { id: "interactive-elements", label: "Inspect forms, buttons and interactive elements", checked: false },
    { id: "dashboard-account", label: "Check dashboard and account functionality, if available", checked: false },
    { id: "usps", label: "Identify unique selling points", checked: false },
    { id: "screenshots", label: "Capture actual website screenshots", checked: false },
    { id: "verify-features", label: "Verify every feature before mentioning it", checked: false },
  ];
}

export function defaultQAChecklist(): QAChecklistItem[] {
  return [
    // Content
    { id: "qa-purpose", category: "Content", label: "Website purpose is clear", checked: false },
    { id: "qa-features", category: "Content", label: "Features are accurate", checked: false },
    { id: "qa-journey", category: "Content", label: "User journey is understandable", checked: false },
    { id: "qa-vo-match", category: "Content", label: "Voiceover matches the visuals", checked: false },
    { id: "qa-cta", category: "Content", label: "CTA is visible", checked: false },
    // Visuals
    { id: "qa-readable", category: "Visuals", label: "Website text is readable", checked: false },
    { id: "qa-cursor", category: "Visuals", label: "No unnecessary cursor movements", checked: false },
    { id: "qa-privacy", category: "Visuals", label: "No personal information is exposed", checked: false },
    { id: "qa-transitions", category: "Visuals", label: "Transitions are smooth", checked: false },
    { id: "qa-branding", category: "Visuals", label: "Branding is consistent", checked: false },
    // Audio
    { id: "qa-vo-clear", category: "Audio", label: "Voiceover is clear", checked: false },
    { id: "qa-music-balance", category: "Audio", label: "Music does not overpower narration", checked: false },
    { id: "qa-no-distortion", category: "Audio", label: "No audio distortion", checked: false },
    { id: "qa-captions", category: "Audio", label: "Captions match narration", checked: false },
    // Final output
    { id: "qa-mp4", category: "Final output", label: "MP4 exported successfully", checked: false },
    { id: "qa-landscape", category: "Final output", label: "Landscape version (1920×1080) checked", checked: false },
    { id: "qa-vertical", category: "Final output", label: "Vertical version (1080×1920) checked", checked: false },
    { id: "qa-reviewed", category: "Final output", label: "Final video reviewed from beginning to end", checked: false },
  ];
}

export function defaultStoryboard(siteName: string, url: string, extended: boolean): StoryboardScene[] {
  const scale = extended ? 2 : 1;
  return [
    {
      id: "scene-1",
      key: "introduction",
      title: "Scene 1: Introduction",
      objective: "Capture attention.",
      startSec: 0,
      endSec: 5 * scale,
      visualNotes: [
        "Attractive opening animation",
        "Website logo and brand colours",
        "Website name and short product tagline",
      ],
      voiceover: `Introducing ${siteName} — a smarter way to get work done online.`,
      onScreenText: siteName,
    },
    {
      id: "scene-2",
      key: "problem",
      title: "Scene 2: The Problem",
      objective: "Explain why the product exists.",
      startSec: 5 * scale,
      endSec: 12 * scale,
      visualNotes: [
        "Highlight the core friction users commonly experience",
        "Clean visual transition into the website",
        "Introduce the website as the solution",
      ],
      voiceover: `Managing everyday workflows can be complicated. That's why ${siteName} was built.`,
      onScreenText: "A simpler way forward",
    },
    {
      id: "scene-3",
      key: "overview",
      title: "Scene 3: Website Overview",
      objective: "Show the actual interface.",
      startSec: 12 * scale,
      endSec: 20 * scale,
      visualNotes: [
        "Open the website homepage",
        "Show navigation and important sections",
        "Smoothly zoom into the main interface and highlight primary action",
      ],
      voiceover: "Everything you need is organised in one simple and intuitive platform.",
      onScreenText: "Clean & intuitive interface",
    },
    {
      id: "scene-4",
      key: "features",
      title: "Scene 4: Main Features",
      objective: "Demonstrate the most valuable verified features.",
      startSec: 20 * scale,
      endSec: 38 * scale,
      visualNotes: [
        "Demonstrate Feature 1 in action",
        "Transition smoothly to Feature 2",
        "Demonstrate Feature 3 and highlight real results",
      ],
      voiceover: `Explore the verified capabilities of ${siteName} designed to save time and deliver clear outcomes.`,
      onScreenText: "Verified Key Features",
    },
    {
      id: "scene-5",
      key: "how-it-works",
      title: "Scene 5: How It Works",
      objective: "Explain the primary user journey.",
      startSec: 38 * scale,
      endSec: 50 * scale,
      visualNotes: [
        "User opens the website",
        "User performs the primary action",
        "Website processes the request and displays the result",
      ],
      voiceover: "Simply get started, follow a few easy steps, and get the result you need.",
      onScreenText: "How it works",
    },
    {
      id: "scene-6",
      key: "closing",
      title: "Scene 6: Closing",
      objective: "Encourage the audience to take action.",
      startSec: 50 * scale,
      endSec: 60 * scale,
      visualNotes: [
        "Website logo and main tagline",
        "Website URL clearly displayed",
        "Clear call to action",
      ],
      voiceover: `Ready to experience ${siteName}? Visit ${url.replace(/^https?:\/\//, "")} and get started today.`,
      onScreenText: url.replace(/^https?:\/\//, ""),
    },
  ];
}

export function normalizeUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) throw new Error("Website URL is required");
  const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  const parsed = new URL(withProtocol);
  return parsed.toString();
}

export async function ensureProjectDirs(projectId: string): Promise<void> {
  const base = getProjectDir(projectId);
  await fs.mkdir(path.join(base, "assets", "screenshots"), { recursive: true });
  await fs.mkdir(path.join(base, "assets", "recordings"), { recursive: true });
  await fs.mkdir(path.join(base, "assets", "audio"), { recursive: true });
  await fs.mkdir(path.join(base, "exports"), { recursive: true });
}

export async function listProjects(): Promise<DemoProject[]> {
  try {
    await fs.mkdir(DATA_ROOT, { recursive: true });
    const entries = await fs.readdir(DATA_ROOT, { withFileTypes: true });
    const projects: DemoProject[] = [];
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const p = await getProject(entry.name);
      if (p) projects.push(p);
    }
    return projects.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  } catch {
    return [];
  }
}

export async function getProject(projectId: string): Promise<DemoProject | null> {
  try {
    const file = getProjectFile(projectId, "project.json");
    const raw = await fs.readFile(file, "utf-8");
    const parsed = JSON.parse(raw) as DemoProject;
    if (!parsed.userContext) {
      parsed.userContext = defaultUserContext();
    }
    if (!parsed.analysis.pages) {
      parsed.analysis.pages = [];
    }
    return parsed;
  } catch {
    return null;
  }
}

export async function saveProject(project: DemoProject): Promise<DemoProject> {
  await ensureProjectDirs(project.id);
  project.updatedAt = new Date().toISOString();
  const file = getProjectFile(project.id, "project.json");
  await fs.writeFile(file, JSON.stringify(project, null, 2), "utf-8");
  return project;
}

export function appendLog(
  project: DemoProject,
  stage: PipelineStage,
  level: PipelineLogEntry["level"],
  message: string
): void {
  project.logs.unshift({
    id: crypto.randomUUID(),
    stage,
    level,
    message,
    timestamp: new Date().toISOString(),
  });
  if (project.logs.length > 80) {
    project.logs = project.logs.slice(0, 80);
  }
}

export async function createProject(input: CreateProjectInput): Promise<DemoProject> {
  const url = normalizeUrl(input.url);
  const hostname = new URL(url).hostname.replace(/^www\./, "");
  const siteName =
    input.name?.trim() ||
    hostname
      .split(".")[0]
      .replace(/[-_]/g, " ")
      .replace(/\b\w/g, (c) => c.toUpperCase());

  const id = `${hostname.replace(/[^a-z0-9]/gi, "-").toLowerCase().slice(0, 24)}-${crypto
    .randomBytes(3)
    .toString("hex")}`;

  const now = new Date().toISOString();
  const targetAudience: TargetAudience[] =
    input.targetAudience && input.targetAudience.length > 0
      ? input.targetAudience
      : ["First-time visitors", "Potential customers"];
  const durationPreset = input.durationPreset ?? "main-60s";

  const project: DemoProject = {
    id,
    name: siteName,
    url,
    targetAudience,
    durationPreset,
    userContext: defaultUserContext(input.userContext),
    createdAt: now,
    updatedAt: now,
    analysis: {
      siteName,
      tagline: "",
      description: "",
      primaryColor: "#6366f1",
      accentColor: "#22d3ee",
      backgroundColor: "#0f172a",
      navigationItems: [],
      headings: [],
      ctaButtons: [],
      formsCount: 0,
      hasAuthOrDashboard: false,
      uniqueSellingPoints: [],
      limitations: [],
      pages: [],
      screenshots: [],
      checklist: defaultInspectionChecklist(),
    },
    features: [],
    storyboard: defaultStoryboard(siteName, url, durationPreset === "extended-120s"),
    recordings: [],
    voiceover: {
      provider: "edge-tts",
      voice: "en-US-AriaNeural",
      cues: [],
    },
    deliverables: {},
    qaChecklist: defaultQAChecklist(),
    logs: [
      {
        id: crypto.randomUUID(),
        stage: "analysis",
        level: "info",
        message: `Project created for ${url}. Ready to run Website Analysis.`,
        timestamp: now,
      },
    ],
  };

  return saveProject(project);
}

export async function deleteProject(projectId: string): Promise<boolean> {
  try {
    const dir = getProjectDir(projectId);
    await fs.rm(dir, { recursive: true, force: true });
    return true;
  } catch {
    return false;
  }
}

