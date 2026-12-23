import { launchProfile } from '../../src/launch.js';

const name = process.argv[2] || 'p1';
const { context, page } = await launchProfile(name, { warmup: true });
page.on('console', (m) => console.log('[console]', m.text().slice(0, 240)));
await page.goto('https://www.ubereats.com/dk/signup', { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {});
await page.waitForTimeout(6000);
const out = await page.evaluate(() => new Promise((resolve) => {
  try {
    const code = 'postMessage({hc: navigator.hardwareConcurrency, mem: navigator.deviceMemory, lang: navigator.languages && navigator.languages[0], tz: (typeof Intl!=="undefined" ? new Intl.DateTimeFormat().resolvedOptions().timeZone : "n/a")})';
    const u = URL.createObjectURL(new Blob([code], { type: 'application/javascript' }));
    const w = new Worker(u);
    const diag = {
      ctor: typeof Worker, wkeys: Object.keys(w),
      hasPost: typeof w.postMessage, hasAdd: typeof w.addEventListener,
      onmsg: Object.getOwnPropertyDescriptor(w, 'onmessage') ? 'prop' : 'none',
    };
    const seen = [];
    const t = setTimeout(() => resolve({ timeout: true, seen, diag }), 5000);
    w.onmessage = (e) => { seen.push(e.data); if (e.data && e.data.hc) { clearTimeout(t); resolve({ msg: e.data, seen, diag }); } };
    w.onerror = (e) => { clearTimeout(t); resolve({ err: String((e && e.message) || e), seen, diag }); };
    w.addEventListener('error', (e) => { console.log('DBG addErr ' + String((e && e.message) || e)); });
    setTimeout(() => console.log('DBG waiting'), 1500);
  } catch (e) { resolve({ ex: String(e) }); }
})).catch((e) => ({ evalErr: String(e) }));
const mainVals = await page.evaluate(() => ({ hc: navigator.hardwareConcurrency, mem: navigator.deviceMemory, lang: navigator.languages && navigator.languages[0], tz: new Intl.DateTimeFormat().resolvedOptions().timeZone }));
console.log('main:', JSON.stringify(mainVals));
console.log('worker:', JSON.stringify(out));
await context.close();
