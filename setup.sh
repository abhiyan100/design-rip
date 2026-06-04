#!/usr/bin/env bash
# One-time setup for design-rip skill.
# Installs Playwright + Chromium in the skill directory so it works offline.
set -e

SKILL_DIR="$(cd "$(dirname "$0")" && pwd)"
cd "$SKILL_DIR"

if ! command -v node >/dev/null 2>&1; then
  echo "ERROR: node not found. Install Node 18+ first." >&2
  exit 1
fi

if [ ! -f package.json ]; then
  cat > package.json <<'JSON'
{
  "name": "design-rip",
  "private": true,
  "type": "module",
  "dependencies": {
    "playwright": "^1.48.0"
  }
}
JSON
fi

echo "[design-rip] installing playwright..."
npm install --no-audit --no-fund

echo "[design-rip] downloading chromium..."
npx playwright install chromium

echo "[design-rip] setup complete. Try:"
echo "  node $SKILL_DIR/capture.mjs --url https://linear.app"
