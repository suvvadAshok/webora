import fs from "node:fs/promises";
import type { DemoProject, StoryboardScene } from "../types";
import { appendLog, defaultUserContext, ensureProjectDirs, getProjectFile, saveProject } from "../store";

interface ScriptOptions {
  provider?: "auto" | "local" | "gemini" | "openai";
  apiKey?: string;
}

const NOISE_CTA_RE =
  /^(close|cancel|back|←\s*back|continue|continue\s*→|menu|toggle|next|prev|skip|dismiss|accept|ok|done|send|voice|mute|play|pause|search|submit|\+\d+|×|✕)$/i;
const ACTION_CTA_RE =
  /\b(book|audit|start|get started|try|free|demo|schedule|contact|talk|pricing|plans?|services?|explore|learn|request|sign up|join|create|build|launch|download|watch|see|view|why|quote|consult)\b|→/i;

export function pickRealCtas(project: DemoProject): string[] {
  const ctx = defaultUserContext(project.userContext);
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (raw?: string) => {
    const clean = (raw || "").replace(/\s+/g, " ").trim();
    if (!clean || clean.length < 3 || clean.length > 42) return;
    if (NOISE_CTA_RE.test(clean) || /[▾▼⌄?]/.test(clean)) return;
    const k = clean.replace(/[→←]/g, "").trim().toLowerCase();
    if (!k || seen.has(k)) return;
    seen.add(k);
    out.push(clean);
  };

  if (ctx.preferredCta) add(ctx.preferredCta);
  for (const c of project.analysis.rankedCtas || []) add(c.label);

  // Clean fallback for existing projects inspected before rankedCtas existed
  const scoredFallback = [
    ...(project.analysis.ctaButtons || []),
    ...(project.analysis.navigationItems || []).map((n) => n.label),
  ]
    .filter((t) => t && !NOISE_CTA_RE.test(t.trim()) && !/[▾▼⌄?]/.test(t))
    .sort((a, b) => Number(ACTION_CTA_RE.test(b)) - Number(ACTION_CTA_RE.test(a)));

  for (const label of scoredFallback) add(label);
  if (out.length === 0) out.push("Get Started");
  return out.slice(0, 5);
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
  const importantSections = analysis.importantSections || [];
  const realCtas = pickRealCtas(project);
  const primaryCta = realCtas[0] || "Get Started";
  const secondaryCtas = realCtas.slice(1, 3);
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
    : `${analysis.description ? `${analysis.description.replace(/\.$/, "")}. ` : ""}${siteName} removes guesswork for ${project.targetAudience
        .slice(0, 2)
        .join(" and ")
        .toLowerCase()} by putting every key workflow and decision in one place.`;

  const sectionNames =
    importantSections.length > 0
      ? importantSections.slice(0, 3).map((s) => s.heading)
      : subPages.length > 0
      ? subPages.slice(0, 3).map((p) => p.h1 || p.path.replace(/^\//, ""))
      : analysis.headings.slice(1, 4);

  const overviewVoiceover =
    sectionNames.length > 0
      ? `On ${siteName}, every major section is structured for clarity — starting with ${sectionNames
          .slice(0, 3)
          .join(", ")}${
          secondaryCtas.length > 0
            ? `, with direct calls to action like ${secondaryCtas.join(" and ")} right where you need them`
            : ""
        }.`
      : `Everything on ${siteName} is organised in one clean, intuitive platform so you can evaluate offerings and take action immediately.`;

  const explainedSections =
    importantSections.length >= 2
      ? importantSections.slice(0, extended ? 4 : 3).map((s) => ({
          name: s.heading,
          detail: s.summary,
          cta: s.ctaLabel,
          page: s.pagePath,
        }))
      : topFeatures.map((f) => ({
          name: f.name,
          detail: f.purpose,
          cta: undefined,
          page: f.pagePath || "/",
        }));

  const featureVoiceover = ctx.keyFeaturesFocus
    ? `${ctx.keyFeaturesFocus.replace(/\.$/, "")}. ${
        explainedSections.length > 0
          ? `Inside ${explainedSections[0].name}, ${explainedSections[0].detail.replace(/\.$/, "")}.`
          : ""
      }`.trim()
    : explainedSections.length >= 2
    ? explainedSections
        .slice(0, 3)
        .map((s, idx) => {
          const cleanDetail = s.detail.replace(/\.$/, "").slice(0, 110);
          const ctaBit = s.cta ? ` Click "${s.cta}" to dive straight in.` : "";
          if (idx === 0) return `First, ${s.name}: ${cleanDetail}.${ctaBit}`;
          if (idx === 1) return `Next, ${s.name} — ${cleanDetail}.${ctaBit}`;
          return `And ${s.name} brings it all together: ${cleanDetail}.`;
        })
        .join(" ")
    : `Explore the verified sections across ${siteName}, each built to explain value clearly and guide visitors to take the next step.`;

  const journeyPathText =
    pages.length > 1
      ? `${pages
          .slice(0, 3)
          .map((p) => p.path)
          .join(" → ")} → ${primaryCta}`
      : `Homepage → ${primaryCta}`;

  return [
    {
      id: "scene-1",
      key: "introduction",
      title: "Scene 1: Introduction",
      objective: "Capture attention with brand identity, hero value prop, and primary CTA.",
      startSec: 0,
      endSec: 5 * scale,
      visualNotes: [
        `Opening letterpress wordmark for ${siteName} (${analysis.primaryColor})`,
        `2.5D hero spotlight macro on "${introTagline.slice(0, 72)}"`,
        `Highlight primary CTA: "${primaryCta}"`,
      ],
      voiceover: `Introducing ${siteName} — ${introTagline}.`,
      onScreenText: siteName,
      screenshotPath: desktopShots[0]?.relativePath,
    },
    {
      id: "scene-2",
      key: "problem",
      title: "Scene 2: The Problem & Value",
      objective: "Explain why the product exists and who it serves.",
      startSec: 5 * scale,
      endSec: 12 * scale,
      visualNotes: [
        `Kinetic editorial title card for ${project.targetAudience.join(" & ")}`,
        `Highlight core promise of ${siteName}`,
        `Transition into live multi-section walkthrough`,
      ],
      voiceover: problemLine,
      onScreenText: "Built for clarity & results",
      screenshotPath: desktopShots[0]?.relativePath,
    },
    {
      id: "scene-3",
      key: "overview",
      title: "Scene 3: Key Sections & Navigation",
      objective: "Walk through the most important sections and primary navigation CTAs.",
      startSec: 12 * scale,
      endSec: 20 * scale,
      visualNotes: [
        `2.5D camera pan across ${cleanHost} key sections: ${sectionNames.slice(0, 3).join(" • ") || "Homepage"}`,
        pages.length > 1
          ? `Showcase crawled pages: ${pages.map((p) => p.path).join(", ")}`
          : "Pan smoothly across the full-page layout",
        `Highlight top CTAs: ${realCtas.slice(0, 3).join(" · ")}`,
      ],
      voiceover: overviewVoiceover,
      onScreenText:
        sectionNames[0] ? sectionNames[0].slice(0, 42) : "Key Sections & Actions",
      screenshotPath: desktopShots[1]?.relativePath || desktopShots[0]?.relativePath,
    },
    {
      id: "scene-4",
      key: "features",
      title: "Scene 4: Important Sections & Capabilities",
      objective: "Explain the highest-value sections, features, and section CTAs.",
      startSec: 20 * scale,
      endSec: 38 * scale,
      visualNotes:
        explainedSections.length > 0
          ? explainedSections.map(
              (s, idx) =>
                `Section ${idx + 1} (${s.page}): ${s.name}${s.cta ? ` → CTA "${s.cta}"` : ""}`
            )
          : ["Demonstrate verified sections and interactive features across the site"],
      voiceover: featureVoiceover,
      onScreenText: explainedSections.map((s) => s.name).slice(0, 2).join(" • ") || "Key Capabilities",
      screenshotPath: desktopShots[2]?.relativePath || desktopShots[1]?.relativePath || desktopShots[0]?.relativePath,
    },
    {
      id: "scene-5",
      key: "how-it-works",
      title: "Scene 5: How It Works & CTAs",
      objective: "Show the exact step-by-step path from exploring sections to clicking the CTA.",
      startSec: 38 * scale,
      endSec: 50 * scale,
      visualNotes: [
        `Journey: ${journeyPathText}`,
        `Explore ${subPages[0]?.h1 || sectionNames[0] || "key sections"}`,
        `Click "${primaryCta}"${secondaryCtas[0] ? ` or "${secondaryCtas[0]}"` : ""}`,
      ],
      voiceover: `Taking the next step on ${siteName} is straightforward: review ${
        subPages[0]?.h1 || sectionNames[0] || "the core sections"
      }${
        secondaryCtas[0] ? `, explore "${secondaryCtas[0]}",` : ""
      } and click "${primaryCta}" to get started right away.`,
      onScreenText: `Click "${primaryCta}"`,
      screenshotPath: desktopShots[3]?.relativePath || desktopShots[1]?.relativePath || desktopShots[0]?.relativePath,
    },
    {
      id: "scene-6",
      key: "closing",
      title: "Scene 6: Closing & Call to Action",
      objective: "Group-photo finale reinforcing all sections, primary CTA, and URL.",
      startSec: 50 * scale,
      endSec: 60 * scale,
      visualNotes: [
        `Launch group-photo finale with ${siteName} pages & cutouts`,
        `Primary CTA: "${primaryCta}"${secondaryCtas.length ? ` | Also: ${secondaryCtas.join(", ")}` : ""}`,
        `Display URL: ${cleanHost}`,
      ],
      voiceover: `Ready to see what ${siteName} can do? Visit ${cleanHost} and click "${primaryCta}" today.`,
      onScreenText: `${primaryCta} · ${cleanHost}`,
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

  const realCtas = pickRealCtas(project);
  const importantSections = project.analysis.importantSections || [];
  const prompt = `You are an expert SaaS product demo video director.
Strictly follow these rules:
- Use ONLY the verified multi-page website information and user context provided below.
- Do NOT invent features, metrics, user results, or testimonials.
- EXPLAIN the most important sections clearly and call out the real primary & secondary CTAs (${realCtas.join(", ")}).
- Ignore UI noise like "Close", "Back", or dropdown toggles.
- Return ONLY a valid JSON array of 6 scenes with keys: introduction, problem, overview, features, how-it-works, closing.
- Total duration: ${targetSec} seconds.
- Target audience: ${project.targetAudience.join(", ")}.
- Preferred tone: ${ctx.tone}.

User-Provided Context (honor this closely):
- Product Summary: ${ctx.productSummary || "(not provided — use verified DOM)"}
- Problem Solved: ${ctx.problemSolved || "(not provided — infer carefully from verified DOM)"}
- Key Features / Journey to Highlight: ${ctx.keyFeaturesFocus || "(not provided)"}
- Preferred CTA: ${ctx.preferredCta || realCtas[0] || "(use verified CTA)"}

Verified Multi-Page Website Analysis:
- Name: ${project.analysis.siteName}
- URL: ${project.url}
- Tagline: ${project.analysis.tagline}
- Description: ${project.analysis.description}
- Ranked Real CTAs: ${JSON.stringify(realCtas)}
- Important Sections: ${JSON.stringify(
    importantSections.slice(0, 8).map((s) => ({
      heading: s.heading,
      summary: s.summary,
      cta: s.ctaLabel,
      page: s.pagePath,
    }))
  )}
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
