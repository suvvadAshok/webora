import fs from "node:fs/promises";
import type { DemoProject, StoryboardScene } from "../types";
import { appendLog, defaultUserContext, ensureProjectDirs, getProjectFile, saveProject } from "../store";

interface ScriptOptions {
  provider?: "auto" | "local" | "gemini" | "openai";
  apiKey?: string;
}

function buildLocalStoryboard(project: DemoProject): StoryboardScene[] {
  const { analysis, features, url, durationPreset } = project;
  const ctx = defaultUserContext(project.userContext);
  const extended = durationPreset === "extended-120s";
  const scale = extended ? 2 : 1;
  const siteName = analysis.siteName || project.name;
  const cleanHost = url.replace(/^https?:\/\//, "").replace(/\/$/, "");
  const verified = features.filter((f) => f.verified);
  const topFeatures = verified.slice(0, extended ? 4 : 3);
  const pages = (analysis.pages || []).filter((p) => p.includeInVideo !== false);
  const subPages = pages.filter((p) => p.path !== "/");
  const primaryCta = ctx.preferredCta || analysis.ctaButtons[0] || "Get Started";
  const desktopShots = analysis.screenshots.filter((s) => s.viewport === "desktop");

  const introTagline = (
    ctx.productSummary ||
    analysis.tagline ||
    analysis.description ||
    "a smarter way to get results online"
  )
    .replace(/\.$/, "")
    .slice(0, 130);

  const problemLine = ctx.problemSolved
    ? `${ctx.problemSolved.replace(/\.$/, "")}. That is why ${siteName} was built.`
    : `Finding a clear, dependable solution for ${project.targetAudience
        .slice(0, 2)
        .join(" and ")
        .toLowerCase()} can be complicated. That is why ${siteName} brings everything together in one place.`;

  const overviewVoiceover =
    subPages.length > 0
      ? `Across ${siteName}, everything is neatly organised — from the homepage to dedicated sections like ${subPages
          .slice(0, 3)
          .map((p) => p.h1 || p.path.replace(/^\//, ""))
          .join(", ")}.`
      : `Everything you need on ${siteName} is organised in one clean, intuitive platform so you can find what matters immediately.`;

  const featureVoiceover = ctx.keyFeaturesFocus
    ? `${ctx.keyFeaturesFocus.replace(/\.$/, "")}. ${
        topFeatures.length > 0
          ? `Explore ${topFeatures
              .slice(0, 2)
              .map((f) => f.name)
              .join(" and ")} directly inside the live website.`
          : ""
      }`.trim()
    : topFeatures.length >= 3
    ? `With ${topFeatures[0].name}, ${topFeatures[0].purpose.replace(/\.$/, "")}. Navigate to ${
        topFeatures[1].name
      } to ${topFeatures[1].purpose.replace(/\.$/, "").toLowerCase()}. And ${
        topFeatures[2].name
      } delivers clear outcomes right in the platform.`
    : topFeatures.length > 0
    ? topFeatures.map((f) => `${f.name}: ${f.purpose.replace(/\.$/, "")}.`).join(" ")
    : `Explore the verified capabilities across ${siteName}, designed to save time and deliver clear outcomes.`;

  const journeyPathText =
    pages.length > 1
      ? pages
          .slice(0, 4)
          .map((p) => p.path)
          .join(" → ")
      : `Homepage → ${primaryCta}`;

  return [
    {
      id: "scene-1",
      key: "introduction",
      title: "Scene 1: Introduction",
      objective: "Capture attention.",
      startSec: 0,
      endSec: 5 * scale,
      visualNotes: [
        `Opening brand bar with ${siteName} logo and brand palette (${analysis.primaryColor})`,
        `Display headline: "${introTagline.slice(0, 80)}"`,
        `Tone: ${ctx.tone}`,
      ],
      voiceover: `Introducing ${siteName} — ${introTagline}.`,
      onScreenText: siteName,
      screenshotPath: desktopShots[0]?.relativePath,
    },
    {
      id: "scene-2",
      key: "problem",
      title: "Scene 2: The Problem",
      objective: "Explain why the product exists.",
      startSec: 5 * scale,
      endSec: 12 * scale,
      visualNotes: [
        `Frame the challenge for ${project.targetAudience.join(" & ")}`,
        "Smooth transition from problem framing into the live website",
        `Introduce ${siteName} as the focused solution`,
      ],
      voiceover: problemLine,
      onScreenText: "Built for clarity & results",
      screenshotPath: desktopShots[0]?.relativePath,
    },
    {
      id: "scene-3",
      key: "overview",
      title: "Scene 3: Website Overview",
      objective: "Show the actual multi-page website interface.",
      startSec: 12 * scale,
      endSec: 20 * scale,
      visualNotes: [
        `Open ${cleanHost} homepage at 1920×1080`,
        pages.length > 1
          ? `Walk through key pages: ${pages.map((p) => p.path).join(", ")}`
          : analysis.navigationItems.length > 0
          ? `Highlight top navigation: ${analysis.navigationItems
              .slice(0, 4)
              .map((n) => n.label)
              .join(", ")}`
          : "Pan smoothly across the homepage layout",
        `Highlight primary action: "${primaryCta}"`,
      ],
      voiceover: overviewVoiceover,
      onScreenText: pages.length > 1 ? `${pages.length} Key Website Sections` : "Clean & intuitive platform",
      screenshotPath: desktopShots[1]?.relativePath || desktopShots[0]?.relativePath,
    },
    {
      id: "scene-4",
      key: "features",
      title: "Scene 4: Main Features",
      objective: "Demonstrate the most valuable verified features across pages.",
      startSec: 20 * scale,
      endSec: 38 * scale,
      visualNotes:
        topFeatures.length > 0
          ? topFeatures.map(
              (f, idx) =>
                `Feature ${idx + 1}${f.pagePath ? ` (${f.pagePath})` : ""}: ${f.name} — ${
                  f.userInteraction
                }`
            )
          : ["Demonstrate verified sections and interactive features across the site"],
      voiceover: featureVoiceover,
      onScreenText: topFeatures.map((f) => f.name).slice(0, 3).join(" • ") || "Key Features",
      screenshotPath: desktopShots[2]?.relativePath || desktopShots[1]?.relativePath || desktopShots[0]?.relativePath,
    },
    {
      id: "scene-5",
      key: "how-it-works",
      title: "Scene 5: How It Works",
      objective: "Explain the primary multi-page user journey.",
      startSec: 38 * scale,
      endSec: 50 * scale,
      visualNotes: [
        `Multi-page journey: ${journeyPathText}`,
        `1. Visitor opens ${cleanHost}`,
        `2. Explores ${subPages[0]?.path || "core sections"} and selects "${primaryCta}"`,
        "3. Completes the guided flow and sees the result",
      ],
      voiceover: `Getting started is simple: explore ${siteName}, navigate through ${
        subPages[0]?.h1 || "the key sections"
      }, click ${primaryCta}, and take the next step in minutes.`,
      onScreenText: `Start with "${primaryCta}"`,
      screenshotPath: desktopShots[3]?.relativePath || desktopShots[1]?.relativePath || desktopShots[0]?.relativePath,
    },
    {
      id: "scene-6",
      key: "closing",
      title: "Scene 6: Closing",
      objective: "Encourage the audience to take action.",
      startSec: 50 * scale,
      endSec: 60 * scale,
      visualNotes: [
        `${siteName} branding and tagline`,
        `Display URL: ${cleanHost}`,
        `Clear CTA: "${primaryCta}"`,
      ],
      voiceover: `Ready to experience ${siteName}? Visit ${cleanHost} and ${primaryCta.toLowerCase()} today.`,
      onScreenText: `Visit ${cleanHost}`,
      screenshotPath: desktopShots[0]?.relativePath,
    },
  ];
}

async function generateWithLLM(
  project: DemoProject,
  provider: "gemini" | "openai",
  apiKey: string
): Promise<StoryboardScene[] | null> {
  const ctx = defaultUserContext(project.userContext);
  const verifiedFeatures = project.features.filter((f) => f.verified);
  const pages = (project.analysis.pages || []).filter((p) => p.includeInVideo !== false);
  const extended = project.durationPreset === "extended-120s";
  const targetSec = extended ? 120 : 60;

  const prompt = `You are an expert SaaS product demo video director.
Strictly follow these rules:
- Use ONLY the verified multi-page website information and user context provided below.
- Do NOT invent features, metrics, user results, or testimonials.
- Return ONLY a valid JSON array of 6 scenes with keys: introduction, problem, overview, features, how-it-works, closing.
- Total duration: ${targetSec} seconds.
- Target audience: ${project.targetAudience.join(", ")}.
- Preferred tone: ${ctx.tone}.

User-Provided Context (honor this closely):
- Product Summary: ${ctx.productSummary || "(not provided — use verified DOM)"}
- Problem Solved: ${ctx.problemSolved || "(not provided — infer carefully from verified DOM)"}
- Key Features / Journey to Highlight: ${ctx.keyFeaturesFocus || "(not provided)"}
- Preferred CTA: ${ctx.preferredCta || "(use verified CTA)"}

Verified Multi-Page Website Analysis:
- Name: ${project.analysis.siteName}
- URL: ${project.url}
- Tagline: ${project.analysis.tagline}
- Description: ${project.analysis.description}
- Crawled Pages (${pages.length}): ${JSON.stringify(
    pages.map((p) => ({
      path: p.path,
      title: p.title,
      h1: p.h1,
      summary: p.summary,
      headings: p.headings.slice(0, 5),
      ctas: p.ctaButtons.slice(0, 4),
    }))
  )}
- Verified Features: ${JSON.stringify(
    verifiedFeatures.map((f) => ({
      name: f.name,
      page: f.pagePath || "/",
      purpose: f.purpose,
      interaction: f.userInteraction,
      result: f.expectedResult,
    }))
  )}

Each array element MUST match:
{
  "key": "introduction" | "problem" | "overview" | "features" | "how-it-works" | "closing",
  "title": "Scene N: ...",
  "objective": "...",
  "startSec": number,
  "endSec": number,
  "visualNotes": ["...", "..."],
  "voiceover": "natural spoken narration fitting the scene duration",
  "onScreenText": "short 3-6 word caption/overlay"
}`;

  try {
    let text = "";
    if (provider === "gemini") {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${encodeURIComponent(
          apiKey
        )}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: { responseMimeType: "application/json" },
          }),
        }
      );
      if (!res.ok) return null;
      const data = await res.json();
      text = data?.candidates?.[0]?.content?.parts?.[0]?.text || "";
    } else {
      const res = await fetch("https://api.openai.com/v1/chat/completions", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model: "gpt-4o-mini",
          messages: [
            { role: "system", content: "Return strictly valid JSON array." },
            { role: "user", content: prompt },
          ],
          temperature: 0.4,
        }),
      });
      if (!res.ok) return null;
      const data = await res.json();
      text = data?.choices?.[0]?.message?.content || "";
    }

    const jsonMatch = text.match(/\[[\s\S]*\]/);
    if (!jsonMatch) return null;
    const parsed = JSON.parse(jsonMatch[0]) as Array<Partial<StoryboardScene>>;
    if (!Array.isArray(parsed) || parsed.length < 6) return null;

    const fallback = buildLocalStoryboard(project);
    return fallback.map((base, idx) => {
      const item = parsed[idx] || {};
      return {
        ...base,
        title: item.title || base.title,
        objective: item.objective || base.objective,
        startSec: typeof item.startSec === "number" ? item.startSec : base.startSec,
        endSec: typeof item.endSec === "number" ? item.endSec : base.endSec,
        visualNotes:
          Array.isArray(item.visualNotes) && item.visualNotes.length > 0
            ? item.visualNotes.map(String)
            : base.visualNotes,
        voiceover: item.voiceover || base.voiceover,
        onScreenText: item.onScreenText || base.onScreenText,
      };
    });
  } catch {
    return null;
  }
}

