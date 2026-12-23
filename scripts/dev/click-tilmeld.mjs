import { launchProfile } from '../../src/launch.js';
import { sleep } from '../../src/behavior.js';

const name = process.argv[2] || 'p1';
const { context, page } = await launchProfile(name, { warmup: true });
const reqs = [];
page.on('request', (r) => {
  const u = r.url();
  if (/auth\.uber\.com|fpfcpn2u|ak0|arkose|_metadata\?v=fjs/.test(u)) reqs.push(r.method() + ' ' + u.slice(0, 120));
});
context.on('page', (p) => console.log('NEW PAGE:', p.url().slice(0, 160)));

await page.goto('https://www.ubereats.com/dk/', { waitUntil: 'domcontentloaded', timeout: 60000 }).catch((e) => console.log('goto err', e.message));
await sleep(7000);
console.log('home:', await page.title());

const info = await page.evaluate(() => {
  const els = [...document.querySelectorAll('a,button,[role="button"]')].filter((e) => (e.innerText || '').trim() === 'Tilmeld dig');
  return els.map((e) => {
    const r = e.getBoundingClientRect();
    const cx = r.x + r.width / 2, cy = r.y + r.height / 2;
    const top = document.elementFromPoint(cx, cy);
    return {
      tag: e.tagName,
      href: e.getAttribute('href'),
      target: e.getAttribute('target'),
      rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) },
      visible: !!(e.offsetWidth || e.offsetHeight),
      topIsSelf: top === e || e.contains(top),
      topTag: top ? top.tagName + '.' + String(top.className || '').slice(0, 60) : null,
    };
  });
});
console.log('matches:', JSON.stringify(info, null, 1));

// real header button only: on-screen, topmost at its center, not the
// off-screen mobile-menu duplicate (which sits at negative x)
const pick = info.find((e) => e.visible && e.topIsSelf && e.rect.x > 0 && e.rect.y < 200);
if (pick) {
  const x = pick.rect.x + pick.rect.w / 2;
  const y = pick.rect.y + pick.rect.h / 2;
  await page.mouse.move(x - 60, y - 10);
  await sleep(120);
  await page.mouse.move(x, y);
  await sleep(80);
  await page.mouse.click(x, y);
  console.log('mouse clicked at', Math.round(x), Math.round(y), 'href:', pick.href);
} else {
  console.log('no visible Tilmeld dig found');
}
await sleep(7000);
for (const p of context.pages()) {
  console.log('page:', p.url().slice(0, 180), '|', (await p.title().catch(() => '')).slice(0, 60));
}
console.log('reqs:', [...new Set(reqs)].join('\n  '));
await page.screenshot({ path: `profiles/${name}/after-tilmeld.png` }).catch(() => {});
const keep = setInterval(() => {}, 60000);
await new Promise((res) => { context.on('close', res); process.on('SIGINT', res); });
clearInterval(keep);
