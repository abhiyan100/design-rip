#!/usr/bin/env node
// Playwright capture for design-rip.
// Loads URL(s), takes screenshots at multiple viewports, dumps computed styles,
// component crops, hover states, tiles, and CSS custom properties to JSON.

import { chromium } from "playwright";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const args = parseArgs(process.argv.slice(2));
const url = args.url;

if (!url) {
  console.error(
    "Usage: capture.mjs --url <url> [--pages /a,/b] [--viewports 375,768,1440] [--out-dir ./.design-rip-cache] [--out design.md] [--wait-extra 0] [--scale 1|2] [--dark]",
  );
  process.exit(1);
}

const outDir = resolve(args["out-dir"] || "./.design-rip-cache");
const shotsDir = join(outDir, "shots");
const componentsDir = join(shotsDir, "components");
const hoverDir = join(shotsDir, "hover");
const tilesDir = join(shotsDir, "tiles");

mkdirSync(shotsDir, { recursive: true });
mkdirSync(componentsDir, { recursive: true });
mkdirSync(hoverDir, { recursive: true });
mkdirSync(tilesDir, { recursive: true });

const extraPaths = (args.pages || "")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);
const viewports = (args.viewports || "375,768,1440")
  .split(",")
  .map((s) => Number.parseInt(s.trim(), 10))
  .filter(Number.isFinite);
const waitExtra = Number.parseInt(args["wait-extra"] || "0", 10);
const deviceScale = Number.parseInt(args.scale || "2", 10);
const darkMode = args.dark === true || args.dark === "true";
const outFile = args.out ? resolve(args.out) : null;

const base = new URL(url);
const urls = [url, ...extraPaths.map((p) => new URL(p, base).toString())];

console.log(`[design-rip] capturing ${urls.length} page(s) at ${viewports.length} viewport(s) [scale:${deviceScale}x${darkMode ? " dark" : ""}]`);

const browser = await chromium.launch();
const meta = {
  source: url,
  crawled: [],
  framework: [],
  fonts: new Set(),
  themeColor: null,
  capturedAt: new Date().toISOString(),
  darkSections: [],
  components: [],
  hoverStates: [],
  tiles: [],
};
const allStyles = [];
const allVars = {};

for (const pageUrl of urls) {
  for (const width of viewports) {
    const context = await browser.newContext({
      viewport: { width, height: 900 },
      deviceScaleFactor: deviceScale,
      colorScheme: darkMode ? "dark" : "light",
      userAgent:
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
    });
    const page = await context.newPage();

    try {
      await page.goto(pageUrl, { waitUntil: "networkidle", timeout: 45000 });
    } catch (e) {
      console.warn(`[design-rip] navigation slow for ${pageUrl} @ ${width} - continuing (${e.message})`);
    }

    if (waitExtra) await page.waitForTimeout(waitExtra);
    await dismissCookieBanners(page);
    await hydrateLazyContent(page);

    const slug = `${slugify(pageUrl)}-w${width}`;
    const shotPath = join(shotsDir, `${slug}.png`);
    const pageSize = await getPageSize(page);

    try {
      await page.screenshot({ path: shotPath, fullPage: true, animations: "disabled", timeout: 30000 });
      console.log(`  shot: ${shotPath}`);
    } catch (e) {
      console.warn(`  screenshot failed for ${pageUrl} @ ${width}: ${e.message}`);
    }

    const tiles = await captureTiles(page, { slug, width, pageSize, tilesDir });
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(120);
    const components = await captureComponentCrops(page, { slug, componentsDir, pageSize });
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(120);
    const hoverStates = await captureHoverStates(page, { slug, hoverDir });
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(120);

    const extracted = await page.evaluate(extractInPage);
    allStyles.push({ url: pageUrl, viewport: width, ...extracted.styles });
    Object.assign(allVars, extracted.vars);
    extracted.fonts.forEach((f) => meta.fonts.add(f));
    if (extracted.themeColor && !meta.themeColor) meta.themeColor = extracted.themeColor;
    extracted.framework.forEach((f) => {
      if (!meta.framework.includes(f)) meta.framework.push(f);
    });

    const darkSections = extracted.darkSections.map((section) => ({
      ...section,
      url: pageUrl,
      viewport: width,
    }));

    meta.darkSections.push(...darkSections);
    meta.components.push(...components);
    meta.hoverStates.push(...hoverStates);
    meta.tiles.push(...tiles);
    meta.crawled.push({
      url: pageUrl,
      viewport: width,
      shot: shotPath,
      components,
      hoverStates,
      tiles,
      darkSections,
    });

    await context.close();
  }
}