export function renderScriptMarkdown(project: DemoProject): string {
  const ctx = defaultUserContext(project.userContext);
  const pages = project.analysis.pages || [];
  const lines: string[] = [
    `# ${project.name} — Product Demo Script & Storyboard`,
    "",
    `- **Website URL:** ${project.url}`,
    `- **Target Audience:** ${project.targetAudience.join(", ")}`,
    `- **Tone:** ${ctx.tone}`,
    `- **Duration Preset:** ${
      project.durationPreset === "extended-120s" ? "90–120 seconds (Extended)" : "45–60 seconds (Main)"
    }`,
    `- **Brand Colours:** Primary \`${project.analysis.primaryColor}\` | Accent \`${project.analysis.accentColor}\``,
    "",
  ];

  if (ctx.productSummary || ctx.problemSolved || ctx.keyFeaturesFocus || ctx.preferredCta) {
    lines.push("## User Creative Brief");
    lines.push("");
    if (ctx.productSummary) lines.push(`- **Product Summary:** ${ctx.productSummary}`);
    if (ctx.problemSolved) lines.push(`- **Problem Solved:** ${ctx.problemSolved}`);
    if (ctx.keyFeaturesFocus) lines.push(`- **Must-Highlight Focus:** ${ctx.keyFeaturesFocus}`);
    if (ctx.preferredCta) lines.push(`- **Preferred CTA:** ${ctx.preferredCta}`);
    lines.push("");
  }

  if (pages.length > 0) {
    lines.push("## Crawled Website Pages");
    lines.push("");
    lines.push("| Path | Page Title | Included in Video |");
    lines.push("|---|---|---|");
    for (const p of pages) {
      lines.push(`| \`${p.path}\` | ${p.h1 || p.title} | ${p.includeInVideo ? "Yes" : "No"} |`);
    }
    lines.push("");
  }

  lines.push("## Verified Features");
  lines.push("");
  lines.push("| Feature | Page | Purpose | User Interaction | Priority |");
  lines.push("|---|---|---|---|---|");
  for (const f of project.features.filter((x) => x.verified)) {
    lines.push(
      `| ${f.name} | \`${f.pagePath || "/"}\` | ${f.purpose} | ${f.userInteraction} | ${f.priority} |`
    );
  }
  lines.push("");
  lines.push("## Scene-by-Scene Storyboard");
  lines.push("");

  for (const scene of project.storyboard) {
    lines.push(`### ${scene.title} (${scene.startSec}s–${scene.endSec}s)`);
    lines.push(`**Objective:** ${scene.objective}`);
    lines.push("");
    lines.push("**Visuals:**");
    for (const note of scene.visualNotes) {
      lines.push(`- ${note}`);
    }
    lines.push("");
    lines.push(`**On-Screen Text:** ${scene.onScreenText}`);
    lines.push("");
    lines.push(`**Voiceover:** "${scene.voiceover}"`);
    lines.push("");
  }

  return lines.join("\n");
}

