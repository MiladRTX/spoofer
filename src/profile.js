// Profile store: one folder per identity.
//   profiles/<name>/profile.json   immutable fingerprint + proxy + identity
//   profiles/<name>/userdata/      Chromium persistent user data (cookies, dId, storage)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';
import { buildFingerprint } from './fingerprint.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const PROFILES_DIR = path.join(ROOT, 'profiles');

export function profileDir(name) {
  if (!/^[a-zA-Z0-9._-]+$/.test(name)) throw new Error('bad profile name');
  return path.join(PROFILES_DIR, name);
}

export function createProfile(name, { proxy = null, identity = null, seed = null } = {}) {
  const dir = profileDir(name);
  const file = path.join(dir, 'profile.json');
  if (fs.existsSync(file)) return loadProfile(name);
  fs.mkdirSync(dir, { recursive: true });
  const seedStr = seed || `ue-dk:${name}:${crypto.randomBytes(8).toString('hex')}`;
  const fp = buildFingerprint(seedStr);
  const profile = {
    name,
    seed: seedStr,
    createdAt: new Date().toISOString(),
    fingerprint: fp,
    proxy, // { server: "http://host:port", username, password } | null
    identity, // { email, phone, firstName, lastName, address } | null
  };
  fs.writeFileSync(file, JSON.stringify(profile, null, 2));
  return profile;
}

export function loadProfile(name) {
  const file = path.join(profileDir(name), 'profile.json');
  if (!fs.existsSync(file)) throw new Error(`profile not found: ${name}`);
  const profile = JSON.parse(fs.readFileSync(file, 'utf8'));
  // Migrate fingerprints written before the coherent screen-metrics fields
  // existed. The seed is immutable and buildFingerprint is deterministic, so
  // rebuilding from the stored seed keeps screen/gpu/hw IDENTICAL (same visitor
  // id) and only fills in the new availWidth/Height/outerWidth/Height fields.
  const fp = profile.fingerprint;
  if (fp && fp.seedStr && fp.availHeight == null) {
    const rebuilt = buildFingerprint(fp.seedStr);
    // sanity: core identity must not drift, or we don't touch it
    if (rebuilt.preset === fp.preset && rebuilt.seedInt === fp.seedInt) {
      profile.fingerprint = { ...fp, ...rebuilt };
      try { fs.writeFileSync(file, JSON.stringify(profile, null, 2)); } catch (e) {}
    }
  }
  return profile;
}

export function saveProfile(profile) {
  const file = path.join(profileDir(profile.name), 'profile.json');
  fs.writeFileSync(file, JSON.stringify(profile, null, 2));
  return profile;
}

export function listProfiles() {
  if (!fs.existsSync(PROFILES_DIR)) return [];
  return fs
    .readdirSync(PROFILES_DIR, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .filter((n) => fs.existsSync(path.join(PROFILES_DIR, n, 'profile.json')));
}

export function userDataDir(name) {
  return path.join(profileDir(name), 'userdata');
}

export function findChromium() {
  // Prefer the real installed Chrome — Playwright's bundled Chromium build
  // trips Cloudflare more often.
  const candidates = [
    process.env.CHROME_PATH,
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
    process.env.LOCALAPPDATA && `${process.env.LOCALAPPDATA}/Google/Chrome/Application/chrome.exe`,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/usr/bin/google-chrome',
  ].filter(Boolean);
  for (const p of candidates) if (fs.existsSync(p)) return p;
  const base =
    process.env.LOCALAPPDATA
      ? path.join(process.env.LOCALAPPDATA, 'ms-playwright')
      : path.join(process.env.HOME || '', '.cache', 'ms-playwright');
  if (!fs.existsSync(base)) return null;
  const dirs = fs
    .readdirSync(base)
    .filter((d) => /^chromium-\d+$/.test(d))
    .sort()
    .reverse();
  for (const d of dirs) {
    for (const rel of ['chrome-win64/chrome.exe', 'chrome-win/chrome.exe', 'chrome-linux/chrome']) {
      const p = path.join(base, d, rel);
      if (fs.existsSync(p)) return p;
    }
  }
  return null;
}