await browser.close();

meta.fonts = Array.from(meta.fonts);

const tokens = buildTokenDraft(allStyles);

writeFileSync(join(outDir, "styles.json"), JSON.stringify(allStyles, null, 2));
writeFileSync(join(outDir, "vars.json"), JSON.stringify(allVars, null, 2));
writeFileSync(join(outDir, "meta.json"), JSON.stringify(meta, null, 2));
writeFileSync(join(outDir, "tokens.draft.json"), JSON.stringify(tokens, null, 2));

if (outFile) {
  writeFileSync(outFile, buildDesignDraft({ url, urls, meta, tokens, allStyles }));
}

console.log(`[design-rip] done. artifacts in ${outDir}`);
console.log(`  - shots/                 (${meta.crawled.length} full-page files)`);
console.log(`  - shots/components/      (${meta.components.length} files)`);
console.log(`  - shots/hover/           (${meta.hoverStates.length} files)`);
console.log(`  - shots/tiles/           (${meta.tiles.length} files)`);
console.log("  - styles.json");
console.log("  - vars.json");
console.log("  - meta.json");
console.log("  - tokens.draft.json");
if (outFile) console.log(`  - ${outFile}`);

// ---------- helpers ----------

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (!next || next.startsWith("--")) out[key] = true;
      else {
        out[key] = next;
        i++;
      }
    }
  }
  return out;
}

