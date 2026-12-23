// Deterministic fingerprint generator.
// Seed string -> one immutable, internally consistent identity.
//
// FingerprintJS raises suspect_score on mismatched / unusual machines, so we
// don't roll hardware randomly. Each profile picks one of a small set of
// curated, verified "known-good" hardware presets (loaded from presets.json,
// with provenance), and only the per-profile noise (canvas/audio/seed) differs.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { hashSeed, makeRng } from './rng.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const presets = JSON.parse(fs.readFileSync(path.join(HERE, 'presets.json'), 'utf8'));
const PREC_OK = presets.precisionPresets;
const PRESETS = presets.hardwarePresets;

// Windows 11 taskbar is 48 physical px at 100% scaling. In CSS pixels it scales
// by 1/dpr, so availHeight = screen.h - round(48 / dpr). Returning a dpr-aware
// value keeps the screen.availHeight / screen.height ratio coherent with the
// reported deviceScaleFactor (FingerprintJS weighs this).
function taskbarCssPx(dpr) {
  return Math.round(48 / (dpr || 1));
}

// Headful Chrome window chrome (title bar + tab strip + bookmarks/omnibox) is
// roughly 1.25 * (title + tabs + toolbar). ~85 CSS px above the taskbar is a
// realistic outerHeight for a maximized window; exact value is not fingerprinted
// but returning full screen height (old behaviour) is a tell.
function windowChromeCssPx() {
  return 85;
}

export function buildFingerprint(seedStr) {
  const seedInt = hashSeed(seedStr);
  const rng = makeRng(seedInt);
  const p = rng.pick(PRESETS);
  const vtx = rng.pick(PREC_OK);
  const frag = rng.pick(PREC_OK);
  const dpr = p.screen.dpr;

  const availHeight = Math.max(0, p.screen.h - taskbarCssPx(dpr));
  const outerHeight = Math.max(0, p.screen.h - taskbarCssPx(dpr) - windowChromeCssPx());

  return {
    seedStr,
    seedInt,
    preset: p.name,
    screen: { ...p.screen },
    // explicit, coherent screen metrics so stealth.js doesn't guess
    availWidth: p.screen.w,
    availHeight,
    outerWidth: p.screen.w,
    outerHeight,
    viewport: {
      w: p.screen.w,
      h: Math.max(1, outerHeight - (rng.chance(0.5) ? 0 : 1)),
    },
    hardwareConcurrency: p.hardwareConcurrency,
    deviceMemory: p.deviceMemory,
    webgl: {
      unmaskedVendor: p.vendor,
      unmaskedRenderer: p.renderer,
      precisionVertex: vtx,
      precisionFragment: frag,
    },
    languages: ['da-DK', 'da', 'en-US', 'en'],
    locale: 'da-DK',
    timezone: 'Europe/Copenhagen',
    colorDepth: 24,
    audioLatency: rng.pick([0.005, 0.01, 0.01, 0.0125]),
  };
}

// CLI: node src/fingerprint.js <seed>
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const seed = process.argv[2] || 'seed-default';
  console.log(JSON.stringify(buildFingerprint(seed), null, 2));
}
