"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  Clapperboard,
  ExternalLink,
  Film,
  Globe,
  Loader2,
  Plus,
  Sparkles,
  Trash2,
  CheckCircle2,
} from "lucide-react";
import type { DemoProject, DurationPreset, TargetAudience, VideoTone } from "@/lib/types";

const TONE_OPTIONS: VideoTone[] = [
  "Modern SaaS",
  "Professional & Trustworthy",
  "Energetic & Bold",
  "Friendly & Simple",
];

const AUDIENCE_OPTIONS: TargetAudience[] = [
  "First-time visitors",
  "Potential customers",
  "Existing users",
  "Business owners or professionals",
  "People evaluating the product",
];

export default function HomePage() {
  const router = useRouter();
  const [projects, setProjects] = useState<DemoProject[]>([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [url, setUrl] = useState("");
  const [name, setName] = useState("");
  const [durationPreset, setDurationPreset] = useState<DurationPreset>("main-60s");
  const [selectedAudience, setSelectedAudience] = useState<TargetAudience[]>([
    "First-time visitors",
    "Potential customers",
  ]);
  const [productSummary, setProductSummary] = useState("");
  const [problemSolved, setProblemSolved] = useState("");
  const [keyFeaturesFocus, setKeyFeaturesFocus] = useState("");
  const [keyPagesInput, setKeyPagesInput] = useState("");
  const [maxPagesToCrawl, setMaxPagesToCrawl] = useState(5);
  const [preferredCta, setPreferredCta] = useState("");
  const [tone, setTone] = useState<VideoTone>("Modern SaaS");

  async function fetchProjects() {
    try {
      const res = await fetch("/api/projects");
      const data = await res.json();
      setProjects(data.projects || []);
    } catch {
      setError("Could not load projects.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    fetchProjects();
  }, []);

  function toggleAudience(aud: TargetAudience) {
    setSelectedAudience((prev) =>
      prev.includes(aud) ? prev.filter((a) => a !== aud) : [...prev, aud]
    );
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!url.trim()) return;
    setCreating(true);
    setError(null);
    try {
      const res = await fetch("/api/projects", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url: url.trim(),
          name: name.trim() || undefined,
          targetAudience:
            selectedAudience.length > 0 ? selectedAudience : ["First-time visitors"],
          durationPreset,
          userContext: {
            productSummary,
            problemSolved,
            keyFeaturesFocus,
            keyPages: keyPagesInput
              .split(",")
              .map((s) => s.trim())
              .filter(Boolean),
            maxPagesToCrawl,
            preferredCta,
            tone,
          },
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to create project");
      router.push(`/projects/${data.project.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to create project");
      setCreating(false);
    }
  }

  async function handleDelete(id: string) {
    if (!confirm("Delete this project and all its recorded/exported assets?")) return;
    await fetch(`/api/projects/${id}`, { method: "DELETE" });
    setProjects((prev) => prev.filter((p) => p.id !== id));
  }

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100">
      {/* Top Navbar */}
      <header className="border-b border-zinc-800/80 bg-zinc-950/80 backdrop-blur sticky top-0 z-20">
        <div className="max-w-6xl mx-auto px-6 h-16 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-indigo-500 to-cyan-400 flex items-center justify-center shadow-lg shadow-indigo-500/20">
              <Clapperboard className="w-5 h-5 text-zinc-950" />
            </div>
            <div>
              <h1 className="font-semibold text-base tracking-tight">Webora Studio</h1>
              <p className="text-xs text-zinc-400">Website Product Demo Video Pipeline</p>
            </div>
          </div>
          <div className="hidden sm:flex items-center gap-2 text-xs text-zinc-400 bg-zinc-900 border border-zinc-800 px-3 py-1.5 rounded-full">
            <Sparkles className="w-3.5 h-3.5 text-cyan-400" />
            <span>1920×1080 Landscape • 1080×1920 Vertical • 30 FPS H.264</span>
          </div>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-6 py-10 space-y-10">
        {/* Hero + New Project Card */}
        <section className="grid lg:grid-cols-5 gap-8 items-start">
          <div className="lg:col-span-2 space-y-5">
            <div className="inline-flex items-center gap-2 text-xs font-medium text-indigo-300 bg-indigo-500/10 border border-indigo-500/20 px-3 py-1 rounded-full">
              <Film className="w-3.5 h-3.5" />
              Production Brief Automation
            </div>
            <h2 className="text-3xl font-bold tracking-tight leading-tight">
              Turn any live website into a verified product demo video.
            </h2>
            <p className="text-sm text-zinc-400 leading-relaxed">
              Webora inspects the real website, documents verified features, writes a 6-scene
              storyboard, records clean 1920×1080 Chromium walkthroughs, synthesizes voiceover
              with <code className="text-zinc-200">.srt</code> captions, and exports H.264 MP4s
              for both widescreen and vertical social formats.
            </p>
            <div className="grid grid-cols-2 gap-2.5 pt-2 text-xs text-zinc-300">
              {[
                "1. Live DOM Analysis",
                "2. 6-Scene Storyboard",
                "3. 1080p Screen Capture",
                "4. Voiceover + SRT",
                "5. 16:9 & 9:16 H.264",
                "6. QA & 8 Deliverables",
              ].map((step) => (
                <div
                  key={step}
                  className="flex items-center gap-2 bg-zinc-900/70 border border-zinc-800/80 rounded-lg px-3 py-2"
                >
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  <span>{step}</span>
                </div>
              ))}
            </div>
          </div>

          <form
            onSubmit={handleCreate}
            className="lg:col-span-3 bg-zinc-900/60 border border-zinc-800 rounded-2xl p-6 space-y-5 shadow-xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="font-semibold text-base">New Demo Video Project</h3>
              <span className="text-xs text-zinc-500">Local defaults • No API key required</span>
            </div>

            {error && (
              <div className="text-xs text-red-300 bg-red-500/10 border border-red-500/30 rounded-lg px-3 py-2">
                {error}
              </div>
            )}

            <div className="grid sm:grid-cols-3 gap-4">
              <div className="sm:col-span-2 space-y-1.5">
                <label className="text-xs font-medium text-zinc-300">
                  Target Website URL <span className="text-red-400">*</span>
                </label>
                <div className="relative">
                  <Globe className="w-4 h-4 text-zinc-500 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    required
                    placeholder="https://example.com"
                    value={url}
                    onChange={(e) => setUrl(e.target.value)}
                    className="w-full bg-zinc-950 border border-zinc-800 focus:border-indigo-500 rounded-lg pl-9 pr-3 py-2.5 text-sm outline-none transition"
                  />
                </div>
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-zinc-300">Project Name (optional)</label>
                <input
                  type="text"
                  placeholder="Auto-detected"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full bg-zinc-950 border border-zinc-800 focus:border-indigo-500 rounded-lg px-3 py-2.5 text-sm outline-none transition"
                />
              </div>
            </div>

            <div className="space-y-2">
              <label className="text-xs font-medium text-zinc-300">Target Audience</label>
              <div className="flex flex-wrap gap-2">
                {AUDIENCE_OPTIONS.map((aud) => {
                  const active = selectedAudience.includes(aud);
                  return (
                    <button
                      key={aud}
                      type="button"
                      onClick={() => toggleAudience(aud)}
                      className={`text-xs px-3 py-1.5 rounded-full border transition cursor-pointer ${
                        active
                          ? "bg-indigo-500/20 border-indigo-400/50 text-indigo-200"
                          : "bg-zinc-950 border-zinc-800 text-zinc-400 hover:border-zinc-700"
                      }`}
                    >
                      {aud}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2">
              <label className="text-xs font-medium text-zinc-300">Duration Preset</label>
              <div className="grid sm:grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => setDurationPreset("main-60s")}
                  className={`text-left p-3 rounded-xl border transition cursor-pointer ${
                    durationPreset === "main-60s"
                      ? "bg-indigo-500/15 border-indigo-400/60"
                      : "bg-zinc-950 border-zinc-800 hover:border-zinc-700"
                  }`}
                >
                  <div className="text-sm font-medium">Main Product Demo (45–60s)</div>
                  <div className="text-xs text-zinc-400 mt-0.5">
                    2–3 core features • 16:9 + 9:16 Reels/Shorts
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => setDurationPreset("extended-120s")}
                  className={`text-left p-3 rounded-xl border transition cursor-pointer ${
                    durationPreset === "extended-120s"
                      ? "bg-indigo-500/15 border-indigo-400/60"
                      : "bg-zinc-950 border-zinc-800 hover:border-zinc-700"
                  }`}
                >
                  <div className="text-sm font-medium">Extended Walkthrough (90–120s)</div>
                  <div className="text-xs text-zinc-400 mt-0.5">
                    Deep dive up to 4 features • Full user journey
                  </div>
                </button>
              </div>
            </div>

            {/* Optional User Context & Multi-Page Crawl Brief */}
            <div className="border-t border-zinc-800 pt-4 space-y-3">
              <div className="flex items-center justify-between">
                <label className="text-xs font-semibold text-zinc-200">
                  Website Context &amp; Multi-Page Crawl (Recommended for clarity)
                </label>
                <span className="text-[11px] text-zinc-500">All fields optional</span>
              </div>

              <div className="grid sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-[11px] text-zinc-400">What does this website do?</label>
                  <textarea
                    rows={2}
                    placeholder="e.g. AI-powered growth consulting & performance marketing platform for B2B teams"
                    value={productSummary}
                    onChange={(e) => setProductSummary(e.target.value)}
                    className="w-full bg-zinc-950 border border-zinc-800 focus:border-indigo-500 rounded-lg px-3 py-2 text-xs outline-none"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] text-zinc-400">What problem does it solve?</label>
                  <textarea
                    rows={2}
                    placeholder="e.g. Companies struggle with fragmented marketing channels and slow manual growth ops"
                    value={problemSolved}
                    onChange={(e) => setProblemSolved(e.target.value)}
                    className="w-full bg-zinc-950 border border-zinc-800 focus:border-indigo-500 rounded-lg px-3 py-2 text-xs outline-none"
                  />
                </div>
              </div>

              <div className="grid sm:grid-cols-3 gap-3">
                <div className="sm:col-span-2 space-y-1">
                  <label className="text-[11px] text-zinc-400">
                    Specific pages to include (comma-separated, auto-discovers others)
                  </label>
                  <input
                    type="text"
                    placeholder="/services, /about, /case-studies, /contact"
                    value={keyPagesInput}
                    onChange={(e) => setKeyPagesInput(e.target.value)}
                    className="w-full bg-zinc-950 border border-zinc-800 focus:border-indigo-500 rounded-lg px-3 py-2 text-xs outline-none"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] text-zinc-400">Pages to crawl ({maxPagesToCrawl})</label>
                  <select
                    value={maxPagesToCrawl}
                    onChange={(e) => setMaxPagesToCrawl(Number(e.target.value))}
                    className="w-full bg-zinc-950 border border-zinc-800 rounded-lg px-2.5 py-2 text-xs"
                  >
                    {[2, 3, 4, 5, 6, 8].map((n) => (
                      <option key={n} value={n}>
                        Up to {n} pages
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid sm:grid-cols-3 gap-3">
                <div className="space-y-1">
                  <label className="text-[11px] text-zinc-400">Must-highlight features</label>
                  <input
                    type="text"
                    placeholder="e.g. AI audit tool, case studies"
                    value={keyFeaturesFocus}
                    onChange={(e) => setKeyFeaturesFocus(e.target.value)}
                    className="w-full bg-zinc-950 border border-zinc-800 focus:border-indigo-500 rounded-lg px-3 py-2 text-xs outline-none"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] text-zinc-400">Preferred CTA</label>
                  <input
                    type="text"
                    placeholder="e.g. Book a Free Consultation"
                    value={preferredCta}
                    onChange={(e) => setPreferredCta(e.target.value)}
                    className="w-full bg-zinc-950 border border-zinc-800 focus:border-indigo-500 rounded-lg px-3 py-2 text-xs outline-none"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] text-zinc-400">Video Tone</label>
                  <select
                    value={tone}
                    onChange={(e) => setTone(e.target.value as VideoTone)}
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
            </div>

            <button
              type="submit"
              disabled={creating}
              className="w-full bg-indigo-500 hover:bg-indigo-400 disabled:opacity-50 text-white font-medium text-sm py-2.5 px-4 rounded-xl flex items-center justify-center gap-2 transition cursor-pointer shadow-lg shadow-indigo-500/20"
            >
              {creating ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Creating Studio Workspace...
                </>
              ) : (
                <>
                  <Plus className="w-4 h-4" />
                  Create Project &amp; Open Studio
                </>
              )}
            </button>
          </form>
        </section>

        {/* Projects List */}
        <section className="space-y-4">
          <div className="flex items-center justify-between">
            <h3 className="text-lg font-semibold">Your Video Projects</h3>
            <span className="text-xs text-zinc-500">{projects.length} total</span>
          </div>

          {loading ? (
            <div className="flex items-center gap-2 text-sm text-zinc-400 py-8">
              <Loader2 className="w-4 h-4 animate-spin" /> Loading projects...
            </div>
          ) : projects.length === 0 ? (
            <div className="border border-dashed border-zinc-800 rounded-2xl p-10 text-center text-sm text-zinc-400">
              No demo video projects yet. Enter any website URL above to start your first
              production.
            </div>
          ) : (
            <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-4">
              {projects.map((p) => {
                const stagesDone = [
                  Boolean(p.analysis.inspectedAt),
                  Boolean(p.deliverables.scriptStoryboardMd),
                  p.recordings.length > 0,
                  Boolean(p.voiceover.audioPath),
                  Boolean(p.deliverables.renderedAt),
                ].filter(Boolean).length;

                return (
                  <div
                    key={p.id}
                    className="bg-zinc-900/60 border border-zinc-800 hover:border-zinc-700 rounded-2xl p-5 flex flex-col justify-between gap-4 transition"
                  >
                    <div className="space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <Link
                          href={`/projects/${p.id}`}
                          className="font-semibold text-base hover:text-indigo-300 transition truncate"
                        >
                          {p.name}
                        </Link>
                        <button
                          type="button"
                          onClick={() => handleDelete(p.id)}
                          className="text-zinc-500 hover:text-red-400 p-1 cursor-pointer"
                          title="Delete project"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                      <a
                        href={p.url}
                        target="_blank"
                        rel="noreferrer"
                        className="text-xs text-zinc-400 hover:text-zinc-200 inline-flex items-center gap-1 truncate max-w-full"
                      >
                        <span className="truncate">{p.url}</span>
                        <ExternalLink className="w-3 h-3 shrink-0" />
                      </a>
                      <div className="flex items-center gap-2 pt-1">
                        <span className="text-[11px] bg-zinc-800 text-zinc-300 px-2 py-0.5 rounded-md">
                          {p.durationPreset === "extended-120s" ? "90–120s" : "45–60s"}
                        </span>
                        <span className="text-[11px] bg-indigo-500/15 text-indigo-300 px-2 py-0.5 rounded-md">
                          {stagesDone}/5 stages done
                        </span>
                      </div>
                    </div>

                    <Link
                      href={`/projects/${p.id}`}
                      className="text-center text-xs font-medium bg-zinc-800 hover:bg-zinc-700 text-zinc-100 py-2 rounded-lg transition"
                    >
                      Open Production Studio →
                    </Link>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}