function slugify(s) {
  return s
    .replace(/^https?:\/\//, "")
    .replace(/[^a-z0-9]+/gi, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 80);
}

function fileSlug(s) {
  return slugify(String(s || "item")).toLowerCase() || "item";
}

async function dismissCookieBanners(page) {
  const selectors = [
    'button:has-text("Accept")',
    'button:has-text("Accept all")',
    'button:has-text("Agree")',
    'button:has-text("I agree")',
    'button:has-text("Got it")',
    'button:has-text("OK")',
    '[id*="cookie"] button',
    '[class*="cookie"] button',
  ];
  for (const sel of selectors) {
    try {
      const el = page.locator(sel).first();
      if (await el.isVisible({ timeout: 200 })) {
        await el.click({ timeout: 500 });
        await page.waitForTimeout(200);
        break;
      }
    } catch {}
  }
}

async function hydrateLazyContent(page) {
  const size = await getPageSize(page);
  const step = Math.max(500, Math.floor(size.viewportHeight * 0.85));
  const maxScrolls = 30;
  let scrolls = 0;

  for (let y = 0; y < size.height && scrolls < maxScrolls; y += step) {
    await page.evaluate((scrollY) => window.scrollTo(0, scrollY), y);
    await page.waitForTimeout(90);
    scrolls++;
  }

  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(220);
}

async function getPageSize(page) {
  return page.evaluate(() => ({
    width: Math.max(document.documentElement.scrollWidth, document.body?.scrollWidth || 0, window.innerWidth),
    height: Math.max(document.documentElement.scrollHeight, document.body?.scrollHeight || 0, window.innerHeight),
    viewportWidth: window.innerWidth,
    viewportHeight: window.innerHeight,
  }));
}

async function captureTiles(page, { slug, width, pageSize, tilesDir }) {
  if (pageSize.height <= 3000) return [];

  const tileHeight = 1200;
  const overlap = 200;
  const tileWidth = Math.min(1600, width, pageSize.width);
  const tiles = [];
  let index = 0;

  await page.setViewportSize({ width, height: tileHeight });

  for (let y = 0; y < pageSize.height; y += tileHeight - overlap) {
    const height = Math.min(tileHeight, pageSize.height - y);
    if (height < 240) break;

    const path = join(tilesDir, `${slug}-page-tile-${index}.png`);
    try {
      await page.evaluate((scrollY) => window.scrollTo(0, scrollY), y);
      await page.waitForTimeout(80);
      await page.screenshot({
        path,
        clip: { x: 0, y: 0, width: tileWidth, height },
        animations: "disabled",
        timeout: 15000,
      });
      tiles.push({ path, x: 0, y, width: tileWidth, height });
    } catch (e) {
      console.warn(`  tile failed for ${slug} #${index}: ${e.message}`);
    }
    index++;
  }

  return tiles;
}

async function captureComponentCrops(page, { slug, componentsDir, pageSize }) {
  const components = await page.evaluate(findComponentsInPage);
  const out = [];

  for (const component of components) {
    const path = join(componentsDir, `${slug}-${component.type}.png`);
    const clip = clampDocumentClip(component.rect, pageSize, { maxWidth: 1600, maxHeight: 1400, padding: 8 });
    if (!clip) continue;

    try {
      const viewportClip = await scrollToDocumentClip(page, clip);
      await page.screenshot({ path, clip: viewportClip, animations: "disabled", timeout: 10000 });
      out.push({ ...component, path, clip, viewportClip });
    } catch (e) {
      console.warn(`  component crop failed for ${component.type}: ${e.message}`);
    }
  }

  return out;
}

async function captureHoverStates(page, { slug, hoverDir }) {
  const locator = page.locator('button, a[href], a[role="button"], [role="button"], input[type="button"], input[type="submit"]');
  const count = Math.min(await locator.count(), 48);
  const out = [];

  for (let i = 0; i < count; i++) {
    const item = locator.nth(i);
    try {
      if (!(await item.isVisible({ timeout: 250 }))) continue;
      const box = await item.boundingBox({ timeout: 500 });
      if (!box || box.width < 18 || box.height < 14) continue;

      const info = await item.evaluate((el, index) => {
        const tag = el.tagName.toLowerCase();
        const text = (el.textContent || el.getAttribute("aria-label") || el.getAttribute("title") || "")
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, 48);
        const id = el.id ? `#${el.id}` : "";
        const cls = typeof el.className === "string" ? el.className.split(/\s+/).filter(Boolean).slice(0, 2).join(".") : "";
        const selector = id || (cls ? `${tag}.${cls}` : `${tag}:nth-interactive(${index + 1})`);
        return { tag, text, selector };
      }, i);

      await item.scrollIntoViewIfNeeded({ timeout: 1000 });
      await item.hover({ timeout: 1500 });
      await page.waitForTimeout(160);

      const path = join(hoverDir, `${slug}-${String(i + 1).padStart(2, "0")}-${fileSlug(info.selector || info.text)}.png`);
      await item.screenshot({ path, animations: "disabled", timeout: 5000 });
      out.push({ ...info, index: i, path });

      await page.mouse.move(1, 1);
    } catch {}
  }

  return out;
}

function clampDocumentClip(rect, pageSize, opts = {}) {
  const padding = opts.padding ?? 0;
  const maxWidth = opts.maxWidth ?? 1600;
  const maxHeight = opts.maxHeight ?? 1600;
  const x = Math.max(0, Math.floor(rect.x - padding));
  const y = Math.max(0, Math.floor(rect.y - padding));
  const width = Math.min(maxWidth, pageSize.width - x, Math.ceil(rect.width + padding * 2));
  const height = Math.min(maxHeight, pageSize.height - y, Math.ceil(rect.height + padding * 2));

  if (width < 8 || height < 8) return null;
  return { x, y, width, height };
}

async function scrollToDocumentClip(page, clip) {
  const desiredHeight = Math.min(clip.height, 1400);
  const viewport = page.viewportSize() || { width: 1440, height: 900 };
  if (viewport.height < desiredHeight + 16) {
    await page.setViewportSize({ width: viewport.width, height: Math.ceil(desiredHeight + 16) });
  }

  await page.evaluate((scrollY) => window.scrollTo(0, scrollY), clip.y);
  await page.waitForTimeout(80);

  const viewportState = await page.evaluate(() => ({
    scrollX: window.scrollX,
    scrollY: window.scrollY,
    innerWidth: window.innerWidth,
    innerHeight: window.innerHeight,
  }));

  const x = Math.max(0, Math.floor(clip.x - viewportState.scrollX));
  const y = Math.max(0, Math.floor(clip.y - viewportState.scrollY));
  const width = Math.min(Math.ceil(clip.width), viewportState.innerWidth - x);
  const height = Math.min(Math.ceil(clip.height), viewportState.innerHeight - y);

  if (width < 8 || height < 8) {
    throw new Error(`empty viewport clip after scroll: ${JSON.stringify({ x, y, width, height })}`);
  }

  return { x, y, width, height };
}

