#!/usr/bin/env node

import { spawn, spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
import { chromium } from "playwright";

const require = createRequire(import.meta.url);
const root = dirname(dirname(fileURLToPath(import.meta.url)));
const capturePath = join(root, "capture.mjs");

const argv = process.argv.slice(2);

if (argv.includes("--help") || argv.includes("-h") || argv.length === 0) {
  console.log(`design-rip

Usage:
  npx design-rip <url> [options]
  npx design-rip --url <url> [options]

Options:
  --out <file>           Write design.md draft (default: none)
  --out-dir <dir>        Artifact directory (default: ./.design-rip-cache)
  --pages <paths>        Extra paths, e.g. /pricing,/docs
  --viewports <widths>   Comma-separated widths (default: 375,768,1440)
  --scale <n>            Device pixel ratio for retina screenshots (default: 2)
  --dark                 Force dark color scheme (prefers-color-scheme: dark)
  --wait-extra <ms>      Extra settle time for heavy SPAs (default: 0)

Examples:
  npx design-rip https://loman.ai --out design.md
  npx design-rip https://linear.app --pages /pricing --viewports 375,1440
  npx design-rip https://vercel.com --scale 2 --dark --out design-dark.md
`);
  process.exit(0);
}

const normalized = normalizeArgs(argv);
await ensureChromium();

const child = spawn(process.execPath, [capturePath, ...normalized], {
  stdio: "inherit",
  env: process.env,
});

child.on("exit", (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }
  process.exit(code ?? 1);
});

function normalizeArgs(args) {
  const out = [...args];
  const hasUrlFlag = out.includes("--url");
  const firstPositional = out.find((arg) => !arg.startsWith("-"));
  if (!hasUrlFlag && firstPositional) {
    const index = out.indexOf(firstPositional);
    out.splice(index, 1);
    out.unshift("--url", firstPositional);
  }
  return out;
}

async function ensureChromium() {
  try {
    const browser = await chromium.launch({ headless: true });
    await browser.close();
  } catch (error) {
    const message = String(error?.message || error);
    if (!message.includes("Executable doesn't exist") && !message.includes("browserType.launch")) {
      throw error;
    }

    console.log("[design-rip] Chromium is missing. Installing Playwright Chromium...");
    const cli = require.resolve("playwright/cli");
    const result = spawnSync(process.execPath, [cli, "install", "chromium"], {
      stdio: "inherit",
      env: process.env,
    });
    if (result.status !== 0) {
      process.exit(result.status || 1);
    }
  }
}
