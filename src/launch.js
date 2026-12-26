// Persistent-context launcher with one fingerprint profile applied.
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright-core';
import { loadProfile, userDataDir, findChromium, profileDir } from './profile.js';
import { buildInitScript } from './stealth.js';

const DEFAULT_ARGS = [
  '--test-type',
  '--disable-blink-features=AutomationControlled',
  '--no-first-run',
  '--no-default-browser-check',
  '--lang=da-DK',
  '--disable-features=Translate,OptimizationHints,MediaRouter',
];

export async function launchProfile(name, opts = {}) {
  const profile = loadProfile(name);
  const fp = profile.fingerprint;
  const exe = opts.executablePath || findChromium();
  if (!exe) throw new Error('no chromium found — set CHROME_PATH');

  const proxy = opts.proxy ?? profile.proxy ?? undefined;

  // No CDP viewport/screen/DPR emulation: it shifts hit-testing inside hosted
  // card-field iframes (clicks land a few pixels off / get swallowed). The window
  // is sized with --window-size and the screen/DPR values are spoofed in JS instead.
  const launchOpts = {
    executablePath: exe,
    headless: opts.headless === true,
    viewport: null,
    locale: fp.locale,
    timezoneId: fp.timezone,
    proxy: proxy || undefined,
    ignoreDefaultArgs: ['--enable-automation'],
    args: [
      ...DEFAULT_ARGS,
      `--window-size=${fp.screen.w},${fp.screen.h}`,
    ],
  };
  const context = await chromium.launchPersistentContext(userDataDir(name), launchOpts);

  const page = context.pages()[0] || (await context.newPage());
  page.on('dialog', (d) => d.dismiss().catch(() => {}));

  // Cloudflare challenge is far more sensitive to a tampered JS environment
  // than to a clean one. Warm the profile up on the real site BEFORE any
  // init script is registered, then arm the spoof for all later navigations.
  if (opts.warmup !== false) {
    try {
      await page.goto('https://www.ubereats.com/dk/', { waitUntil: 'domcontentloaded', timeout: 45000 });
      for (let i = 0; i < 20; i++) {
        const t = await page.title().catch(() => '');
        if (!/øjeblik|moment|attention required/i.test(t)) break;
        if (i > 0 && i % 5 === 0) await page.reload({ waitUntil: 'domcontentloaded' }).catch(() => {});
        await page.waitForTimeout(2500);
      }
      // give Cloudflare a few seconds to settle clearance cookies before
      // the spoofed environment is armed
      await page.waitForTimeout(3500);
      await page.evaluate(() => document.readyState).catch(() => {});
      // drop FingerprintJS's sessionStorage cache so the first armed page
      // computes a fresh visitor id instead of reusing the warm-up result
      await page.evaluate(() => {
        try {
          for (const k of Object.keys(sessionStorage)) if (k.startsWith('__fpsac')) sessionStorage.removeItem(k);
        } catch (e) {}
      }).catch(() => {});
    } catch (e) {
      console.error('[warmup]', e.message);
    }
  }

  if (process.env.STEALTH !== '0') {
    await context.addInitScript({ content: buildInitScript(fp) });
  }

  // Uber's own JS router hijacks the header "Tilmeld dig" anchor and sends it
  // to the dead-end /dk/signup route. Follow the anchor's real auth.uber.com
  // href instead (it carries x-uber-did / marketing_vistor_id).
  const CLICKFIX = process.env.CLICKFIX !== '0';
  if (CLICKFIX) await context.addInitScript({
    content: `(() => {
      try {
        document.addEventListener('click', (e) => {
          const t = e.target;
          const a = t && t.closest ? t.closest('a') : null;
          if (!a || !a.href) return;
          if (/^https:\\/\\/auth\\.uber\\.com\\//.test(a.href)) {
            e.preventDefault();
            e.stopImmediatePropagation();
            location.href = a.href;
          }
        }, true);
      } catch (e) {}
    })();`,
  });

  // Belt and braces: if anything still lands on the dead-end /dk/signup,
  // bounce it straight to the auth.uber.com signup screen with x-uber-did.
  if (CLICKFIX) await context.route('**/dk/signup**', async (route) => {
    try {
      const cookies = await context.cookies();
      const dId = cookies.find((c) => c.name === 'dId')?.value || '';
      const mv = cookies.find((c) => c.name === 'marketing_vistor_id')?.value || '';
      const authUrl =
        'https://auth.uber.com/v2/?next_url=' +
        encodeURIComponent('https://www.ubereats.com/dk') +
        '&localeCode=da-DK' +
        (dId ? '&x-uber-did=' + encodeURIComponent(dId) : '') +
        (mv ? '&marketing_vistor_id=' + encodeURIComponent(mv) : '');
      await route.fulfill({ status: 302, headers: { location: authUrl }, body: '' });
    } catch (e) {
      await route.continue().catch(() => {});
    }
  });

  // keep Accept-Language coherent with the profile
  const lang = `${fp.locale},da;q=0.9,en-US;q=0.8,en;q=0.7`;
  await context.setExtraHTTPHeaders({
    'accept-language': lang,
  });

  return { context, page, profile };
}