// Runs in browser context - keep self-contained, no closures.
function findComponentsInPage() {
  const seen = new Set();
  const out = [];

  const cssPath = (el) => {
    if (!el || !el.tagName) return "";
    const tag = el.tagName.toLowerCase();
    if (el.id) return `${tag}#${CSS.escape(el.id)}`;
    const testid = el.getAttribute("data-testid") || el.getAttribute("data-test");
    if (testid) return `${tag}[data-testid="${CSS.escape(testid)}"]`;
    const aria = el.getAttribute("aria-label");
    if (aria) return `${tag}[aria-label="${CSS.escape(aria.slice(0, 48))}"]`;
    const classes = typeof el.className === "string" ? el.className.split(/\s+/).filter(Boolean).slice(0, 3) : [];
    const classPart = classes.length ? `.${classes.map((c) => CSS.escape(c)).join(".")}` : "";
    let nth = 1;
    let sib = el;
    while ((sib = sib.previousElementSibling)) {
      if (sib.tagName === el.tagName) nth++;
    }
    return `${tag}${classPart}:nth-of-type(${nth})`;
  };

  const rectFor = (el) => {
    const r = el.getBoundingClientRect();
    return {
      x: r.left + window.scrollX,
      y: r.top + window.scrollY,
      width: r.width,
      height: r.height,
      top: r.top,
    };
  };

  const visible = (el) => {
    if (!(el instanceof HTMLElement)) return false;
    const cs = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    return cs.display !== "none" && cs.visibility !== "hidden" && r.width > 24 && r.height > 18;
  };

  const add = (type, el) => {
    if (!el || !visible(el)) return;
    if (seen.has(el)) return;
    seen.add(el);
    const rect = rectFor(el);
    out.push({
      type,
      selector: cssPath(el),
      text: (el.textContent || "").replace(/\s+/g, " ").trim().slice(0, 120),
      rect,
    });
  };

  add("nav", document.querySelector("nav, header, [role='navigation']"));

  const heroCandidates = Array.from(
    document.querySelectorAll("[class*='hero'], [id*='hero'], main section, main > div, section"),
  )
    .filter(visible)
    .map((el) => ({ el, rect: rectFor(el) }))
    .filter((x) => x.rect.top < 1200)
    .sort((a, b) => b.rect.width * b.rect.height - a.rect.width * a.rect.height);
  add("hero", heroCandidates[0]?.el);

  const ctas = Array.from(document.querySelectorAll("button, a[role='button'], a[href], [class*='btn'], [class*='button']"))
    .filter(visible)
    .map((el) => {
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      return { el, area: r.width * r.height, top: r.top, bg: cs.backgroundColor };
    })
    .filter((b) => b.area > 900 && b.top >= 0 && b.top < 1000 && b.bg !== "rgba(0, 0, 0, 0)")
    .sort((a, b) => b.area - a.area);
  add("first-cta", ctas[0]?.el);

  const cards = Array.from(
    document.querySelectorAll("[class*='card'], [class*='tile'], [data-card], article, li:has(a)"),
  )
    .filter(visible)
    .map((el) => ({ el, rect: rectFor(el) }))
    .filter((x) => x.rect.width > 160 && x.rect.height > 120)
    .sort((a, b) => a.rect.y - b.rect.y || b.rect.width * b.rect.height - a.rect.width * a.rect.height);
  add("first-card", cards[0]?.el);

  const pricing = Array.from(document.querySelectorAll("section, div, main > *"))
    .filter(visible)
    .find((el) => /pricing|price|plan|monthly|annual|starter|enterprise/i.test(`${el.id} ${el.className} ${el.textContent}`));
  add("pricing", pricing);

  add("footer", document.querySelector("footer, [role='contentinfo']"));

  return out;
}

