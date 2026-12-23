// Baseline: what does a plain incognito-style Chrome (no profile, no spoof)
// get from FingerprintJS on ubereats.com/dk?
import { chromium } from 'playwright-core';
import { findChromium } from '../../src/profile.js';

const exe = findChromium();
const runs = [];
for (let i = 0; i < 2; i++) {
  const browser = await chromium.launch({
    executablePath: exe,
    headless: false,
    ignoreDefaultArgs: ['--enable-automation'],
    args: ['--disable-blink-features=AutomationControlled', '--no-first-run', '--no-default-browser-check', '--lang=da-DK'],
  });
  const ctx = await browser.newContext({ locale: 'da-DK', timezoneId: 'Europe/Copenhagen', viewport: null });
  const page = await ctx.newPage();
  const fjs = [];
  page.on('request', (r) => {
    if (r.url().includes('_metadata?v=fjs')) {
      try {
        const j = JSON.parse(r.postData() || '{}');
        const m = j.meta || j;
        if (m.visitor_id) fjs.push({ visitor_id: m.visitor_id, suspect_score: m.suspect_score, cache_hit: m.cache_hit, event_id: m.event_id });
      } catch {}
    }
  });
  await page.goto('https://www.ubereats.com/dk/', { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {});
  await page.waitForTimeout(7000);
  for (let k = 0; k < 8; k++) {
    const t = await page.title().catch(() => '');
    if (!/øjeblik|moment|attention required/i.test(t)) break;
    await page.waitForTimeout(2500);
  }
  const title = await page.title().catch(() => '');
  const probe = await page.evaluate(() => ({
    screen: { w: screen.width, h: screen.height, dpr: devicePixelRatio },
    hw: navigator.hardwareConcurrency, mem: navigator.deviceMemory,
    ua: navigator.userAgent.slice(0, 80), webdriver: navigator.webdriver,
    tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
  })).catch(() => null);
  const cookies = await page.evaluate(() => document.cookie.split('; ').reduce((c, x) => { const k = x.indexOf('='); if (k > 0) c[x.slice(0, k)] = x.slice(k + 1).slice(0, 40); return c; }, {})).catch(() => ({}));
  runs.push({ run: i + 1, title, fjs, probe, dId: cookies.dId || null });
  await browser.close();
}
console.log(JSON.stringify(runs, null, 2));
