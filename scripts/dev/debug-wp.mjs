import { buildInitScript } from '../../src/stealth.js';
import { buildFingerprint } from '../../src/fingerprint.js';
const fp = buildFingerprint('test');
const s = buildInitScript(fp);
const i = s.indexOf('const wp = ');
const startQ = s.indexOf('"', i);
let j = startQ + 1;
let esc = false;
while (j < s.length) {
  const ch = s[j];
  if (!esc && ch === '"') break;
  esc = !esc && ch === '\\';
  j++;
}
const wp = JSON.parse(s.slice(startQ, j + 1));
console.log('wp len', wp.length);
console.log('head', wp.slice(0, 160));
console.log('tail', JSON.stringify(wp.slice(-260)));
try { new Function(wp); console.log('wp syntax OK'); } catch (e) { console.log('WP SYNTAX ERR', e.message); }
// also compile the full init script
const whole = s;
try { new Function(whole); console.log('whole init syntax OK'); } catch (e) { console.log('INIT SYNTAX ERR', e.message); }