export async function runScriptGeneration(
  project: DemoProject,
  options: ScriptOptions = {}
): Promise<DemoProject> {
  await ensureProjectDirs(project.id);

  const geminiKey = options.apiKey || process.env.GEMINI_API_KEY;
  const openaiKey = options.apiKey || process.env.OPENAI_API_KEY;

  let providerUsed = "local-verified-template";
  let scenes: StoryboardScene[] | null = null;

  if (
    (options.provider === "gemini" ||
      (options.provider !== "local" && options.provider !== "openai" && geminiKey)) &&
    geminiKey
  ) {
    appendLog(project, "script", "info", "Generating multi-page storyboard & script via Gemini API...");
    scenes = await generateWithLLM(project, "gemini", geminiKey);
    if (scenes) providerUsed = "gemini";
  } else if (
    (options.provider === "openai" || (options.provider !== "local" && openaiKey)) &&
    openaiKey
  ) {
    appendLog(project, "script", "info", "Generating multi-page storyboard & script via OpenAI API...");
    scenes = await generateWithLLM(project, "openai", openaiKey);
    if (scenes) providerUsed = "openai";
  }

  if (!scenes) {
    appendLog(
      project,
      "script",
      "info",
      `Generating multi-page storyboard locally from ${(project.analysis.pages || []).length || 1} page(s) & user context...`
    );
    scenes = buildLocalStoryboard(project);
  }

  project.storyboard = scenes;

  const mdRel = "exports/script-storyboard.md";
  await fs.writeFile(getProjectFile(project.id, mdRel), renderScriptMarkdown(project), "utf-8");
  project.deliverables.scriptStoryboardMd = mdRel;

  appendLog(
    project,
    "script",
    "success",
    `Generated 6-scene multi-page storyboard (${providerUsed}) and exported ${mdRel}.`
  );

  return saveProject(project);
}
