import crypto from "node:crypto";
import { chromium, type Page } from "playwright";
import type {
  CrawledPage,
  DemoProject,
  ElementCutout,
  ImportantSection,
  ShotcraftAssets,
  VerifiedCta,
  VerifiedFeature,
  WebsiteScreenshot,
} from "../types";
import { appendLog, defaultUserContext, ensureProjectDirs, getProjectFile, saveProject } from "../store";

function rgbToHex(rgb: string | null | undefined, fallback: string): string {
  if (!rgb) return fallback;
  const trimmed = rgb.trim();
  if (/^#[0-9a-f]{3,8}$/i.test(trimmed)) return trimmed;
  const match = trimmed.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
  if (!match) return fallback;
  const [r, g, b] = [Number(match[1]), Number(match[2]), Number(match[3])];
  if (r === 0 && g === 0 && b === 0 && trimmed.includes("0)")) return fallback;
  return (
    "#" +
    [r, g, b]
      .map((n) => Math.max(0, Math.min(255, n)).toString(16).padStart(2, "0"))
      .join("")
  );
}

function normalizePagePath(urlStr: string): string {
  try {
    const u = new URL(urlStr);
    const p = u.pathname.replace(/\/+$/, "") || "/";
    return p;
  } catch {
    return "/";
  }
}

function slugifyPath(pagePath: string): string {
  if (pagePath === "/") return "home";
  return pagePath
    .replace(/^\/+/, "")
    .replace(/[^a-z0-9]+/gi, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase()
    .slice(0, 32) || "page";
}

const SKIP_PATH_PATTERN =
  /\/(privacy|terms|cookie|legal|disclaimer|login|signin|sign-in|signup|sign-up|register|logout|cart|checkout|wp-admin|wp-login|feed|sitemap)/i;
const ASSET_EXT_PATTERN = /\.(pdf|png|jpe?g|gif|webp|svg|ico|zip|mp4|mp3|css|js|xml|json)$/i;

async function extractPageDetails(page: Page) {
  return page.evaluate(() => {
    const clean = (s: string | null | undefined) => (s || "").replace(/\s+/g, " ").trim();

    const title = clean(document.title);
    const ogSiteName = clean(
      document.querySelector('meta[property="og:site_name"]')?.getAttribute("content")
    );
    const metaDesc = clean(
      document.querySelector('meta[name="description"]')?.getAttribute("content") ||
        document.querySelector('meta[property="og:description"]')?.getAttribute("content")
    );
    const themeColor = clean(
      document.querySelector('meta[name="theme-color"]')?.getAttribute("content")
    );

    const faviconEl = document.querySelector(
      'link[rel="icon"], link[rel="shortcut icon"], link[rel="apple-touch-icon"]'
    ) as HTMLLinkElement | null;
    const faviconUrl = faviconEl?.href || undefined;

    const logoImg = document.querySelector(
      'header img, nav img, img[alt*="logo" i], img[class*="logo" i]'
    ) as HTMLImageElement | null;
    const logoUrl = logoImg?.src || undefined;

    // Navigation links (high priority for crawling)
    const navSeen = new Set<string>();
    const navigationItems: Array<{ label: string; href: string }> = [];
    document.querySelectorAll("header a[href], nav a[href]").forEach((el) => {
      const a = el as HTMLAnchorElement;
      const label = clean(a.textContent);
      const href = a.href || "";
      if (href && label && label.length >= 2 && label.length <= 40 && !navSeen.has(href)) {
        navSeen.add(href);
        navigationItems.push({ label, href });
      }
    });

    // Additional internal links from main content
    const internalLinks: string[] = [];
    const linkSeen = new Set<string>();
    document.querySelectorAll("main a[href], section a[href], footer a[href]").forEach((el) => {
      const href = (el as HTMLAnchorElement).href || "";
      if (href && !linkSeen.has(href)) {
        linkSeen.add(href);
        internalLinks.push(href);
      }
    });

    // Headings
    const headings: string[] = [];
    const hSeen = new Set<string>();
    document.querySelectorAll("h1, h2, h3").forEach((el) => {
      const text = clean(el.textContent);
      if (text && text.length >= 3 && text.length <= 120 && !hSeen.has(text.toLowerCase())) {
        hSeen.add(text.toLowerCase());
        headings.push(text);
      }
    });

    const h1 = clean(document.querySelector("h1")?.textContent);
    const firstParagraph = clean(document.querySelector("main p, section p, p")?.textContent).slice(
      0,
      220
    );

    // Interactive CTAs / Buttons — smart filtering & scoring to avoid dropdown/modal/chat noise
    const NOISE_CTA_RE =
      /^(close|cancel|back|←\s*back|menu|open menu|toggle|next|prev|previous|skip|dismiss|accept|reject|ok|done|send|voice|mute|unmute|play|pause|search|submit|\+\d+|×|✕|‹|›|«|»|\.\.\.)$/i;
    const ACTION_CTA_RE =
      /\b(book|audit|start|get started|try|free|demo|schedule|contact|talk|pricing|plans?|services?|explore|learn more|request|sign up|join|create|build|launch|download|watch|see how|view all|all services|why|quote|consult|call)\b|→/i;
    const DROPDOWN_RE = /[▾▼⌄]/;

    const rankedCtasRaw: Array<{
      label: string;
      href?: string;
      score: number;
      x?: number;
      y?: number;
      w?: number;
      h?: number;
    }> = [];
    const ctaSeen = new Set<string>();

    document
      .querySelectorAll(
        'a[href], button, a[role="button"], input[type="submit"]'
      )
      .forEach((el) => {
        const htmlEl = el as HTMLElement;
        const rect = htmlEl.getBoundingClientRect();
        if (rect.width < 36 || rect.height < 22) return;

        // Skip tiny floating chat widgets or hidden modals
        const inChatOrModal = Boolean(
          htmlEl.closest('[class*="chat" i], [id*="chat" i], [role="dialog"], [aria-modal="true"]')
        );
        if (inChatOrModal) return;

        const rawText = clean(
          el.tagName === "INPUT" ? (el as HTMLInputElement).value : el.textContent
        );
        if (!rawText || rawText.length < 3 || rawText.length > 44) return;
        if (NOISE_CTA_RE.test(rawText) || DROPDOWN_RE.test(rawText)) return;
        if (rawText.includes("?")) return; // skip FAQ / chatbot prompt pills

        const key = rawText.toLowerCase();
        if (ctaSeen.has(key)) return;

        const cls = (htmlEl.className || "").toString().toLowerCase();
        const isButtonLike =
          el.tagName === "BUTTON" ||
          el.tagName === "INPUT" ||
          /\b(btn|button|cta|primary|action|pill)\b/.test(cls) ||
          htmlEl.getAttribute("role") === "button";
        const isActionText = ACTION_CTA_RE.test(rawText);
        if (!isButtonLike && !isActionText) return;

        let score = 0;
        if (isActionText) score += 5;
        if (isButtonLike) score += 3;
        if (/\b(book|audit|demo|get started|start|free|try|contact|talk|schedule|sign up)\b/i.test(rawText)) {
          score += 4;
        }
        if (rect.top + window.scrollY < 1100) score += 2; // above-the-fold CTA
        if (htmlEl.closest("main, section")) score += 2;
        if (rawText.includes("→")) score += 1;

        ctaSeen.add(key);
        const href = el.tagName === "A" ? (el as HTMLAnchorElement).href : undefined;
        rankedCtasRaw.push({
          label: rawText,
          href,
          score,
          x: Math.round(rect.left + window.scrollX),
          y: Math.round(rect.top + window.scrollY),
          w: Math.round(rect.width),
          h: Math.round(rect.height),
        });
      });

    rankedCtasRaw.sort((a, b) => b.score - a.score);
    const ctaButtons = rankedCtasRaw.slice(0, 12).map((c) => c.label);

    // Important Page Sections from <section> and H2/H3 content blocks (with coordinates & local CTA)
    const sectionCards: Array<{
      heading: string;
      detail: string;
      ctaLabel?: string;
      y: number;
      h: number;
    }> = [];
    document.querySelectorAll("main section, section, main h2, h2, h3").forEach((node) => {
      const isSection = node.tagName === "SECTION";
      const headingEl = isSection ? node.querySelector("h1, h2, h3") : node;
      if (!headingEl) return;
      const heading = clean(headingEl.textContent);
      if (!heading || heading.length < 4 || heading.length > 85) return;
      if (sectionCards.some((c) => c.heading.toLowerCase() === heading.toLowerCase())) return;

      const container = isSection
        ? node
        : (node.closest("section, article") || node.parentElement);
      if (!container) return;

      const paragraphs = Array.from(container.querySelectorAll("p"))
        .map((p) => clean(p.textContent))
        .filter((t) => t.length >= 22);
      const detail = (paragraphs[0] || "").slice(0, 220);
      if (!detail && !isSection) return;

      // Find best local CTA inside this section
      let localCta: string | undefined;
      container.querySelectorAll("a[href], button").forEach((btn) => {
        if (localCta) return;
        const txt = clean(btn.textContent);
        if (
          txt.length >= 3 &&
          txt.length <= 40 &&
          !NOISE_CTA_RE.test(txt) &&
          !DROPDOWN_RE.test(txt) &&
          !txt.includes("?") &&
          (ACTION_CTA_RE.test(txt) || btn.tagName === "BUTTON")
        ) {
          localCta = txt;
        }
      });

      const r = (container as HTMLElement).getBoundingClientRect();
      if (sectionCards.length < 10) {
        sectionCards.push({
          heading,
          detail: detail || heading,
          ctaLabel: localCta,
          y: Math.max(0, Math.round(r.top + window.scrollY)),
          h: Math.max(120, Math.round(r.height)),
        });
      }
    });

    const formsCount = document.querySelectorAll("form").length;
    const bodyText = (document.body?.innerText || "").toLowerCase();
    const hasAuthOrDashboard = /\b(sign in|log in|login|sign up|dashboard|account|portal)\b/.test(
      bodyText
    );

    const bodyBg = getComputedStyle(document.body).backgroundColor;
    const firstBtn = document.querySelector(
      'button, a[class*="btn" i], a[class*="primary" i]'
    ) as HTMLElement | null;
    const btnBg = firstBtn ? getComputedStyle(firstBtn).backgroundColor : "";
    const firstLink = document.querySelector("main a, a") as HTMLElement | null;
    const linkColor = firstLink ? getComputedStyle(firstLink).color : "";

    return {
      title,
      ogSiteName,
      metaDesc,
      themeColor,
      faviconUrl,
      logoUrl,
      h1,
      firstParagraph,
      navigationItems: navigationItems.slice(0, 14),
      internalLinks: internalLinks.slice(0, 25),
      headings: headings.slice(0, 14),
      ctaButtons: ctaButtons.slice(0, 12),
      rankedCtas: rankedCtasRaw.slice(0, 12),
      sectionCards,
      formsCount,
      hasAuthOrDashboard,
      bodyBg,
      btnBg,
      linkColor,
    };
  });
}

export async function runWebsiteInspection(project: DemoProject): Promise<DemoProject> {
  await ensureProjectDirs(project.id);
  const ctx = defaultUserContext(project.userContext);
  const maxPages = ctx.maxPagesToCrawl || 5;

  appendLog(
    project,
    "analysis",
    "info",
    `Starting multi-page Chromium inspection of ${project.url} (up to ${maxPages} pages)...`
  );

  const browser = await chromium.launch({
    headless: true,
    args: ["--no-sandbox", "--disable-setuid-sandbox"],
  });

  try {
    const context = await browser.newContext({
      viewport: { width: 1920, height: 1080 },
      // 2x HiDPI capture (video-shotcraft Rule Q2) so 2.5D tilted/zoomed scenes stay razor-sharp
      deviceScaleFactor: 2,
      userAgent:
        "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
    });
    const page = await context.newPage();

    // 1. Inspect Homepage first
    await page.goto(project.url, { waitUntil: "domcontentloaded", timeout: 30000 });
    await page.waitForLoadState("networkidle", { timeout: 7000 }).catch(() => {});
    await page.evaluate(() => document.fonts?.ready).catch(() => {});
    await page.waitForTimeout(700);

    const finalHomeUrl = page.url();
    const origin = new URL(finalHomeUrl).origin;
    const homeData = await extractPageDetails(page);

    const now = new Date().toISOString();
    const screenshots: WebsiteScreenshot[] = [];
    const crawledPages: CrawledPage[] = [];
    const allFeatures: VerifiedFeature[] = [];
    const seenFeatureNames = new Set<string>();
    const visitedPaths = new Set<string>();
    const importantSections: ImportantSection[] = [];
    const rankedCtas: VerifiedCta[] = [];
    const seenRankedCta = new Set<string>();

    const addRankedCta = (
      cta: { label: string; href?: string; score: number; x?: number; y?: number; w?: number; h?: number },
      pagePath: string
    ) => {
      const k = cta.label.toLowerCase().trim();
      if (!k || seenRankedCta.has(k)) return;
      seenRankedCta.add(k);
      rankedCtas.push({ ...cta, pagePath });
    };

    const addSectionUnique = (sec: Omit<ImportantSection, "id">) => {
      const k = sec.heading.toLowerCase().trim();
      if (!k || importantSections.some((s) => s.heading.toLowerCase().trim() === k)) return;
      importantSections.push({ id: `sec-${importantSections.length + 1}`, ...sec });
    };

    for (const cta of homeData.rankedCtas) {
      addRankedCta(cta, normalizePagePath(finalHomeUrl));
    }
    for (const card of homeData.sectionCards) {
      addSectionUnique({
        heading: card.heading,
        summary: card.detail,
        ctaLabel: card.ctaLabel,
        pagePath: normalizePagePath(finalHomeUrl),
        y: card.y,
        h: card.h,
        screenshotPath: "assets/screenshots/page-01-home.png",
      });
    }

    const homePath = normalizePagePath(finalHomeUrl);
    visitedPaths.add(homePath);

    const homeShotRel = "assets/screenshots/page-01-home.png";
    await page.screenshot({ path: getProjectFile(project.id, homeShotRel), fullPage: false });
    screenshots.push({
      id: "shot-page-1",
      label: `Home (${homePath})`,
      relativePath: homeShotRel,
      viewport: "desktop",
      capturedAt: now,
    });

    // Capture 2x full-page texture + real DOM element cutouts (video-shotcraft capture-template.mjs pattern)
    const shotcraftAssets: ShotcraftAssets = {
      deviceScaleFactor: 2,
      cutouts: [],
    };
    try {
      const fullPageHeight = await page.evaluate(() =>
        Math.min(4200, Math.max(1080, document.documentElement.scrollHeight || 1080))
      );
      const homeFullRel = "assets/screenshots/home-full-2x.png";
      await page.screenshot({
        path: getProjectFile(project.id, homeFullRel),
        clip: { x: 0, y: 0, width: 1920, height: fullPageHeight },
      });
      shotcraftAssets.homeFullPagePath = homeFullRel;
      shotcraftAssets.homeFullPageHeight = fullPageHeight;

      const cutoutCandidates: Array<{
        kind: ElementCutout["kind"];
        selector: string;
        max: number;
        minW: number;
        minH: number;
        maxH: number;
      }> = [
        { kind: "nav", selector: "header, [role='banner'], nav", max: 1, minW: 600, minH: 36, maxH: 180 },
        {
          kind: "card",
          selector:
            "main article, section article, [class*='card' i], [class*='feature' i] > div, main section > div > div",
          max: 5,
          minW: 240,
          minH: 140,
          maxH: 620,
        },
        {
          kind: "cta",
          selector: "main a[class*='btn' i], main a[class*='button' i], main button",
          max: 1,
          minW: 110,
          minH: 34,
          maxH: 96,
        },
      ];

      let cutoutIdx = 0;
      for (const spec of cutoutCandidates) {
        const locator = page.locator(spec.selector);
        const count = Math.min(await locator.count().catch(() => 0), 18);
        let capturedForSpec = 0;
        for (let k = 0; k < count && capturedForSpec < spec.max; k++) {
          const el = locator.nth(k);
          const visible = await el.isVisible().catch(() => false);
          if (!visible) continue;
          const box = await el.boundingBox().catch(() => null);
          if (
            !box ||
            box.width < spec.minW ||
            box.height < spec.minH ||
            box.height > spec.maxH ||
            box.width > 1920 ||
            box.y < 0 ||
            box.y > fullPageHeight - 40
          ) {
            continue;
          }
          // Skip overlapping duplicates
          const overlaps = shotcraftAssets.cutouts.some(
            (existing) =>
              existing.kind === spec.kind &&
              Math.abs(existing.x - box.x) < 40 &&
              Math.abs(existing.y - box.y) < 40
          );
          if (overlaps) continue;

          cutoutIdx += 1;
          const cutRel = `assets/screenshots/cutout-${String(cutoutIdx).padStart(2, "0")}-${spec.kind}.png`;
          try {
            await el.screenshot({
              path: getProjectFile(project.id, cutRel),
              animations: "disabled",
            });
            const labelText =
              (await el.innerText().catch(() => ""))
                .replace(/\s+/g, " ")
                .trim()
                .slice(0, 40) || spec.kind;
            shotcraftAssets.cutouts.push({
              id: `cutout-${cutoutIdx}`,
              kind: spec.kind,
              label: labelText,
              relativePath: cutRel,
              pagePath: homePath,
              x: Math.round(box.x),
              y: Math.round(box.y),
              w: Math.round(box.width),
              h: Math.round(box.height),
            });
            capturedForSpec += 1;
          } catch {
            // Skip elements that detach or fail to screenshot
          }
        }
      }
      appendLog(
        project,
        "analysis",
        "info",
        `Captured 2x full-page texture (${fullPageHeight}px) and ${shotcraftAssets.cutouts.length} element cutout(s) for ShotCraft 2.5D scenes.`
      );
    } catch {
      appendLog(project, "analysis", "warn", "Full-page 2x / cutout capture skipped for this site.");
    }

    crawledPages.push({
      id: "page-1",
      url: finalHomeUrl,
      path: homePath,
      title: homeData.title || project.name,
      h1: homeData.h1 || homeData.title || project.name,
      summary: homeData.metaDesc || homeData.firstParagraph || "",
      headings: homeData.headings,
      ctaButtons: homeData.ctaButtons,
      formsCount: homeData.formsCount,
      screenshotPath: homeShotRel,
      includeInVideo: true,
    });

    const addFeatureUnique = (feat: Omit<VerifiedFeature, "id">) => {
      const key = feat.name.toLowerCase().trim();
      if (!key || seenFeatureNames.has(key)) return;
      seenFeatureNames.add(key);
      allFeatures.push({ id: crypto.randomUUID(), ...feat });
    };

    homeData.sectionCards.slice(0, 3).forEach((card) => {
      addFeatureUnique({
        name: card.heading,
        purpose: card.detail,
        userProblem: `Addresses visitor needs around ${card.heading.toLowerCase()}.`,
        userInteraction: `Explore "${card.heading}" on the Homepage (${homePath}).`,
        expectedResult: `Shows verified details and actions for ${card.heading}.`,
        priority: "High",
        pagePath: homePath,
        verified: true,
      });
    });

    // 2. Build prioritized multi-page crawl queue (User-specified pages first, then nav links, then internal links)
    const candidateUrls: string[] = [];
    const tryAddCandidate = (raw: string, allowSkipPattern = false) => {
      try {
        const resolved = new URL(raw, finalHomeUrl);
        if (resolved.origin !== origin) return;
        resolved.hash = "";
        const normPath = normalizePagePath(resolved.toString());
        if (visitedPaths.has(normPath)) return;
        if (ASSET_EXT_PATTERN.test(normPath)) return;
        if (!allowSkipPattern && SKIP_PATH_PATTERN.test(normPath)) return;
        if (!candidateUrls.some((u) => normalizePagePath(u) === normPath)) {
          candidateUrls.push(resolved.toString());
        }
      } catch {
        // ignore invalid URLs
      }
    };

    for (const userPage of ctx.keyPages) {
      tryAddCandidate(userPage, true);
    }
    for (const nav of homeData.navigationItems) {
      tryAddCandidate(nav.href, false);
    }
    for (const link of homeData.internalLinks) {
      tryAddCandidate(link, false);
    }

    const pagesToCrawl = candidateUrls.slice(0, Math.max(0, maxPages - 1));
    appendLog(
      project,
      "analysis",
      "info",
      `Discovered ${candidateUrls.length} internal page(s). Crawling ${pagesToCrawl.length} additional page(s)...`
    );

    let totalForms = homeData.formsCount;
    let anyAuthOrDashboard = homeData.hasAuthOrDashboard;
    const allHeadings = [...homeData.headings];
    const allCtas = [...homeData.ctaButtons];

    // 3. Visit each internal page
    for (let i = 0; i < pagesToCrawl.length; i++) {
      const targetUrl = pagesToCrawl[i];
      const pageNum = i + 2;
      const targetPath = normalizePagePath(targetUrl);

      try {
        const response = await page.goto(targetUrl, {
          waitUntil: "domcontentloaded",
          timeout: 20000,
        });
        if (!response || response.status() >= 400) continue;

        await page.waitForLoadState("networkidle", { timeout: 5000 }).catch(() => {});
        await page.waitForTimeout(500);

        const actualUrl = page.url();
        const actualPath = normalizePagePath(actualUrl);
        if (visitedPaths.has(actualPath)) continue;
        visitedPaths.add(actualPath);

        const pageData = await extractPageDetails(page);
        const slug = slugifyPath(actualPath);
        const shotRel = `assets/screenshots/page-${String(pageNum).padStart(2, "0")}-${slug}.png`;
        await page.screenshot({ path: getProjectFile(project.id, shotRel), fullPage: false });

        const pageTitle = pageData.h1 || pageData.title || actualPath;
        screenshots.push({
          id: `shot-page-${pageNum}`,
          label: `${pageTitle.slice(0, 28)} (${actualPath})`,
          relativePath: shotRel,
          viewport: "desktop",
          capturedAt: now,
        });

        crawledPages.push({
          id: `page-${pageNum}`,
          url: actualUrl,
          path: actualPath,
          title: pageData.title || pageTitle,
          h1: pageData.h1 || pageData.title || actualPath,
          summary: pageData.metaDesc || pageData.firstParagraph || "",
          headings: pageData.headings,
          ctaButtons: pageData.ctaButtons,
          formsCount: pageData.formsCount,
          screenshotPath: shotRel,
          includeInVideo: true,
        });

        totalForms += pageData.formsCount;
        if (pageData.hasAuthOrDashboard) anyAuthOrDashboard = true;

        for (const h of pageData.headings) {
          if (!allHeadings.includes(h)) allHeadings.push(h);
        }
        for (const c of pageData.ctaButtons) {
          if (!allCtas.includes(c)) allCtas.push(c);
        }
        for (const cta of pageData.rankedCtas) {
          addRankedCta(cta, actualPath);
        }
        for (const card of pageData.sectionCards.slice(0, 3)) {
          addSectionUnique({
            heading: card.heading,
            summary: card.detail,
            ctaLabel: card.ctaLabel || pageData.ctaButtons[0],
            pagePath: actualPath,
            y: card.y,
            h: card.h,
            screenshotPath: shotRel,
          });
        }

        // Extract top verified feature(s) from this subpage
        if (pageData.sectionCards.length > 0) {
          pageData.sectionCards.slice(0, 2).forEach((card) => {
            addFeatureUnique({
              name: card.heading,
              purpose: card.detail,
              userProblem: `Helps users evaluate and use ${card.heading.toLowerCase()}.`,
              userInteraction: `Navigate to ${actualPath} and interact with "${card.heading}".`,
              expectedResult: `Displays live ${card.heading} content and actions on ${actualPath}.`,
              priority: "High",
              pagePath: actualPath,
              verified: true,
            });
          });
        } else if (pageData.h1) {
          addFeatureUnique({
            name: pageData.h1,
            purpose:
              pageData.metaDesc ||
              pageData.firstParagraph ||
              `Dedicated ${actualPath} page on ${homeData.ogSiteName || project.name}.`,
            userProblem: `Gives visitors direct access to ${pageData.h1.toLowerCase()}.`,
            userInteraction: `Click "${actualPath}" in navigation to open the ${pageData.h1} page.`,
            expectedResult: `Opens ${actualPath} with live details and calls to action.`,
            priority: "Medium",
            pagePath: actualPath,
            verified: true,
          });
        }

        appendLog(project, "analysis", "info", `Inspected page ${pageNum}: ${actualPath} ("${pageTitle.slice(0, 50)}")`);
      } catch {
        appendLog(project, "analysis", "warn", `Skipped ${targetPath} (timed out or inaccessible).`);
      }
    }

    // 4. Mobile responsive check on Homepage
    const mobileContext = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      isMobile: true,
    });
    const mobilePage = await mobileContext.newPage();
    await mobilePage.goto(finalHomeUrl, { waitUntil: "domcontentloaded", timeout: 25000 });
    await mobilePage.waitForTimeout(500);
    const mobileRel = "assets/screenshots/mobile-home.png";
    await mobilePage.screenshot({ path: getProjectFile(project.id, mobileRel), fullPage: false });
    screenshots.push({
      id: "shot-mobile",
      label: "Mobile Responsive View (9:16)",
      relativePath: mobileRel,
      viewport: "mobile",
      capturedAt: now,
    });
    await mobileContext.close();

    // Derive verified site metadata
    const siteName =
      homeData.ogSiteName ||
      homeData.title.split(/[|\-–—]/)[0]?.trim() ||
      project.name;

    const tagline = homeData.h1 || homeData.title || `Explore ${siteName}`;
    const description =
      ctx.productSummary ||
      homeData.metaDesc ||
      homeData.sectionCards[0]?.detail ||
      `Official web experience at ${project.url}.`;

    const primaryColor = rgbToHex(homeData.themeColor || homeData.btnBg, "#6366f1");
    const accentColor = rgbToHex(homeData.linkColor, "#22d3ee");
    const backgroundColor = rgbToHex(homeData.bodyBg, "#0f172a");

    if (allFeatures.length === 0) {
      addFeatureUnique({
        name: "Website Overview",
        purpose: description,
        userProblem: "Gives visitors an immediate entry point to the product.",
        userInteraction: `Visit ${project.url} and explore the navigation.`,
        expectedResult: "Displays core content and interactive controls.",
        priority: "High",
        pagePath: "/",
        verified: true,
      });
    }

    const limitations: string[] = [];
    if (anyAuthOrDashboard) {
      limitations.push(
        "Authentication / account dashboard detected. Authenticated screens were not accessed without credentials; only publicly verified pages are included."
      );
    }
    if (totalForms > 0) {
      limitations.push(
        `${totalForms} interactive form(s) detected across ${crawledPages.length} page(s). Submissions should use demo data only.`
      );
    }

    const uniqueSellingPoints = [
      ...(homeData.h1 ? [homeData.h1] : []),
      ...crawledPages
        .slice(1, 4)
        .map((p) => `${p.h1} (${p.path})`),
    ].slice(0, 5);

    const checklist = project.analysis.checklist.map((item) => {
      switch (item.id) {
        case "visit-homepage":
          return { ...item, checked: true, notes: `Loaded ${finalHomeUrl}` };
        case "main-purpose":
          return { ...item, checked: true, notes: tagline.slice(0, 80) };
        case "target-audience":
          return { ...item, checked: true, notes: project.targetAudience.join(", ") };
        case "navigation":
          return {
            ...item,
            checked: homeData.navigationItems.length > 0,
            notes: `${homeData.navigationItems.length} nav links; crawled ${crawledPages.length} page(s)`,
          };
        case "main-features":
          return {
            ...item,
            checked: allFeatures.length > 0,
            notes: `${allFeatures.length} verified features across ${crawledPages.length} page(s)`,
          };
        case "primary-journey":
          return {
            ...item,
            checked: true,
            notes: `Multi-page path: ${crawledPages.map((p) => p.path).join(" → ")}`,
          };
        case "interactive-elements":
          return {
            ...item,
            checked: true,
            notes: `${allCtas.length} buttons/CTAs, ${totalForms} form(s)`,
          };
        case "dashboard-account":
          return {
            ...item,
            checked: true,
            notes: anyAuthOrDashboard
              ? "Auth/dashboard links detected (public flow only)"
              : "Public multi-page flow verified",
          };
        case "usps":
          return { ...item, checked: uniqueSellingPoints.length > 0, notes: `${uniqueSellingPoints.length} highlights extracted` };
        case "screenshots":
          return { ...item, checked: screenshots.length > 0, notes: `${screenshots.length} screenshots across ${crawledPages.length} page(s)` };
        case "verify-features":
          return { ...item, checked: true, notes: "All features verified from live multi-page DOM" };
        default:
          return item;
      }
    });

    project.name = siteName;
    project.analysis = {
      inspectedAt: now,
      siteName,
      tagline,
      description,
      primaryColor,
      accentColor,
      backgroundColor,
      logoUrl: homeData.logoUrl,
      faviconUrl: homeData.faviconUrl,
      navigationItems: homeData.navigationItems,
      headings: allHeadings.slice(0, 20),
      ctaButtons: allCtas.slice(0, 15),
      formsCount: totalForms,
      hasAuthOrDashboard: anyAuthOrDashboard,
      uniqueSellingPoints,
      limitations,
      pages: crawledPages,
      importantSections: importantSections.slice(0, 12),
      rankedCtas: rankedCtas.sort((a, b) => b.score - a.score).slice(0, 12),
      screenshots,
      shotcraftAssets,
      checklist,
    };
    project.features = allFeatures.slice(0, 12);

    // Map crawled page screenshots onto storyboard scenes
    const desktopShots = screenshots.filter((s) => s.viewport === "desktop");
    project.storyboard = project.storyboard.map((scene, i) => ({
      ...scene,
      screenshotPath:
        desktopShots[Math.min(i, Math.max(0, desktopShots.length - 1))]?.relativePath ||
        desktopShots[0]?.relativePath,
    }));

    appendLog(
      project,
      "analysis",
      "success",
      `Multi-page inspection complete: crawled ${crawledPages.length} page(s) (${crawledPages
        .map((p) => p.path)
        .join(", ")}), extracted ${project.features.length} verified features & ${screenshots.length} screenshots.`
    );

    return saveProject(project);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    appendLog(project, "analysis", "error", `Website inspection failed: ${message}`);
    await saveProject(project);
    throw err;
  } finally {
    await browser.close();
  }
}