// Runs in browser context - keep self-contained, no closures.
function extractInPage() {
  const styles = {
    colors: {},
    backgrounds: {},
    borderColors: {},
    gradients: {},
    fontFamilies: {},
    fontSizes: {},
    fontWeights: {},
    lineHeights: {},
    margins: {},
    paddings: {},
    gaps: {},
    borderRadii: {},
    boxShadows: {},
    transitionValues: {},
    transitions: [],
    bodyColor: null,
    bodyBackground: null,
    primaryCtaColor: null,
    primaryCtaBg: null,
  };

  const bump = (bucket, val) => {
    if (!val || val === "rgba(0, 0, 0, 0)" || val === "transparent" || val === "none" || val === "normal" || val === "0px") {
      return;
    }
    bucket[val] = (bucket[val] || 0) + 1;
  };

  const cssPath = (el) => {
    if (!el || !el.tagName) return "";
    const tag = el.tagName.toLowerCase();
    if (el.id) return `${tag}#${CSS.escape(el.id)}`;
    const testid = el.getAttribute("data-testid") || el.getAttribute("data-test");
    if (testid) return `${tag}[data-testid="${CSS.escape(testid)}"]`;
    const classes = typeof el.className === "string" ? el.className.split(/\s+/).filter(Boolean).slice(0, 3) : [];
    const classPart = classes.length ? `.${classes.map((c) => CSS.escape(c)).join(".")}` : "";
    return `${tag}${classPart}`;
  };

  const parseRgb = (color) => {
    const match = String(color).match(/rgba?\(([^)]+)\)/);
    if (!match) return null;
    const parts = match[1].split(",").map((x) => Number.parseFloat(x.trim()));
    if (parts.length < 3 || parts.some((x) => Number.isNaN(x))) return null;
    return { r: parts[0], g: parts[1], b: parts[2], a: parts[3] ?? 1 };
  };

  const luminance = (color) => {
    const rgb = parseRgb(color);
    if (!rgb || rgb.a < 0.8) return null;
    const channel = (v) => {
      const c = v / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    };
    return 0.2126 * channel(rgb.r) + 0.7152 * channel(rgb.g) + 0.0722 * channel(rgb.b);
  };

  const darkSections = [];
  const all = Array.from(document.querySelectorAll("*"));
  for (const el of all) {
    if (!(el instanceof HTMLElement)) continue;
    const cs = getComputedStyle(el);
    if (cs.display === "none" || cs.visibility === "hidden") continue;
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) continue;

    bump(styles.colors, cs.color);
    bump(styles.backgrounds, cs.backgroundColor);
    bump(styles.borderColors, cs.borderColor);
    bump(styles.fontFamilies, cs.fontFamily);
    bump(styles.fontSizes, cs.fontSize);
    bump(styles.fontWeights, cs.fontWeight);
    bump(styles.lineHeights, cs.lineHeight);
    bump(styles.borderRadii, cs.borderRadius);
    bump(styles.boxShadows, cs.boxShadow);
    bump(styles.gaps, cs.gap);
    if (cs.backgroundImage && cs.backgroundImage.includes("gradient")) bump(styles.gradients, cs.backgroundImage);
    ["marginTop", "marginRight", "marginBottom", "marginLeft"].forEach((k) => bump(styles.margins, cs[k]));
    ["paddingTop", "paddingRight", "paddingBottom", "paddingLeft"].forEach((k) => bump(styles.paddings, cs[k]));
  }

  const interactive = Array.from(
    document.querySelectorAll("button, a[href], a[role='button'], [role='button'], input, select, textarea"),
  ).filter((el) => el instanceof HTMLElement);
  for (const el of interactive) {
    const cs = getComputedStyle(el);
    const transition = [cs.transitionProperty, cs.transitionDuration, cs.transitionTimingFunction, cs.transitionDelay]
      .filter(Boolean)
      .join(" ");
    const animation = [cs.animationName, cs.animationDuration, cs.animationTimingFunction, cs.animationDelay]
      .filter(Boolean)
      .join(" ");
    bump(styles.transitionValues, transition);
    bump(styles.transitionValues, animation);
    if (transition !== "all 0s ease 0s" || animation !== "none 0s ease 0s") {
      styles.transitions.push({
        selector: cssPath(el),
        text: (el.textContent || el.getAttribute("aria-label") || "").replace(/\s+/g, " ").trim().slice(0, 80),
        transition,
        animation,
      });
    }
  }

  const sectionCandidates = Array.from(document.querySelectorAll("section, div, main, header, footer"));
  for (const el of sectionCandidates) {
    if (!(el instanceof HTMLElement)) continue;
    const cs = getComputedStyle(el);
    const rect = el.getBoundingClientRect();
    const text = (el.textContent || "").replace(/\s+/g, " ").trim();
    const overlayLike = /modal|lightbox|backdrop|overlay/i.test(`${el.id} ${el.className}`);
    if (Number.parseFloat(cs.opacity || "1") === 0) continue;
    if (overlayLike && text.length === 0) continue;
    if (rect.width < window.innerWidth * 0.5 || rect.height < 80) continue;
    const lum = luminance(cs.backgroundColor);
    if (lum !== null && lum < 0.2) {
      darkSections.push({
        selector: cssPath(el),
        bg: cs.backgroundColor,
        luminance: Number(lum.toFixed(4)),
        text: text.slice(0, 120),
        rect: {
          x: rect.left + window.scrollX,
          y: rect.top + window.scrollY,
          width: rect.width,
          height: rect.height,
        },
      });
    }
  }

  if (document.body) {
    const bcs = getComputedStyle(document.body);
    styles.bodyColor = bcs.color;
    styles.bodyBackground = bcs.backgroundColor;
  }

  const buttons = Array.from(document.querySelectorAll("button, a[role='button'], a[class*='btn'], a[class*='button']"))
    .filter((el) => el instanceof HTMLElement)
    .map((el) => {
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      return {
        area: r.width * r.height,
        top: r.top,
        color: cs.color,
        bg: cs.backgroundColor,
        text: el.innerText?.trim().slice(0, 40),
      };
    })
    .filter((b) => b.area > 1000 && b.top >= 0 && b.top < 900 && b.bg && b.bg !== "rgba(0, 0, 0, 0)")
    .sort((a, b) => b.area - a.area);
  if (buttons[0]) {
    styles.primaryCtaBg = buttons[0].bg;
    styles.primaryCtaColor = buttons[0].color;
    styles.primaryCtaText = buttons[0].text;
  }

  const vars = {};
  const collectVars = (selector) => {
    const el = document.querySelector(selector);
    if (!el) return;
    const cs = getComputedStyle(el);
    for (let i = 0; i < cs.length; i++) {
      const prop = cs[i];
      if (prop.startsWith("--")) vars[`${selector} ${prop}`] = cs.getPropertyValue(prop).trim();
    }
  };
  collectVars(":root");
  collectVars('[data-theme="dark"]');
  collectVars('[data-theme="light"]');
  collectVars("html.dark");

  const fonts = new Set();
  for (const f of Object.keys(styles.fontFamilies)) fonts.add(f);

  const tc = document.querySelector('meta[name="theme-color"]')?.getAttribute("content") || null;

  const framework = [];
  if (document.querySelector('[class*="tw-"], [class*=" hover:"], [class^="hover:"]') || /[a-z]+-\d+\s/.test(document.body.className)) {
    framework.push("tailwind-likely");
  }
  if (document.querySelector("[data-radix-collection-item], [data-radix-popper-content-wrapper]")) framework.push("radix");
  if (window.__NEXT_DATA__) framework.push("nextjs");
  if (document.querySelector("[data-sveltekit-preload-data]")) framework.push("sveltekit");
  if (document.querySelector('script[src*="cdn.shopify.com"]')) framework.push("shopify");

  return { styles, vars, fonts: Array.from(fonts), themeColor: tc, framework, darkSections };
}

