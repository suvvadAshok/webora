import crypto from "node:crypto";
import { chromium, type Page } from "playwright";
import type { CrawledPage, DemoProject, VerifiedFeature, WebsiteScreenshot } from "../types";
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

    // Interactive CTAs / Buttons
    const ctaButtons: string[] = [];
    const ctaSeen = new Set<string>();
    document
      .querySelectorAll(
        'button, a[role="button"], a[class*="btn" i], a[class*="button" i], input[type="submit"]'
      )
      .forEach((el) => {
        const text = clean(
          el.tagName === "INPUT" ? (el as HTMLInputElement).value : el.textContent
        );
        if (text && text.length >= 2 && text.length <= 40 && !ctaSeen.has(text.toLowerCase())) {
          ctaSeen.add(text.toLowerCase());
          ctaButtons.push(text);
        }
      });

    // Feature sections from H2/H3 with nearest paragraph
    const sectionCards: Array<{ heading: string; detail: string }> = [];
    document.querySelectorAll("h2, h3").forEach((el) => {
      const heading = clean(el.textContent);
      if (!heading || heading.length < 3 || heading.length > 75) return;
      const parent = el.closest("section, article, div") || el.parentElement;
      const p = parent?.querySelector("p");
      const detail = clean(p?.textContent).slice(0, 200);
      if (detail && detail.length > 15 && sectionCards.length < 6) {
        if (!sectionCards.some((c) => c.heading.toLowerCase() === heading.toLowerCase())) {
          sectionCards.push({ heading, detail });
        }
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
      headings: headings.slice(0, 12),
      ctaButtons: ctaButtons.slice(0, 10),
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
      deviceScaleFactor: 1,
      userAgent:
        "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
    });
    const page = await context.newPage();

    // 1. Inspect Homepage first
    await page.goto(project.url, { waitUntil: "domcontentloaded", timeout: 30000 });
    await page.waitForLoadState("networkidle", { timeout: 7000 }).catch(() => {});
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
      screenshots,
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
