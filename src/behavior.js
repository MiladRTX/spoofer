// Human-like interaction helpers — anti "robot" heuristic layer.
// Uber telemetry (silk-screen, setRobotEventsV1, web/publish) watches
// pointer movement, typing cadence and click timing.

import { hashSeed, mulberry32 } from './rng.js';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Per-process RNG for input timing. Defaults to Math.random so existing calls
// keep working; call seedBehavior(seedStr) once after launching a profile to
// make a given identity's cadence deterministic (same identity moves the same
// way across runs, different identities differ).
let _next = Math.random;
export function seedBehavior(seedStr) {
  _next = mulberry32(hashSeed(String(seedStr)) >>> 0);
}

export function rand(min, max) {
  return min + _next() * (max - min);
}

// quadratic bezier mouse move
export async function moveMouse(page, x0, y0, x1, y1, steps = 0) {
  steps = steps || Math.floor(rand(18, 42));
  const cx = x0 + (x1 - x0) * rand(0.3, 0.7) + rand(-90, 90);
  const cy = y0 + (y1 - y0) * rand(0.3, 0.7) + rand(-90, 90);
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const mt = 1 - t;
    const x = mt * mt * x0 + 2 * mt * t * cx + t * t * x1;
    const y = mt * mt * y0 + 2 * mt * t * cy + t * t * y1;
    await page.mouse.move(x, y);
    await sleep(rand(4, 18));
  }
}

export async function humanClick(page, selector) {
  const loc = page.locator(selector).first();
  const box = await loc.boundingBox();
  if (!box) throw new Error(`no box for ${selector}`);
  const tx = box.x + box.width * rand(0.3, 0.7);
  const ty = box.y + box.height * rand(0.3, 0.7);
  const cur = page.__mousePos || { x: rand(50, 300), y: rand(50, 300) };
  await moveMouse(page, cur.x, cur.y, tx, ty);
  await sleep(rand(60, 220));
  await page.mouse.click(tx, ty);
  page.__mousePos = { x: tx, y: ty };
}

export async function typeHuman(page, text, { delayMin = 45, delayMax = 160 } = {}) {
  for (const ch of text) {
    await page.keyboard.type(ch);
    await sleep(rand(delayMin, delayMax));
    if (Math.random() < 0.04) await sleep(rand(200, 600)); // micro pause
  }
}

export async function humanFill(page, selector, value) {
  await humanClick(page, selector);
  await sleep(rand(120, 380));
  await page.locator(selector).first().press('Control+A').catch(() => {});
  await typeHuman(page, value);
}

export async function scrollSome(page) {
  const n = Math.floor(rand(2, 6));
  for (let i = 0; i < n; i++) {
    await page.mouse.wheel(0, Math.floor(rand(120, 520)));
    await sleep(rand(250, 900));
  }
}

export async function idleJitter(page, ms) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    await page.mouse.move(rand(200, 900), rand(200, 700));
    await sleep(rand(500, 1600));
  }
}