// CLI: node src/launch.js <profileName> [url]
const isMain = process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url;
if (isMain) {
  const name = process.argv[2] || 'p1';
  const url = process.argv[3] || 'https://www.ubereats.com/dk/';
  const { context, page } = await launchProfile(name);

  // Session log: every tracked request + click in this window goes to
  // profiles/<name>/session-log.jsonl so the tracking trail can be inspected.
  const fs = await import('node:fs');
  const path = await import('node:path');
  const logFile = path.join(profileDir(name), 'session-log.jsonl');
  const w = (obj) => { try { fs.appendFileSync(logFile, JSON.stringify({ t: new Date().toISOString(), ...obj }) + '\n'); } catch (e) {} };
  w({ ev: 'launch', url });
  page.on('framenavigated', (f) => { try { if (f === page.mainFrame()) w({ ev: 'nav', url: f.url() }); } catch (e) {} });
  page.on('request', (r) => {
    const u = r.url();
    if (/web\/publish|_events|_browsermetrics|_performance|setRobotEventsV1|silk-screen|_metadata\?v=fjs|_p\/api\/|auth\.uber\.com\/v2\/submit-form|payments\.ubereats\.com/.test(u)) {
      w({ ev: 'req', m: r.method(), u: u.replace('https://www.ubereats.com', '').slice(0, 220), body: (r.postData() || '').slice(0, 1800) });
    }
  });
  await context.addInitScript({
    content: `(() => {
      try {
        document.addEventListener('click', (e) => {
          try {
            const el = (e.target && e.target.closest ? e.target.closest('a,button,[role="button"],input,select,textarea,[data-testid]') : null) || e.target;
            const txt = String((el && (el.innerText || el.value || el.getAttribute && el.getAttribute('aria-label'))) || '').trim().slice(0, 100);
            const href = el && el.getAttribute ? (el.getAttribute('href') || '') : '';
            const tid = el && el.getAttribute ? (el.getAttribute('data-testid') || '') : '';
            console.log('UPCLICK ' + JSON.stringify({ tag: el && el.tagName, txt, href: href.slice(0, 140), tid, x: Math.round(e.clientX), y: Math.round(e.clientY) }));
          } catch (err) {}
        }, true);
        document.addEventListener('keydown', (e) => { try { if (e.key === 'Enter') console.log('UPKEY Enter'); } catch (err) {} }, true);
      } catch (e) {}
    })();`,
  });
  page.on('console', (m) => {
    const t = m.text();
    if (t.startsWith('UPCLICK ')) { try { w({ ev: 'click', ...JSON.parse(t.slice(8)) }); } catch (e) {} }
    else if (t === 'UPKEY Enter') w({ ev: 'key', key: 'Enter' });
  });

  // New tabs opened from the page (e.g. Wallet) get the same click/request log.
  context.on('page', (np) => {
    np.on('framenavigated', (f) => { try { if (f === np.mainFrame()) w({ ev: 'nav', url: f.url() }); } catch (e) {} });
    np.on('request', (r) => {
      const uu = r.url();
      if (/web\/publish|_events|_browsermetrics|_performance|setRobotEventsV1|silk-screen|_metadata\?v=fjs|_p\/api\/|auth\.uber\.com\/v2\/submit-form|payments\.ubereats\.com/.test(uu)) {
        w({ ev: 'req', m: r.method(), u: uu.replace('https://www.ubereats.com', '').slice(0, 220), body: (r.postData() || '').slice(0, 1800) });
      }
    });
    np.on('console', (m) => {
      const tt = m.text();
      if (tt.startsWith('UPCLICK ')) { try { w({ ev: 'click', ...JSON.parse(tt.slice(8)) }); } catch (e) {} }
    });
  });

  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60000 }).catch((e) => {
    console.error('goto:', e.message);
  });
  console.log(`[${name}] open — ${await page.title()}`);
  console.log(`[${name}] session log: ${logFile}`);
  console.log('Close the window or press Ctrl+C to end.');

  // keep the node process alive while the window is open
  const keepAlive = setInterval(() => {}, 60 * 1000);
  await new Promise((resolve) => {
    context.on('close', resolve);
    process.on('SIGINT', resolve);
    process.on('SIGTERM', resolve);
  });
  clearInterval(keepAlive);
  await context.close().catch(() => {});
}