function buildTokenDraft(allStyles) {
  const merge = (key) => {
    const out = {};
    for (const s of allStyles) {
      const bucket = s[key] || {};
      for (const [v, c] of Object.entries(bucket)) out[v] = (out[v] || 0) + c;
    }
    return Object.entries(out)
      .sort((a, b) => b[1] - a[1])
      .map(([value, count]) => ({ value, count }));
  };

  return {
    bodyColor: mostCommon(allStyles.map((s) => s.bodyColor)),
    bodyBackground: mostCommon(allStyles.map((s) => s.bodyBackground)),
    primaryCtaBg: mostCommon(allStyles.map((s) => s.primaryCtaBg)),
    primaryCtaColor: mostCommon(allStyles.map((s) => s.primaryCtaColor)),
    colorsByFrequency: merge("colors").slice(0, 20),
    backgroundsByFrequency: merge("backgrounds").slice(0, 20),
    borderColorsByFrequency: merge("borderColors").slice(0, 12),
    gradientsByFrequency: merge("gradients").slice(0, 12),
    fontFamiliesByFrequency: merge("fontFamilies").slice(0, 10),
    fontSizesByFrequency: merge("fontSizes").slice(0, 20),
    fontWeightsByFrequency: merge("fontWeights").slice(0, 10),
    lineHeightsByFrequency: merge("lineHeights").slice(0, 10),
    paddingsByFrequency: merge("paddings").slice(0, 20),
    marginsByFrequency: merge("margins").slice(0, 20),
    gapsByFrequency: merge("gaps").slice(0, 10),
    borderRadiiByFrequency: merge("borderRadii").slice(0, 10),
    boxShadowsByFrequency: merge("boxShadows").slice(0, 10),
    transitionValuesByFrequency: merge("transitionValues").slice(0, 16),
  };
}

