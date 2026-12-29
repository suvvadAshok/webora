"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Circle,
  Clapperboard,
  Download,
  ExternalLink,
  FileText,
  Film,
  Globe,
  Loader2,
  Mic,
  Package,
  Play,
  Plus,
  RefreshCw,
  Save,
  ShieldCheck,
  Sparkles,
  Trash2,
  Video,
} from "lucide-react";
import type {
  DemoProject,
  FeaturePriority,
  HyperFramesQuality,
  PipelineStage,
  RenderEngine,
  ShotcraftBgmTrack,
  StoryboardScene,
  UserBriefContext,
  VerifiedFeature,
  VideoTone,
} from "@/lib/types";

const TONE_OPTIONS: VideoTone[] = [
  "Modern SaaS",
  "Professional & Trustworthy",
  "Energetic & Bold",
  "Friendly & Simple",
];

const STAGES: Array<{ id: PipelineStage; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: "analysis", label: "1. Website Analysis", icon: Globe },
  { id: "script", label: "2. Script & Storyboard", icon: FileText },
  { id: "recording", label: "3. Screen Recording", icon: Video },
  { id: "voiceover", label: "4. Voiceover & SRT", icon: Mic },
  { id: "render", label: "5. Render & Export", icon: Film },
  { id: "qa", label: "6. QA Review", icon: ShieldCheck },
  { id: "deliverables", label: "7. Deliverables", icon: Package },
];

const EDGE_VOICES = [
  { id: "en-US-AriaNeural", label: "Aria (US Female — Natural)" },
  { id: "en-US-GuyNeural", label: "Guy (US Male — Clear)" },
  { id: "en-US-JennyNeural", label: "Jenny (US Female — Warm)" },
  { id: "en-GB-SoniaNeural", label: "Sonia (UK Female)" },
  { id: "en-IN-NeerjaNeural", label: "Neerja (IN Female)" },
];

