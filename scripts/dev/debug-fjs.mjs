import { launchProfile } from '../../src/launch.js';
import fs from 'node:fs';

const name = process.argv[2] || 'p7';
const { context, page } = await launchProfile(name, { warmup: true });
const posts = [];
page.on('request', (r) => {
  const u = r.url();
  if (/fpfcpn2u|api\.fpjs\.io/.test(u) && (r.method() === 'POST' || r.postData())) {
    posts.push({ url: u.slice(0, 200), method: r.method(), ct: r.headers()['content-type'] || '', body: r.postData() || '' });
  }
});
await page.goto('https://www.ubereats.com/dk/signup', { waitUntil: 'domcontentloaded', timeout: 60000 }).catch(() => {});
await page.waitForTimeout(10000);
fs.writeFileSync(`profiles/${name}/fjs-posts.json`, JSON.stringify(posts, null, 1));
console.log('posts:', posts.length);
for (const p of posts) console.log(p.method, p.url.slice(0, 90), 'bodyLen', p.body.length);
await context.close();