function mostCommon(arr) {
  const counts = {};
  for (const v of arr) {
    if (!v) continue;
    counts[v] = (counts[v] || 0) + 1;
  }
  const sorted = Object.entries(counts).sort((a, b) => b[1] - a[1]);
  return sorted[0]?.[0] || null;
}

function buildDesignDraft({ url, urls, meta, tokens }) {
  const siteName = new URL(url).hostname.replace(/^www\./, "");
  const lines = [];
  lines.push(`# Design System: ${siteName}`);
  lines.push("");
  lines.push(`Source: ${url}`);
  lines.push(`Extracted: ${meta.capturedAt}`);
  lines.push(`Pages crawled: ${urls.join(", ")}`);
  lines.push("");
  lines.push("## Capture Summary");
  lines.push("");
  lines.push(`- Full-page screenshots: ${meta.crawled.length}`);
  lines.push(`- Component crops: ${meta.components.length}`);
  lines.push(`- Hover-state crops: ${meta.hoverStates.length}`);
  lines.push(`- Long-page tiles: ${meta.tiles.length}`);
  lines.push(`- Dark sections detected: ${meta.darkSections.length}`);
  lines.push(`- Framework signals: ${meta.framework.join(", ") || "none detected"}`);
  lines.push("");
  lines.push("## Token Draft");
  lines.push("");
  lines.push(`- Body color: ${tokens.bodyColor || "unknown"}`);
  lines.push(`- Body background: ${tokens.bodyBackground || "unknown"}`);
  lines.push(`- Primary CTA background: ${tokens.primaryCtaBg || "unknown"}`);
  lines.push(`- Primary CTA text: ${tokens.primaryCtaColor || "unknown"}`);
  lines.push("");
  lines.push("### Top Colors");
  for (const item of tokens.colorsByFrequency.slice(0, 10)) lines.push(`- ${item.value} (${item.count})`);
  lines.push("");
  lines.push("### Top Backgrounds");
  for (const item of tokens.backgroundsByFrequency.slice(0, 10)) lines.push(`- ${item.value} (${item.count})`);
  lines.push("");
  lines.push("### Gradients");
  for (const item of tokens.gradientsByFrequency.slice(0, 8)) lines.push(`- ${item.value} (${item.count})`);
  lines.push("");
  lines.push("### Typography");
  for (const item of tokens.fontFamiliesByFrequency.slice(0, 5)) lines.push(`- ${item.value} (${item.count})`);
  lines.push("");
  lines.push("## Artifacts");
  lines.push("");
  lines.push("- Raw styles: `styles.json`");
  lines.push("- CSS variables: `vars.json`");
  lines.push("- Metadata: `meta.json`");
  lines.push("- Token draft: `tokens.draft.json`");
  lines.push("- Screenshots: `shots/`");
  lines.push("");
  lines.push("## Claude Synthesis Notes");
  lines.push("");
  lines.push("Use the screenshots plus JSON artifacts to turn this draft into a polished design.md.");
  lines.push("Prefer semantic tokens over raw frequency counts, and use component crops for precise UI details.");
  lines.push("");
  return `${lines.join("\n")}\n`;
}