export default function StudioWorkspace({ projectId }: { projectId: string }) {
  const [project, setProject] = useState<DemoProject | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeStage, setActiveStage] = useState<PipelineStage>("analysis");
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Script & Voiceover provider controls
  const [scriptProvider, setScriptProvider] = useState<"auto" | "local" | "gemini" | "openai">("auto");
  const [scriptApiKey, setScriptApiKey] = useState("");
  const [voiceProvider, setVoiceProvider] = useState<"edge-tts" | "openai" | "elevenlabs">("edge-tts");
  const [voiceName, setVoiceName] = useState("en-US-AriaNeural");
  const [voiceApiKey, setVoiceApiKey] = useState("");
  const [renderEngine, setRenderEngine] = useState<RenderEngine>("hyperframes");
  const [renderQuality, setRenderQuality] = useState<HyperFramesQuality>("looks");
  const [enableSfx, setEnableSfx] = useState(true);
  const [bgmTrack, setBgmTrack] = useState<ShotcraftBgmTrack>("house-vibez");

  const loadProject = useCallback(async () => {
    try {
      const res = await fetch(`/api/projects/${projectId}`, { cache: "no-store" });
      if (!res.ok) throw new Error("Project not found");
      const data = await res.json();
      setProject(data.project);
      if (data.project?.voiceover?.voice) {
        setVoiceName(data.project.voiceover.voice);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load project");
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    loadProject();
  }, [loadProject]);

  function fileUrl(relPath: string, download = false): string {
    const clean = relPath.replace(/^\/+/, "");
    return `/api/projects/${projectId}/files/${clean}${download ? "?download=1" : ""}`;
  }

  async function savePatch(patch: Partial<DemoProject>, successMsg?: string) {
    setError(null);
    const res = await fetch(`/api/projects/${projectId}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Failed to save changes");
    setProject(data.project);
    if (successMsg) {
      setNotice(successMsg);
      setTimeout(() => setNotice(null), 3000);
    }
    return data.project as DemoProject;
  }

  async function runStageEndpoint(
    endpoint: "inspect" | "script" | "record" | "voiceover" | "render",
    label: string,
    body?: Record<string, unknown>
  ): Promise<DemoProject | null> {
    setBusyAction(label);
    setError(null);
    setNotice(null);
    try {
      const res = await fetch(`/api/projects/${projectId}/${endpoint}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: body ? JSON.stringify(body) : "{}",
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || `${label} failed`);
      setProject(data.project);
      setNotice(`${label} completed.`);
      setTimeout(() => setNotice(null), 4000);
      return data.project as DemoProject;
    } catch (err) {
      setError(err instanceof Error ? err.message : `${label} failed`);
      return null;
    } finally {
      setBusyAction(null);
    }
  }

  async function runFullPipeline() {
    const steps: Array<{
      endpoint: "inspect" | "script" | "record" | "voiceover" | "render";
      stage: PipelineStage;
      label: string;
      body?: Record<string, unknown>;
    }> = [
      { endpoint: "inspect", stage: "analysis", label: "Inspecting live website" },
      {
        endpoint: "script",
        stage: "script",
        label: "Generating script & storyboard",
        body: { provider: scriptProvider, apiKey: scriptApiKey || undefined },
      },
      { endpoint: "record", stage: "recording", label: "Recording 1920×1080 walkthrough" },
      {
        endpoint: "voiceover",
        stage: "voiceover",
        label: "Synthesizing voiceover & SRT",
        body: { provider: voiceProvider, voice: voiceName, apiKey: voiceApiKey || undefined },
      },
      {
        endpoint: "render",
        stage: "render",
        label:
          renderEngine === "hyperframes"
            ? "Rendering animated HyperFrames 16:9 & 9:16 MP4s"
            : "Rendering 16:9 & 9:16 H.264 MP4s",
        body: { engine: renderEngine, quality: renderQuality, enableSfx, bgmTrack },
      },
    ];

    for (const s of steps) {
      setActiveStage(s.stage);
      const updated = await runStageEndpoint(s.endpoint, s.label, s.body);
      if (!updated) return;
    }
    setActiveStage("deliverables");
    setNotice("Full production pipeline finished! Review QA and download deliverables.");
  }

  // Feature table handlers
  function updateFeature(id: string, patch: Partial<VerifiedFeature>) {
    if (!project) return;
    setProject({
      ...project,
      features: project.features.map((f) => (f.id === id ? { ...f, ...patch } : f)),
    });
  }

  function addFeature() {
    if (!project) return;
    const newFeat: VerifiedFeature = {
      id: `feat-${Date.now()}`,
      name: "New Verified Feature",
      purpose: "Describe what this feature does.",
      userProblem: "Describe the user problem it solves.",
      userInteraction: "Describe how the user accesses it.",
      expectedResult: "Describe the expected result.",
      priority: "High",
      verified: true,
    };
    setProject({ ...project, features: [...project.features, newFeat] });
  }

  function removeFeature(id: string) {
    if (!project) return;
    setProject({ ...project, features: project.features.filter((f) => f.id !== id) });
  }

  // Storyboard handlers
  function updateScene(id: string, patch: Partial<StoryboardScene>) {
    if (!project) return;
    setProject({
      ...project,
      storyboard: project.storyboard.map((s) => (s.id === id ? { ...s, ...patch } : s)),
    });
  }

  // Checklist toggles
  async function toggleInspectionItem(id: string) {
    if (!project) return;
    const checklist = project.analysis.checklist.map((c) =>
      c.id === id ? { ...c, checked: !c.checked } : c
    );
    await savePatch({ analysis: { ...project.analysis, checklist } });
  }

  async function togglePageIncluded(pageId: string) {
    if (!project) return;
    const pages = (project.analysis.pages || []).map((p) =>
      p.id === pageId ? { ...p, includeInVideo: !p.includeInVideo } : p
    );
    await savePatch({ analysis: { ...project.analysis, pages } }, "Updated pages included in video.");
  }

  function updateUserContext(patch: Partial<UserBriefContext>) {
    if (!project) return;
    const current: UserBriefContext = project.userContext || {
      productSummary: "",
      problemSolved: "",
      keyFeaturesFocus: "",
      keyPages: [],
      maxPagesToCrawl: 5,
      preferredCta: "",
      tone: "Modern SaaS",
    };
    setProject({
      ...project,
      userContext: { ...current, ...patch },
    });
  }

  async function toggleQAItem(id: string) {
    if (!project) return;
    const qaChecklist = project.qaChecklist.map((c) =>
      c.id === id ? { ...c, checked: !c.checked } : c
    );
    await savePatch({ qaChecklist });
  }

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-zinc-950 text-zinc-400 gap-2">
        <Loader2 className="w-5 h-5 animate-spin" /> Loading studio workspace...
      </div>
    );
  }

  if (!project) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-zinc-950 text-zinc-300 gap-4">
        <p className="text-sm text-red-400">{error || "Project not found."}</p>
        <Link href="/" className="text-xs bg-zinc-800 px-4 py-2 rounded-lg">
          ← Back to Projects
        </Link>
      </div>
    );
  }

  const stageDone: Record<PipelineStage, boolean> = {
    analysis: Boolean(project.analysis.inspectedAt),
    script: Boolean(project.deliverables.scriptStoryboardMd),
    recording: project.recordings.length > 0,
    voiceover: Boolean(project.voiceover.audioPath),
    render: Boolean(project.deliverables.renderedAt),
    qa: project.qaChecklist.every((q) => q.checked),
    deliverables: Boolean(project.deliverables.renderedAt),
  };

  const qaCompleted = project.qaChecklist.filter((q) => q.checked).length;
  const qaPercent = Math.round((qaCompleted / Math.max(1, project.qaChecklist.length)) * 100);

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100 flex flex-col">
      {/* Studio Top Bar */}
      <header className="border-b border-zinc-800/80 bg-zinc-950/90 backdrop-blur sticky top-0 z-30">
        <div className="max-w-7xl mx-auto px-5 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <Link
              href="/"
              className="p-2 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-zinc-400 hover:text-zinc-100 transition"
              title="All Projects"
            >
              <ArrowLeft className="w-4 h-4" />
            </Link>
            <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-indigo-500 to-cyan-400 flex items-center justify-center shrink-0">
              <Clapperboard className="w-4 h-4 text-zinc-950" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="font-semibold text-sm sm:text-base truncate">{project.name}</h1>
                <span className="text-[11px] bg-zinc-800 text-zinc-300 px-2 py-0.5 rounded shrink-0">
                  {project.durationPreset === "extended-120s" ? "90–120s" : "45–60s"}
                </span>
              </div>
              <a
                href={project.url}
                target="_blank"
                rel="noreferrer"
                className="text-xs text-zinc-400 hover:text-indigo-300 inline-flex items-center gap-1 truncate max-w-xs sm:max-w-md"
              >
                <span className="truncate">{project.url}</span>
                <ExternalLink className="w-3 h-3 shrink-0" />
              </a>
            </div>
          </div>

          <button
            type="button"
            disabled={Boolean(busyAction)}
            onClick={runFullPipeline}
            className="bg-indigo-500 hover:bg-indigo-400 disabled:opacity-50 text-white text-xs sm:text-sm font-medium px-4 py-2 rounded-xl flex items-center gap-2 transition cursor-pointer shrink-0 shadow-lg shadow-indigo-500/20"
          >
            {busyAction ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                <span className="hidden sm:inline">{busyAction}...</span>
              </>
            ) : (
              <>
                <Sparkles className="w-4 h-4" />
                <span>Run Full Pipeline</span>
              </>
            )}
          </button>
        </div>

        {/* 7-Stage Pipeline Stepper */}
        <div className="max-w-7xl mx-auto px-5 pb-3 flex items-center gap-2 overflow-x-auto">
          {STAGES.map((stage) => {
            const Icon = stage.icon;
            const active = activeStage === stage.id;
            const done = stageDone[stage.id];
            return (
              <button
                key={stage.id}
                type="button"
                onClick={() => setActiveStage(stage.id)}
                className={`flex items-center gap-2 text-xs font-medium px-3 py-2 rounded-lg border whitespace-nowrap transition cursor-pointer ${
                  active
                    ? "bg-indigo-500/20 border-indigo-400/60 text-indigo-200"
                    : "bg-zinc-900/70 border-zinc-800/80 text-zinc-400 hover:text-zinc-200 hover:border-zinc-700"
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{stage.label}</span>
                {done ? (
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                ) : (
                  <Circle className="w-3 h-3 text-zinc-600" />
                )}
              </button>
            );
          })}
        </div>
      </header>

      {/* Banners */}
      <div className="max-w-7xl w-full mx-auto px-5 pt-4 space-y-2">
        {error && (
          <div className="text-xs text-red-300 bg-red-500/10 border border-red-500/30 rounded-xl px-4 py-3 flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}
        {notice && (
          <div className="text-xs text-emerald-300 bg-emerald-500/10 border border-emerald-500/30 rounded-xl px-4 py-3 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{notice}</span>
          </div>
        )}
      </div>

      {/* Main Stage Content */}
      <main className="max-w-7xl w-full mx-auto px-5 py-6 flex-1 space-y-8">
        {/* STAGE 1: WEBSITE ANALYSIS */}
        {activeStage === "analysis" && (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-4 bg-zinc-900/60 border border-zinc-800 rounded-2xl p-5">
              <div>
                <h2 className="text-lg font-semibold">Pre-production: Website Analysis</h2>
                <p className="text-xs text-zinc-400 mt-0.5">
                  Inspects the live website in a clean Chromium browser, extracts brand styling,
                  captures screenshots, and documents strictly verified features.
                </p>
              </div>
              <button
                type="button"
                disabled={Boolean(busyAction)}
                onClick={() => runStageEndpoint("inspect", "Inspecting live website")}
                className="bg-indigo-500 hover:bg-indigo-400 disabled:opacity-50 text-white text-xs font-medium px-4 py-2.5 rounded-xl flex items-center gap-2 cursor-pointer"
              >
                {busyAction ? <Loader2 className="w-4 h-4 animate-spin" /> : <RefreshCw className="w-4 h-4" />}
                {project.analysis.inspectedAt ? "Re-run Website Inspection" : "Run Website Inspection"}
              </button>
            </div>

            {/* Brand & Overview Summary */}
            <div className="grid md:grid-cols-3 gap-4">
              <div className="bg-zinc-900/50 border border-zinc-800 rounded-2xl p-4 space-y-2">
                <div className="text-xs text-zinc-400">Verified Site Identity</div>
                <div className="font-semibold text-base">{project.analysis.siteName}</div>
                <p className="text-xs text-zinc-300 leading-relaxed">
                  {project.analysis.tagline || "Run inspection to extract headline & tagline."}
                </p>
                <p className="text-xs text-zinc-500">{project.analysis.description}</p>
              </div>
              <div className="bg-zinc-900/50 border border-zinc-800 rounded-2xl p-4 space-y-3">
                <div className="text-xs text-zinc-400">Detected Brand Colours</div>
                <div className="flex items-center gap-3">
                  {[
                    { label: "Primary", color: project.analysis.primaryColor },
                    { label: "Accent", color: project.analysis.accentColor },
                    { label: "Background", color: project.analysis.backgroundColor },
                  ].map((c) => (
                    <div key={c.label} className="flex items-center gap-2">
                      <span
                        className="w-6 h-6 rounded-md border border-zinc-700"
                        style={{ backgroundColor: c.color }}
                      />
                      <div>
                        <div className="text-[11px] text-zinc-400">{c.label}</div>
                        <div className="text-xs font-mono">{c.color}</div>
                      </div>
                    </div>
                  ))}
                </div>
                <div className="text-xs text-zinc-400 pt-1">
                  Nav items: <span className="text-zinc-200">{project.analysis.navigationItems.length}</span> •
                  CTAs: <span className="text-zinc-200">{project.analysis.ctaButtons.length}</span> •
                  Forms: <span className="text-zinc-200">{project.analysis.formsCount}</span>
                </div>
              </div>
              <div className="bg-zinc-900/50 border border-zinc-800 rounded-2xl p-4 space-y-2">
                <div className="text-xs text-zinc-400">Target Audience &amp; Limitations</div>
                <div className="flex flex-wrap gap-1.5">
                  {project.targetAudience.map((a) => (
                    <span key={a} className="text-[11px] bg-indigo-500/15 text-indigo-300 px-2 py-0.5 rounded">
                      {a}
                    </span>
                  ))}
                </div>
                {project.analysis.limitations.length > 0 && (
                  <div className="mt-2 space-y-1">
                    {project.analysis.limitations.map((lim, i) => (
                      <p key={i} className="text-[11px] text-amber-300 bg-amber-500/10 border border-amber-500/20 rounded-lg px-2.5 py-1.5">
                        {lim}
                      </p>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {/* User Context & Creative Brief (Editable) */}
            <div className="bg-zinc-900/50 border border-zinc-800 rounded-2xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold">Website Context &amp; Creative Brief</h3>
                  <p className="text-xs text-zinc-400">
                    Share clarity about your website, key pages, and messaging so the multi-page crawler, script, and recording match your requirements.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    savePatch(
                      { userContext: project.userContext },
                      "Saved website context. Re-run Inspection or Script to apply."
                    )
                  }
                  className="text-xs bg-indigo-500 hover:bg-indigo-400 text-white px-3.5 py-1.5 rounded-lg flex items-center gap-1.5 cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" /> Save Context
                </button>
              </div>

              <div className="grid md:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-[11px] text-zinc-400">What does this website do?</label>
                  <textarea
                    rows={2}
                    value={project.userContext?.productSummary || ""}
                    onChange={(e) => updateUserContext({ productSummary: e.target.value })}
                    placeholder="Describe your product or service clearly in 1–2 sentences..."
                    className="w-full bg-zinc-950 border border-zinc-800 focus:border-indigo-500 rounded-lg px-3 py-2 text-xs outline-none"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] text-zinc-400">What problem does it solve?</label>
                  <textarea
                    rows={2}
                    value={project.userContext?.problemSolved || ""}
                    onChange={(e) => updateUserContext({ problemSolved: e.target.value })}
                    placeholder="Explain the core pain point your audience faces..."
                    className="w-full bg-zinc-950 border border-zinc-800 focus:border-indigo-500 rounded-lg px-3 py-2 text-xs outline-none"
                  />
                </div>
              </div>

              <div className="grid md:grid-cols-4 gap-3">
                <div className="md:col-span-2 space-y-1">
                  <label className="text-[11px] text-zinc-400">
                    Key pages to crawl &amp; film (comma-separated paths)
                  </label>
                  <input
                    type="text"
                    value={(project.userContext?.keyPages || []).join(", ")}
                    onChange={(e) =>
                      updateUserContext({
                        keyPages: e.target.value
                          .split(",")
                          .map((s) => s.trim())
                          .filter(Boolean),
                      })
                    }
                    placeholder="/services, /about, /case-studies, /contact"
                    className="w-full bg-zinc-950 border border-zinc-800 focus:border-indigo-500 rounded-lg px-3 py-2 text-xs outline-none"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] text-zinc-400">Max pages to crawl</label>
                  <select
                    value={project.userContext?.maxPagesToCrawl || 5}
                    onChange={(e) => updateUserContext({ maxPagesToCrawl: Number(e.target.value) })}
                    className="w-full bg-zinc-950 border border-zinc-800 rounded-lg px-2.5 py-2 text-xs"
                  >
                    {[2, 3, 4, 5, 6, 8].map((n) => (
                      <option key={n} value={n}>
                        Up to {n} pages
                      </option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] text-zinc-400">Video Tone</label>
                  <select
                    value={project.userContext?.tone || "Modern SaaS"}
                    onChange={(e) => updateUserContext({ tone: e.target.value as VideoTone })}
                    className="w-full bg-zinc-950 border border-zinc-800 rounded-lg px-2.5 py-2 text-xs"
                  >
                    {TONE_OPTIONS.map((t) => (
                      <option key={t} value={t}>
                        {t}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid md:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-[11px] text-zinc-400">Must-highlight features or user journey</label>
                  <input
                    type="text"
                    value={project.userContext?.keyFeaturesFocus || ""}
                    onChange={(e) => updateUserContext({ keyFeaturesFocus: e.target.value })}
                    placeholder="e.g. Highlight our AI growth services, client case studies, and consultation booking"
                    className="w-full bg-zinc-950 border border-zinc-800 focus:border-indigo-500 rounded-lg px-3 py-2 text-xs outline-none"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] text-zinc-400">Preferred Call-to-Action</label>
                  <input
                    type="text"
                    value={project.userContext?.preferredCta || ""}
                    onChange={(e) => updateUserContext({ preferredCta: e.target.value })}
                    placeholder="e.g. Book a Free Strategy Call"
                    className="w-full bg-zinc-950 border border-zinc-800 focus:border-indigo-500 rounded-lg px-3 py-2 text-xs outline-none"
                  />
                </div>
              </div>
            </div>

            {/* Crawled Website Pages Selector */}
            {(project.analysis.pages || []).length > 0 && (
              <div className="bg-zinc-900/50 border border-zinc-800 rounded-2xl p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-sm font-semibold">
                      Crawled Website Pages ({project.analysis.pages?.length || 0})
                    </h3>
                    <p className="text-xs text-zinc-400">
                      Checked pages will be walked through automatically during 1080p screen recording.
                    </p>
                  </div>
                </div>
                <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  {(project.analysis.pages || []).map((pg) => (
                    <div
                      key={pg.id}
                      className={`bg-zinc-950/70 border rounded-xl overflow-hidden transition ${
                        pg.includeInVideo ? "border-indigo-500/40" : "border-zinc-800 opacity-60"
                      }`}
                    >
                      {pg.screenshotPath && (
                        /* eslint-disable-next-line @next/next/no-img-element */
                        <img
                          src={fileUrl(pg.screenshotPath)}
                          alt={pg.title}
                          className="w-full h-32 object-cover object-top bg-zinc-950"
                        />
                      )}
                      <div className="p-3 space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-mono text-cyan-300 truncate">{pg.path}</span>
                          <label className="text-[11px] flex items-center gap-1.5 text-zinc-300 cursor-pointer shrink-0">
                            <input
                              type="checkbox"
                              checked={pg.includeInVideo}
                              onChange={() => togglePageIncluded(pg.id)}
                            />
                            In video
                          </label>
                        </div>
                        <div className="text-xs font-medium text-zinc-100 truncate">{pg.h1 || pg.title}</div>
                        {pg.summary && (
                          <p className="text-[11px] text-zinc-400 line-clamp-2">{pg.summary}</p>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Captured Screenshots */}
            {project.analysis.screenshots.length > 0 && (
              <div className="space-y-3">
                <h3 className="text-sm font-semibold text-zinc-200">Captured Website Screenshots</h3>
                <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  {project.analysis.screenshots.map((shot) => (
                    <div
                      key={shot.id}
                      className="bg-zinc-900/60 border border-zinc-800 rounded-xl overflow-hidden"
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={fileUrl(shot.relativePath)}
                        alt={shot.label}
                        className="w-full h-36 object-cover object-top bg-zinc-950"
                      />
                      <div className="p-2.5 text-xs text-zinc-300 flex items-center justify-between">
                        <span className="truncate">{shot.label}</span>
                        <span className="text-[10px] uppercase bg-zinc-800 px-1.5 py-0.5 rounded text-zinc-400">
                          {shot.viewport}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Verified Feature Documentation Table (Section 4.2) */}
            <div className="bg-zinc-900/50 border border-zinc-800 rounded-2xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold">Verified Feature Documentation (Section 4.2)</h3>
                  <p className="text-xs text-zinc-400">
                    Only checked &amp; verified features are included in the script and demo video.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={addFeature}
                    className="text-xs bg-zinc-800 hover:bg-zinc-700 px-3 py-1.5 rounded-lg flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add Feature
                  </button>
                  <button
                    type="button"
                    onClick={() => savePatch({ features: project.features }, "Saved verified features.")}
                    className="text-xs bg-indigo-500 hover:bg-indigo-400 text-white px-3 py-1.5 rounded-lg flex items-center gap-1 cursor-pointer"
                  >
                    <Save className="w-3.5 h-3.5" /> Save Table
                  </button>
                </div>
              </div>

              {project.features.length === 0 ? (
                <p className="text-xs text-zinc-500 py-4">
                  No features documented yet. Click &quot;Run Website Inspection&quot; above to extract real features.
                </p>
              ) : (
                <div className="space-y-3">
                  {project.features.map((feat) => (
                    <div
                      key={feat.id}
                      className="grid md:grid-cols-12 gap-3 bg-zinc-950/70 border border-zinc-800 rounded-xl p-3.5 items-start"
                    >
                      <div className="md:col-span-3 space-y-1.5">
                        <input
                          value={feat.name}
                          onChange={(e) => updateFeature(feat.id, { name: e.target.value })}
                          className="w-full bg-zinc-900 border border-zinc-800 rounded-lg px-2.5 py-1.5 text-xs font-medium"
                          placeholder="Feature name"
                        />
                        <div className="flex items-center gap-2">
                          <select
                            value={feat.priority}
                            onChange={(e) =>
                              updateFeature(feat.id, { priority: e.target.value as FeaturePriority })
                            }
                            className="bg-zinc-900 border border-zinc-800 rounded-md px-2 py-1 text-[11px]"
                          >
                            <option value="High">High Priority</option>
                            <option value="Medium">Medium Priority</option>
                            <option value="Low">Low Priority</option>
                          </select>
                          <label className="text-[11px] flex items-center gap-1 text-zinc-300 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={feat.verified}
                              onChange={(e) => updateFeature(feat.id, { verified: e.target.checked })}
                            />
                            Verified
                          </label>
                          {feat.pagePath && (
                            <span className="text-[10px] font-mono bg-zinc-800 text-cyan-300 px-1.5 py-0.5 rounded truncate max-w-[90px]">
                              {feat.pagePath}
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="md:col-span-4 space-y-1.5">
                        <textarea
                          rows={2}
                          value={feat.purpose}
                          onChange={(e) => updateFeature(feat.id, { purpose: e.target.value })}
                          className="w-full bg-zinc-900 border border-zinc-800 rounded-lg px-2.5 py-1.5 text-xs"
                          placeholder="Purpose"
                        />
                        <input
                          value={feat.userProblem}
                          onChange={(e) => updateFeature(feat.id, { userProblem: e.target.value })}
                          className="w-full bg-zinc-900 border border-zinc-800 rounded-lg px-2.5 py-1 text-[11px] text-zinc-300"
                          placeholder="User problem solved"
                        />
                      </div>
                      <div className="md:col-span-4 space-y-1.5">
                        <input
                          value={feat.userInteraction}
                          onChange={(e) => updateFeature(feat.id, { userInteraction: e.target.value })}
                          className="w-full bg-zinc-900 border border-zinc-800 rounded-lg px-2.5 py-1.5 text-xs"
                          placeholder="User interaction"
                        />
                        <input
                          value={feat.expectedResult}
                          onChange={(e) => updateFeature(feat.id, { expectedResult: e.target.value })}
                          className="w-full bg-zinc-900 border border-zinc-800 rounded-lg px-2.5 py-1 text-[11px] text-zinc-300"
                          placeholder="Expected result"
                        />
                      </div>
                      <div className="md:col-span-1 flex justify-end">
                        <button
                          type="button"
                          onClick={() => removeFeature(feat.id)}
                          className="text-zinc-500 hover:text-red-400 p-1.5 cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Section 4.1 Website Inspection Checklist */}
            <div className="bg-zinc-900/50 border border-zinc-800 rounded-2xl p-5 space-y-3">
              <h3 className="text-sm font-semibold">Website Inspection Checklist (Section 4.1)</h3>
              <div className="grid sm:grid-cols-2 gap-2.5">
                {project.analysis.checklist.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => toggleInspectionItem(item.id)}
                    className="flex items-start gap-2.5 text-left bg-zinc-950/60 border border-zinc-800/80 hover:border-zinc-700 rounded-xl p-3 transition cursor-pointer"
                  >
                    {item.checked ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                    ) : (
                      <Circle className="w-4 h-4 text-zinc-600 shrink-0 mt-0.5" />
                    )}
                    <div className="min-w-0">
                      <div className={`text-xs ${item.checked ? "text-zinc-100" : "text-zinc-400"}`}>
                        {item.label}
                      </div>
                      {item.notes && (
                        <div className="text-[11px] text-zinc-500 truncate mt-0.5">{item.notes}</div>
                      )}
                    </div>
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* STAGE 2: SCRIPT & STORYBOARD */}
        {activeStage === "script" && (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-4 bg-zinc-900/60 border border-zinc-800 rounded-2xl p-5">
              <div>
                <h2 className="text-lg font-semibold">6-Scene Storyboard &amp; Script (Section 5)</h2>
                <p className="text-xs text-zinc-400 mt-0.5">
                  Grounded exclusively in verified features. Supports local generation or optional Gemini/OpenAI enhancement.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={scriptProvider}
                  onChange={(e) => setScriptProvider(e.target.value as typeof scriptProvider)}
                  className="bg-zinc-950 border border-zinc-800 rounded-lg px-2.5 py-2 text-xs"
                >
                  <option value="auto">Auto (Env Key or Local)</option>
                  <option value="local">Local Verified Engine (Free)</option>
                  <option value="gemini">Gemini API</option>
                  <option value="openai">OpenAI API</option>
                </select>
                {(scriptProvider === "gemini" || scriptProvider === "openai") && (
                  <input
                    type="password"
                    value={scriptApiKey}
                    onChange={(e) => setScriptApiKey(e.target.value)}
                    placeholder={`${scriptProvider.toUpperCase()} API Key (or use .env)`}
                    className="bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-2 text-xs w-52"
                  />
                )}
                <button
                  type="button"
                  disabled={Boolean(busyAction)}
                  onClick={() =>
                    runStageEndpoint("script", "Generating script & storyboard", {
                      provider: scriptProvider,
                      apiKey: scriptApiKey || undefined,
                    })
                  }
                  className="bg-indigo-500 hover:bg-indigo-400 disabled:opacity-50 text-white text-xs font-medium px-4 py-2 rounded-xl flex items-center gap-2 cursor-pointer"
                >
                  {busyAction ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
                  Generate Script
                </button>
                <button
                  type="button"
                  onClick={() => savePatch({ storyboard: project.storyboard }, "Saved storyboard edits.")}
                  className="bg-zinc-800 hover:bg-zinc-700 text-xs font-medium px-3.5 py-2 rounded-xl flex items-center gap-1.5 cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" /> Save Edits
                </button>
              </div>
            </div>

            <div className="grid md:grid-cols-2 gap-4">
              {project.storyboard.map((scene) => (
                <div
                  key={scene.id}
                  className="bg-zinc-900/50 border border-zinc-800 rounded-2xl p-5 space-y-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <h3 className="text-sm font-semibold">{scene.title}</h3>
                      <p className="text-[11px] text-zinc-400">Objective: {scene.objective}</p>
                    </div>
                    <span className="text-xs font-mono bg-indigo-500/15 text-indigo-300 px-2.5 py-1 rounded-lg">
                      {scene.startSec}s – {scene.endSec}s
                    </span>
                  </div>

                  <div className="space-y-1">
                    <label className="text-[11px] text-zinc-400">Voiceover Narration</label>
                    <textarea
                      rows={3}
                      value={scene.voiceover}
                      onChange={(e) => updateScene(scene.id, { voiceover: e.target.value })}
                      className="w-full bg-zinc-950 border border-zinc-800 focus:border-indigo-500 rounded-xl px-3 py-2 text-xs leading-relaxed outline-none"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="text-[11px] text-zinc-400">On-Screen Text Overlay</label>
                    <input
                      value={scene.onScreenText}
                      onChange={(e) => updateScene(scene.id, { onScreenText: e.target.value })}
                      className="w-full bg-zinc-950 border border-zinc-800 focus:border-indigo-500 rounded-lg px-3 py-1.5 text-xs outline-none"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="text-[11px] text-zinc-400">Visual Direction</label>
                    <ul className="text-xs text-zinc-300 space-y-1 pl-4 list-disc">
                      {scene.visualNotes.map((note, idx) => (
                        <li key={idx}>{note}</li>
                      ))}
                    </ul>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* STAGE 3: SCREEN RECORDING */}
        {activeStage === "recording" && (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-4 bg-zinc-900/60 border border-zinc-800 rounded-2xl p-5">
              <div>
                <h2 className="text-lg font-semibold">Automated 1920×1080 Screen Recording (Section 6)</h2>
                <p className="text-xs text-zinc-400 mt-0.5">
                  Captures the live website in a clean browser profile with smooth cursor motion,
                  brief interaction pauses, and zero personal data exposed.
                </p>
              </div>
              <button
                type="button"
                disabled={Boolean(busyAction)}
                onClick={() => runStageEndpoint("record", "Recording 1920×1080 walkthrough")}
                className="bg-indigo-500 hover:bg-indigo-400 disabled:opacity-50 text-white text-xs font-medium px-4 py-2.5 rounded-xl flex items-center gap-2 cursor-pointer"
              >
                {busyAction ? <Loader2 className="w-4 h-4 animate-spin" /> : <Video className="w-4 h-4" />}
                {project.recordings.length > 0 ? "Re-record Walkthrough" : "Record 1080p Walkthrough"}
              </button>
            </div>

            <div className="grid lg:grid-cols-3 gap-6">
              <div className="lg:col-span-2 bg-zinc-900/50 border border-zinc-800 rounded-2xl p-5 space-y-3">
                <h3 className="text-sm font-semibold">Recorded Footage Preview</h3>
                {project.recordings.length === 0 ? (
                  <div className="aspect-video rounded-xl border border-dashed border-zinc-800 flex flex-col items-center justify-center text-xs text-zinc-500 gap-2">
                    <Video className="w-8 h-8 text-zinc-700" />
                    <span>Click &quot;Record 1080p Walkthrough&quot; to capture live browser footage.</span>
                  </div>
                ) : (
                  project.recordings.map((clip) => (
                    <div key={clip.id} className="space-y-2">
                      <video
                        controls
                        src={fileUrl(clip.relativePath)}
                        className="w-full rounded-xl border border-zinc-800 bg-black aspect-video"
                      />
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-400">
                        <span>{clip.label}</span>
                        <span>
                          {clip.resolution} • {clip.durationSec}s
                        </span>
                      </div>
                      {clip.pagesVisited && clip.pagesVisited.length > 0 && (
                        <div className="text-[11px] text-zinc-400 bg-zinc-950/70 border border-zinc-800 rounded-lg px-3 py-2">
                          <span className="text-zinc-500 mr-1.5">Pages filmed:</span>
                          <span className="font-mono text-cyan-300">
                            {clip.pagesVisited.join(" → ")}
                          </span>
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>

              <div className="bg-zinc-900/50 border border-zinc-800 rounded-2xl p-5 space-y-3">
                <h3 className="text-sm font-semibold">Automated Recording Safeguards</h3>
                <ul className="space-y-2 text-xs text-zinc-300">
                  {[
                    "Clean isolated Chromium profile (no bookmarks or history)",
                    "Consistent 1920×1080 viewport at 100% zoom",
                    "Zero personal or sensitive customer data exposed",
                    "Smooth guided cursor transitions with brief pauses",
                    "Automatic hero thumbnail captured from live DOM",
                  ].map((rule) => (
                    <li key={rule} className="flex items-start gap-2">
                      <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                      <span>{rule}</span>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          </div>
        )}

        {/* STAGE 4: VOICEOVER & SUBTITLES */}
        {activeStage === "voiceover" && (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-4 bg-zinc-900/60 border border-zinc-800 rounded-2xl p-5">
              <div>
                <h2 className="text-lg font-semibold">Voiceover &amp; Captions (.srt)</h2>
                <p className="text-xs text-zinc-400 mt-0.5">
                  Synthesizes narration from your 6 storyboard scenes and generates timed SRT subtitles.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={voiceProvider}
                  onChange={(e) => setVoiceProvider(e.target.value as typeof voiceProvider)}
                  className="bg-zinc-950 border border-zinc-800 rounded-lg px-2.5 py-2 text-xs"
                >
                  <option value="edge-tts">Edge-TTS Neural (Free)</option>
                  <option value="openai">OpenAI TTS</option>
                  <option value="elevenlabs">ElevenLabs</option>
                </select>
                {voiceProvider === "edge-tts" && (
                  <select
                    value={voiceName}
                    onChange={(e) => setVoiceName(e.target.value)}
                    className="bg-zinc-950 border border-zinc-800 rounded-lg px-2.5 py-2 text-xs"
                  >
                    {EDGE_VOICES.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.label}
                      </option>
                    ))}
                  </select>
                )}
                {voiceProvider !== "edge-tts" && (
                  <input
                    type="password"
                    value={voiceApiKey}
                    onChange={(e) => setVoiceApiKey(e.target.value)}
                    placeholder={`${voiceProvider.toUpperCase()} API Key (or .env)`}
                    className="bg-zinc-950 border border-zinc-800 rounded-lg px-3 py-2 text-xs w-52"
                  />
                )}
                <button
                  type="button"
                  disabled={Boolean(busyAction)}
                  onClick={() =>
                    runStageEndpoint("voiceover", "Synthesizing voiceover & SRT", {
                      provider: voiceProvider,
                      voice: voiceName,
                      apiKey: voiceApiKey || undefined,
                    })
                  }
                  className="bg-indigo-500 hover:bg-indigo-400 disabled:opacity-50 text-white text-xs font-medium px-4 py-2 rounded-xl flex items-center gap-2 cursor-pointer"
                >
                  {busyAction ? <Loader2 className="w-4 h-4 animate-spin" /> : <Mic className="w-4 h-4" />}
                  Generate Voiceover &amp; SRT
                </button>
              </div>
            </div>

            <div className="grid lg:grid-cols-2 gap-6">
              <div className="bg-zinc-900/50 border border-zinc-800 rounded-2xl p-5 space-y-4">
                <h3 className="text-sm font-semibold">Voiceover Audio Track</h3>
                {project.voiceover.audioPath ? (
                  <div className="space-y-3">
                    <audio controls src={fileUrl(project.voiceover.audioPath)} className="w-full" />
                    <div className="text-xs text-zinc-400 flex items-center justify-between">
                      <span>
                        Provider: <strong className="text-zinc-200">{project.voiceover.provider}</strong> ({project.voiceover.voice})
                      </span>
                      <a
                        href={fileUrl(project.voiceover.audioPath, true)}
                        className="text-indigo-300 hover:underline inline-flex items-center gap-1"
                      >
                        <Download className="w-3.5 h-3.5" /> Download MP3
                      </a>
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-zinc-500">
                    No voiceover generated yet. Choose a voice and click &quot;Generate Voiceover &amp; SRT&quot;.
                  </p>
                )}
              </div>

              <div className="bg-zinc-900/50 border border-zinc-800 rounded-2xl p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold">Timed Subtitles (.srt)</h3>
                  {project.voiceover.srtPath && (
                    <a
                      href={fileUrl(project.voiceover.srtPath, true)}
                      className="text-xs text-indigo-300 hover:underline inline-flex items-center gap-1"
                    >
                      <Download className="w-3.5 h-3.5" /> Download .srt
                    </a>
                  )}
                </div>
                {project.voiceover.cues.length === 0 ? (
                  <p className="text-xs text-zinc-500">Subtitles will appear here once generated.</p>
                ) : (
                  <div className="max-h-72 overflow-y-auto space-y-2 pr-1">
                    {project.voiceover.cues.map((cue) => (
                      <div
                        key={cue.index}
                        className="bg-zinc-950/70 border border-zinc-800/80 rounded-lg p-2.5 text-xs flex gap-3"
                      >
                        <span className="font-mono text-[11px] text-cyan-400 shrink-0">
                          {cue.startSec.toFixed(1)}s–{cue.endSec.toFixed(1)}s
                        </span>
                        <span className="text-zinc-200">{cue.text}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* STAGE 5: RENDER & EXPORT */}
        {activeStage === "render" && (
          <div className="space-y-6">
            <div className="bg-zinc-900/60 border border-zinc-800 rounded-2xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <h2 className="text-lg font-semibold">Video Render &amp; Export (Section 3 &amp; 7)</h2>
                  <p className="text-xs text-zinc-400 mt-0.5">
                    {renderEngine === "hyperframes"
                      ? "ShotCraft-powered HyperFrames renders 6 cinematic HTML/GSAP scenes (letterpress intro + 2.5D hero spotlight, kinetic title card, 2.5D browser glide with DOF, accelerating feature deal + perimeter beam, step walkthrough, launch group-photo finale) with flash cuts, SFX & ducked BGM."
                      : "FFmpeg fast mode composites raw screen recording with static ASS overlays and voiceover audio in 16:9 & 9:16."}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={Boolean(busyAction)}
                  onClick={() =>
                    runStageEndpoint(
                      "render",
                      renderEngine === "hyperframes"
                        ? "Rendering ShotCraft HyperFrames 16:9 & 9:16 MP4s"
                        : "Rendering 16:9 & 9:16 H.264 MP4s",
                      { engine: renderEngine, quality: renderQuality, enableSfx, bgmTrack }
                    )
                  }
                  className="bg-indigo-500 hover:bg-indigo-400 disabled:opacity-50 text-white text-xs font-medium px-4 py-2.5 rounded-xl flex items-center gap-2 cursor-pointer"
                >
                  {busyAction ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
                  {renderEngine === "hyperframes"
                    ? "Render Animated (HyperFrames)"
                    : "Render Fast (FFmpeg)"}
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-zinc-800/80">
                <div className="inline-flex rounded-xl bg-zinc-950 border border-zinc-800 p-1">
                  <button
                    type="button"
                    onClick={() => setRenderEngine("hyperframes")}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium transition cursor-pointer flex items-center gap-1.5 ${
                      renderEngine === "hyperframes"
                        ? "bg-indigo-500 text-white"
                        : "text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    HyperFrames (Animated)
                  </button>
                  <button
                    type="button"
                    onClick={() => setRenderEngine("ffmpeg")}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium transition cursor-pointer flex items-center gap-1.5 ${
                      renderEngine === "ffmpeg"
                        ? "bg-indigo-500 text-white"
                        : "text-zinc-400 hover:text-zinc-200"
                    }`}
                  >
                    <Film className="w-3.5 h-3.5" />
                    FFmpeg (Fast Draft)
                  </button>
                </div>

                {renderEngine === "hyperframes" && (
                  <>
                    <label className="flex items-center gap-2 text-xs text-zinc-400">
                      <span>Quality:</span>
                      <select
                        value={renderQuality}
                        onChange={(e) => setRenderQuality(e.target.value as HyperFramesQuality)}
                        className="bg-zinc-950 border border-zinc-800 rounded-lg px-2.5 py-1.5 text-xs text-zinc-100"
                      >
                        <option value="draft">Draft (fastest)</option>
                        <option value="looks">Looks (balanced)</option>
                        <option value="delivery">Delivery (highest)</option>
                      </select>
                    </label>
                    <label className="flex items-center gap-2 text-xs text-zinc-400">
                      <span>BGM:</span>
                      <select
                        value={bgmTrack}
                        onChange={(e) => setBgmTrack(e.target.value as ShotcraftBgmTrack)}
                        className="bg-zinc-950 border border-zinc-800 rounded-lg px-2.5 py-1.5 text-xs text-zinc-100"
                      >
                        <option value="house-vibez">House Vibez (~123 BPM)</option>
                        <option value="cat-walk">Cat Walk (~129 BPM)</option>
                        <option value="tonight-hiphop">Tonight Hip-Hop (~103 BPM)</option>
                        <option value="none">No BGM</option>
                      </select>
                    </label>
                    <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={enableSfx}
                        onChange={(e) => setEnableSfx(e.target.checked)}
                        className="rounded border-zinc-700 bg-zinc-950 text-indigo-500"
                      />
                      <span>Cinematic SFX</span>
                    </label>
                  </>
                )}

                {project.deliverables.renderEngine && (
                  <span className="ml-auto text-[11px] text-zinc-400">
                    Last rendered with{" "}
                    <strong className="text-zinc-200 uppercase">
                      {project.deliverables.renderEngine}
                    </strong>
                  </span>
                )}
              </div>
            </div>

            <div className="grid lg:grid-cols-3 gap-6">
              {/* 16:9 Landscape */}
              <div className="lg:col-span-2 bg-zinc-900/50 border border-zinc-800 rounded-2xl p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold">Landscape Video (1920×1080 • 16:9 • 30 FPS)</h3>
                  {(project.deliverables.mainVideo16x9 || project.deliverables.extendedVideo16x9) && (
                    <a
                      href={fileUrl(
                        (project.deliverables.mainVideo16x9 || project.deliverables.extendedVideo16x9)!,
                        true
                      )}
                      className="text-xs text-indigo-300 hover:underline inline-flex items-center gap-1"
                    >
                      <Download className="w-3.5 h-3.5" /> Download MP4
                    </a>
                  )}
                </div>
                {project.deliverables.mainVideo16x9 || project.deliverables.extendedVideo16x9 ? (
                  <video
                    controls
                    src={fileUrl(
                      (project.deliverables.mainVideo16x9 || project.deliverables.extendedVideo16x9)!
                    )}
                    className="w-full rounded-xl border border-zinc-800 bg-black aspect-video"
                  />
                ) : (
                  <div className="aspect-video rounded-xl border border-dashed border-zinc-800 flex items-center justify-center text-xs text-zinc-500">
                    Click &quot;Render 16:9 &amp; 9:16 MP4s&quot; to produce the landscape demo video.
                  </div>
                )}
              </div>

              {/* 9:16 Vertical */}
              <div className="bg-zinc-900/50 border border-zinc-800 rounded-2xl p-5 space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold">Vertical (1080×1920 • 9:16)</h3>
                  {project.deliverables.verticalVideo9x16 && (
                    <a
                      href={fileUrl(project.deliverables.verticalVideo9x16, true)}
                      className="text-xs text-indigo-300 hover:underline inline-flex items-center gap-1"
                    >
                      <Download className="w-3.5 h-3.5" /> MP4
                    </a>
                  )}
                </div>
                {project.deliverables.verticalVideo9x16 ? (
                  <video
                    controls
                    src={fileUrl(project.deliverables.verticalVideo9x16)}
                    className="w-full max-h-[420px] rounded-xl border border-zinc-800 bg-black mx-auto"
                  />
                ) : (
                  <div className="h-72 rounded-xl border border-dashed border-zinc-800 flex items-center justify-center text-xs text-zinc-500 text-center px-4">
                    Vertical Reels &amp; Shorts MP4 will render alongside 16:9.
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* STAGE 6: QA CHECKLIST */}
        {activeStage === "qa" && (
          <div className="space-y-6">
            <div className="bg-zinc-900/60 border border-zinc-800 rounded-2xl p-5 space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <h2 className="text-lg font-semibold">Quality Assurance Checklist (Section 9)</h2>
                  <p className="text-xs text-zinc-400 mt-0.5">
                    Verify content accuracy, visual polish, audio clarity, and exported MP4s before release.
                  </p>
                </div>
                <span className="text-sm font-mono text-indigo-300">
                  {qaCompleted}/{project.qaChecklist.length} ({qaPercent}%)
                </span>
              </div>
              <div className="w-full h-2 bg-zinc-800 rounded-full overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-indigo-500 to-emerald-400 transition-all"
                  style={{ width: `${qaPercent}%` }}
                />
              </div>
            </div>

            <div className="grid md:grid-cols-2 gap-4">
              {(["Content", "Visuals", "Audio", "Final output"] as const).map((cat) => (
                <div
                  key={cat}
                  className="bg-zinc-900/50 border border-zinc-800 rounded-2xl p-5 space-y-3"
                >
                  <h3 className="text-sm font-semibold text-zinc-200">{cat}</h3>
                  <div className="space-y-2">
                    {project.qaChecklist
                      .filter((item) => item.category === cat)
                      .map((item) => (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => toggleQAItem(item.id)}
                          className="w-full flex items-center gap-2.5 text-left bg-zinc-950/60 border border-zinc-800/80 hover:border-zinc-700 rounded-xl px-3 py-2.5 text-xs transition cursor-pointer"
                        >
                          {item.checked ? (
                            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                          ) : (
                            <Circle className="w-4 h-4 text-zinc-600 shrink-0" />
                          )}
                          <span className={item.checked ? "text-zinc-100" : "text-zinc-400"}>
                            {item.label}
                          </span>
                        </button>
                      ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* STAGE 7: DELIVERABLES */}
        {activeStage === "deliverables" && (
          <div className="space-y-6">
            <div className="bg-zinc-900/60 border border-zinc-800 rounded-2xl p-5">
              <h2 className="text-lg font-semibold">Production Deliverables (Section 10)</h2>
              <p className="text-xs text-zinc-400 mt-0.5">
                All 8 required deliverables from the production specification, stored locally in{" "}
                <code className="text-zinc-200">.webora-data/projects/{project.id}/</code>.
              </p>
            </div>

            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {[
                {
                  title: "1. Main Demo Video (16:9)",
                  spec: "45–60s • 1920×1080 H.264 MP4",
                  path: project.deliverables.mainVideo16x9,
                },
                {
                  title: "2. Extended Walkthrough",
                  spec: "90–120s • 1920×1080 H.264 MP4",
                  path: project.deliverables.extendedVideo16x9,
                },
                {
                  title: "3. Vertical Social Video",
                  spec: "9:16 • 1080×1920 Reels/Shorts",
                  path: project.deliverables.verticalVideo9x16,
                },
                {
                  title: "4. Final Voiceover Audio",
                  spec: "MP3 Narration Track",
                  path: project.deliverables.voiceoverAudio,
                },
                {
                  title: "5. Subtitle File (.srt)",
                  spec: "Timed Captions",
                  path: project.deliverables.subtitleSrt,
                },
                {
                  title: "6. Video Thumbnail",
                  spec: "1920×1080 PNG",
                  path: project.deliverables.thumbnailPng,
                },
                {
                  title: "7. Editable Project Bundle",
                  spec: project.deliverables.hyperframes16x9Index
                    ? "HyperFrames HTML + JSON State"
                    : "Full JSON Workspace State",
                  path: project.deliverables.hyperframes16x9Index || project.deliverables.projectJson,
                },
                {
                  title: "8. Script & Storyboard",
                  spec: "Approved Markdown Brief",
                  path: project.deliverables.scriptStoryboardMd,
                },
              ].map((item) => (
                <div
                  key={item.title}
                  className="bg-zinc-900/50 border border-zinc-800 rounded-2xl p-4 flex flex-col justify-between gap-4"
                >
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold">{item.title}</span>
                      {item.path ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                      ) : (
                        <Circle className="w-3.5 h-3.5 text-zinc-700 shrink-0" />
                      )}
                    </div>
                    <p className="text-[11px] text-zinc-400">{item.spec}</p>
                  </div>
                  {item.path ? (
                    <a
                      href={fileUrl(item.path, true)}
                      className="text-center text-xs font-medium bg-indigo-500/20 hover:bg-indigo-500/30 border border-indigo-500/40 text-indigo-200 py-2 rounded-lg inline-flex items-center justify-center gap-1.5 transition"
                    >
                      <Download className="w-3.5 h-3.5" /> Download
                    </a>
                  ) : (
                    <span className="text-center text-[11px] text-zinc-500 bg-zinc-950/60 border border-zinc-800/80 py-2 rounded-lg">
                      Not generated yet
                    </span>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Pipeline Activity Log */}
        <section className="bg-zinc-900/40 border border-zinc-800/80 rounded-2xl p-4 space-y-2.5">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
              Pipeline Activity Log
            </h3>
            <span className="text-[11px] text-zinc-500">{project.logs.length} events</span>
          </div>
          <div className="max-h-36 overflow-y-auto space-y-1.5 font-mono text-[11px]">
            {project.logs.map((log) => (
              <div key={log.id} className="flex items-start gap-2.5">
                <span className="text-zinc-600 shrink-0">
                  {new Date(log.timestamp).toLocaleTimeString()}
                </span>
                <span
                  className={`uppercase px-1.5 rounded text-[10px] shrink-0 ${
                    log.level === "error"
                      ? "bg-red-500/20 text-red-300"
                      : log.level === "success"
                      ? "bg-emerald-500/20 text-emerald-300"
                      : log.level === "warn"
                      ? "bg-amber-500/20 text-amber-300"
                      : "bg-zinc-800 text-zinc-400"
                  }`}
                >
                  {log.stage}
                </span>
                <span className="text-zinc-300">{log.message}</span>
              </div>
            ))}
          </div>
        </section>
      </main>
    </div>
  );
}

