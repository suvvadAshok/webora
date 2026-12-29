export type TargetAudience =
  | "First-time visitors"
  | "Potential customers"
  | "Existing users"
  | "Business owners or professionals"
  | "People evaluating the product";

export type DurationPreset = "main-60s" | "extended-120s";

export type FeaturePriority = "High" | "Medium" | "Low";

export type PipelineStage =
  | "analysis"
  | "script"
  | "recording"
  | "voiceover"
  | "render"
  | "qa"
  | "deliverables";

export interface InspectionChecklistItem {
  id: string;
  label: string;
  checked: boolean;
  notes?: string;
}

export interface VerifiedFeature {
  id: string;
  name: string;
  purpose: string;
  userProblem: string;
  userInteraction: string;
  expectedResult: string;
  priority: FeaturePriority;
  pagePath?: string;
  selector?: string;
  verified: boolean;
}

export interface CrawledPage {
  id: string;
  url: string;
  path: string;
  title: string;
  h1: string;
  summary: string;
  headings: string[];
  ctaButtons: string[];
  formsCount: number;
  screenshotPath?: string;
  includeInVideo: boolean;
}

export type VideoTone =
  | "Modern SaaS"
  | "Professional & Trustworthy"
  | "Energetic & Bold"
  | "Friendly & Simple";

export interface UserBriefContext {
  productSummary: string;
  problemSolved: string;
  keyFeaturesFocus: string;
  keyPages: string[];
  maxPagesToCrawl: number;
  preferredCta: string;
  tone: VideoTone;
}

export interface WebsiteScreenshot {
  id: string;
  label: string;
  relativePath: string;
  viewport: "desktop" | "mobile";
  capturedAt: string;
}

export interface ElementCutout {
  id: string;
  kind: "nav" | "hero" | "card" | "cta";
  label: string;
  relativePath: string;
  pagePath: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface ImportantSection {
  id: string;
  heading: string;
  summary: string;
  ctaLabel?: string;
  pagePath: string;
  y?: number;
  h?: number;
  screenshotPath?: string;
}

export interface VerifiedCta {
  label: string;
  href?: string;
  pagePath: string;
  score: number;
  x?: number;
  y?: number;
  w?: number;
  h?: number;
}

export interface ShotcraftAssets {
  homeFullPagePath?: string;
  homeFullPageHeight?: number;
  deviceScaleFactor?: number;
  cutouts: ElementCutout[];
}

export type ShotcraftBgmTrack = "none" | "house-vibez" | "cat-walk" | "tonight-hiphop";

export interface HyperFramesRenderOptions {
  quality?: HyperFramesQuality;
  enableSfx?: boolean;
  bgmTrack?: ShotcraftBgmTrack;
}

export interface WebsiteAnalysis {
  inspectedAt?: string;
  siteName: string;
  tagline: string;
  description: string;
  primaryColor: string;
  accentColor: string;
  backgroundColor: string;
  logoUrl?: string;
  faviconUrl?: string;
  navigationItems: Array<{ label: string; href: string }>;
  headings: string[];
  ctaButtons: string[];
  formsCount: number;
  hasAuthOrDashboard: boolean;
  uniqueSellingPoints: string[];
  limitations: string[];
  pages?: CrawledPage[];
  importantSections?: ImportantSection[];
  rankedCtas?: VerifiedCta[];
  screenshots: WebsiteScreenshot[];
  shotcraftAssets?: ShotcraftAssets;
  checklist: InspectionChecklistItem[];
}

export type SceneKey =
  | "introduction"
  | "problem"
  | "overview"
  | "features"
  | "how-it-works"
  | "closing";

export interface StoryboardScene {
  id: string;
  key: SceneKey;
  title: string;
  objective: string;
  startSec: number;
  endSec: number;
  visualNotes: string[];
  voiceover: string;
  onScreenText: string;
  screenshotPath?: string;
  recordingClipPath?: string;
}

export interface RecordingClip {
  id: string;
  sceneKey: SceneKey;
  label: string;
  relativePath: string;
  durationSec: number;
  resolution: string;
  pagesVisited?: string[];
  recordedAt: string;
}

export interface SubtitleCue {
  index: number;
  startSec: number;
  endSec: number;
  text: string;
}

export interface VoiceoverAsset {
  provider: "edge-tts" | "openai" | "elevenlabs" | "local-fallback";
  voice: string;
  audioPath?: string;
  srtPath?: string;
  durationSec?: number;
  cues: SubtitleCue[];
  generatedAt?: string;
}

export type RenderEngine = "hyperframes" | "ffmpeg";

export type HyperFramesQuality = "draft" | "looks" | "delivery";

export interface ExportDeliverables {
  mainVideo16x9?: string;
  extendedVideo16x9?: string;
  verticalVideo9x16?: string;
  voiceoverAudio?: string;
  subtitleSrt?: string;
  thumbnailPng?: string;
  scriptStoryboardMd?: string;
  projectJson?: string;
  hyperframes16x9Index?: string;
  hyperframes9x16Index?: string;
  renderEngine?: RenderEngine;
  renderedAt?: string;
}

export interface QAChecklistItem {
  id: string;
  category: "Content" | "Visuals" | "Audio" | "Final output";
  label: string;
  checked: boolean;
}

export interface PipelineLogEntry {
  id: string;
  stage: PipelineStage;
  level: "info" | "success" | "warn" | "error";
  message: string;
  timestamp: string;
}

export interface DemoProject {
  id: string;
  name: string;
  url: string;
  targetAudience: TargetAudience[];
  durationPreset: DurationPreset;
  userContext?: UserBriefContext;
  createdAt: string;
  updatedAt: string;
  analysis: WebsiteAnalysis;
  features: VerifiedFeature[];
  storyboard: StoryboardScene[];
  recordings: RecordingClip[];
  voiceover: VoiceoverAsset;
  deliverables: ExportDeliverables;
  qaChecklist: QAChecklistItem[];
  logs: PipelineLogEntry[];
}

export interface CreateProjectInput {
  name?: string;
  url: string;
  targetAudience?: TargetAudience[];
  durationPreset?: DurationPreset;
  userContext?: Partial<UserBriefContext>;
}

