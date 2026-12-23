// Validates one profile against live ubereats.com/dk:
//  - FingerprintJS Pro visitor_id + suspect_score (captured from /_metadata?v=fjs)
//  - dId cookie + x-uber-device-id header stability across loads
//  - local fingerprint probe (canvas, webgl, audio, screen, timezone)
//
// usage: node src/validate.js <profile> [--headless]
import fs from 'node:fs';
import path from 'node:path';
import { launchProfile } from './launch.js';
import { profileDir, createProfile } from './profile.js';

const args = process.argv.slice(2);
const name = args[0] || 'p1';
const headless = args.includes('--headless');
createProfile(name); // idempotent — returns existing profile if present

const probeScript = `(() => {
  const out = {};
  out.ua = navigator.userAgent;
  out.platform = navigator.platform;
  out.hardwareConcurrency = navigator.hardwareConcurrency;
  out.deviceMemory = navigator.deviceMemory;
  out.languages = navigator.languages;
  out.language = navigator.language;
  out.webdriver = navigator.webdriver;
  out.timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  out.screen = { w: screen.width, h: screen.height, aw: screen.availWidth, ah: screen.availHeight, dpr: devicePixelRatio, cd: screen.colorDepth };
  out.window = { iw: innerWidth, ih: innerHeight, ow: outerWidth, oh: outerHeight };
  try {
    const c = document.createElement('canvas'); c.width = 200; c.height = 40;
    const x = c.getContext('2d');
    x.textBaseline = 'top'; x.font = '14px Arial'; x.fillStyle = '#f60'; x.fillRect(0, 0, 100, 30);
    x.fillStyle = '#069'; x.fillText('uber eat dk 123', 2, 15);
    const d = c.toDataURL();
    let h = 0; for (let i = 0; i < d.length; i++) h = (Math.imul(h, 31) + d.charCodeAt(i)) | 0;
    out.canvas = { len: d.length, hash: h };
  } catch (e) { out.canvasError = String(e); }
  try {
    const gl = document.createElement('canvas').getContext('webgl');
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    out.webgl = {
      vendor: gl.getParameter(ext ? ext.UNMASKED_VENDOR_WEBGL : 0x1f00),
      renderer: gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : 0x1f01),
    };
  } catch (e) { out.webglError = String(e); }
  return out;
})()`;

const readCookies = () =>
  document.cookie.split('; ').reduce((c, x) => {
    const i = x.indexOf('=');
    if (i > 0) c[x.slice(0, i)] = x.slice(i + 1);
    return c;
  }, {});

const { context, page, profile } = await launchProfile(name, { headless });
const fjs = [];
const headers = {};
page.on('request', (req) => {
  const u = req.url();
  if (u.includes('_metadata?v=fjs')) {
    try {
      const j = JSON.parse(req.postData() || '{}');
      if (j && (j.visitor_id || j.meta)) fjs.push(j.meta || j);
    } catch {}
  }
  if (u.includes('ubereats.com/') && req.resourceType() === 'document' && !headers.deviceId) {
    const h = req.headers();
    for (const k of ['user-agent', 'accept-language', 'x-uber-device-id', 'x-uber-client-session', 'x-uber-country-iso2', 'x-uber-device-language']) {
      if (h[k]) headers[k] = h[k];
    }
  }
});

const isCf = (t) => /øjeblik|moment|attention required/i.test(t || '');

async function settleChallenge() {
  for (let i = 0; i < 8; i++) {
    if (!isCf(await page.title().catch(() => ''))) return;
    if (i === 3) {
      // try clicking a Turnstile checkbox in any sub-frame
      for (const f of page.frames()) {
        try {
          const cb = f.locator('input[type="checkbox"], #challenge-stage label').first();
          if (await cb.isVisible({ timeout: 1000 })) await cb.click({ timeout: 1500 }).catch(() => {});
        } catch {}
      }
    }
    await page.waitForTimeout(2500);
  }
}

async function visit(url, waitMs) {
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {});
  await page.waitForTimeout(waitMs);
  await settleChallenge();
  const title = await page.title().catch(() => '');
  const probe = await page.evaluate(probeScript).catch(() => null);
  const cookie = await page.evaluate(readCookies).catch(() => ({}));
  return { url: page.url(), title, probe, cookie };
}

const home = await visit('https://www.ubereats.com/dk/', 7000);
const signup = await visit('https://www.ubereats.com/dk/signup', 9000);
const home2 = await visit('https://www.ubereats.com/dk/', 5000);

const firstFjs = fjs.filter((x) => x.cache_hit === false).pop() || fjs[0] || null;

const checks = {
  fjs_visitor_id: firstFjs?.visitor_id || null,
  fjs_suspect_score: firstFjs?.suspect_score ?? null,
  fjs_calls: fjs.length,
  dId: home.cookie.dId || signup.cookie.dId || null,
  dId_stable: !!(home.cookie.dId || signup.cookie.dId) && (home.cookie.dId || signup.cookie.dId) === home2.cookie.dId,
  canvas_stable: !!(home.probe && signup.probe) && home.probe.canvas?.hash === signup.probe.canvas?.hash,
  webdriver_hidden: home.probe ? home.probe.webdriver === undefined || home.probe.webdriver === false : null,
  ua_is_automation: /HeadlessChrome/.test(home.probe?.ua || '') || /HeadlessChrome/.test(headers['user-agent'] || ''),
  cf_challenge: isCf(home.title) || isCf(signup.title) || isCf(home2.title),
};

const report = {
  at: new Date().toISOString(),
  profile: name,
  profileDir: profileDir(name),
  fingerprint: {
    screen: profile.fingerprint.screen,
    hardwareConcurrency: profile.fingerprint.hardwareConcurrency,
    deviceMemory: profile.fingerprint.deviceMemory,
    webgl: profile.fingerprint.webgl,
    locale: profile.fingerprint.locale,
    timezone: profile.fingerprint.timezone,
  },
  checks,
  live: {
    headers,
    home: { title: home.title, url: home.url, cookieNames: Object.keys(home.cookie) },
    signup: { title: signup.title, url: signup.url, cookieNames: Object.keys(signup.cookie) },
    probes: { home: home.probe, home2: home2.probe },
    fjsCalls: fjs,
  },
};

const outFile = path.join(profileDir(name), 'validation.json');
fs.writeFileSync(outFile, JSON.stringify(report, null, 2));
console.log(JSON.stringify({ checks, fjs: fjs.slice(0, 3) }, null, 2));
console.log('\nreport:', outFile);
await context.close();
