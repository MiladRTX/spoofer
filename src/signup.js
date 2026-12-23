// Drives the Uber Eats DK signup (auth.uber.com) with a profile:
//   email (human-typed) -> wait -> OTP (from --otp or stdin) ->
//   phone -> name -> TOS. Behaviour uses behaviour.js (bezier mouse, cadence).
//
// usage: node src/signup.js <profile> --email a@b.c [--otp 1234]
//        identity (phone/name) comes from profile.identity or flags.
import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { launchProfile } from './launch.js';
import { createProfile, loadProfile, saveProfile } from './profile.js';
import { humanClick, typeHuman, sleep, moveMouse, scrollSome, rand, seedBehavior } from './behavior.js';

const argv = process.argv.slice(2);
const name = argv[0] || 'p1';
const flag = (k, d = null) => {
  const i = argv.indexOf('--' + k);
  return i >= 0 ? argv[i + 1] : d;
};

createProfile(name);
const profile = loadProfile(name);
const email = flag('email', profile.identity?.email);
const otpArg = flag('otp');
const phone = flag('phone', profile.identity?.phone || '');
const firstName = flag('first', profile.identity?.firstName || '');
const lastName = flag('last', profile.identity?.lastName || '');
if (!email) {
  console.error('missing --email');
  process.exit(1);
}

const { context, page } = await launchProfile(name);
seedBehavior(profile.seed + ':behavior');
const log = (...a) => console.log('[signup]', ...a);

async function visible(locator, timeout = 15000) {
  try {
    await locator.first().waitFor({ state: 'visible', timeout });
    return true;
  } catch {
    return false;
  }
}

async function clickByText(text, timeout = 15000) {
  const loc = page.getByRole('button', { name: text, exact: false }).first();
  await loc.waitFor({ state: 'visible', timeout });
  const box = await loc.boundingBox();
  if (box) {
    const cur = page.__mousePos || { x: rand(80, 400), y: rand(80, 400) };
    await moveMouse(page, cur.x, cur.y, box.x + box.width / 2 + rand(-8, 8), box.y + box.height / 2 + rand(-6, 6));
    page.__mousePos = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  }
  await loc.click();
}

const rl = readline.createInterface({ input, output });
try {
  await page.goto('https://auth.uber.com/v2/?next_url=https%3A%2F%2Fwww.ubereats.com%2Fdk', {
    waitUntil: 'domcontentloaded',
    timeout: 60000,
  });
  await sleep(rand(1500, 3000));

  // --- step 1: email ---
  const emailInput = page.locator('input[type="text"], input[type="email"], input[type="tel"]').first();
  await emailInput.waitFor({ state: 'visible', timeout: 20000 });
  await humanClick(page, 'input[type="text"], input[type="email"], input[type="tel"]');
  await sleep(rand(200, 500));
  await typeHuman(page, email);
  await sleep(rand(300, 900));
  await clickByText('Continue');
  log('email submitted');

  // --- step 2: OTP ---
  const otpSel = 'input[inputmode="numeric"], input[autocomplete="one-time-code"], input[type="tel"]';
  const otpVisible = await visible(page.locator(otpSel), 20000);
  if (!otpVisible) {
    log('no OTP input found — check page. URL:', page.url());
    await new Promise((r) => setTimeout(r, 60000));
  } else {
    let code = otpArg;
    if (!code) {
      while (!code) {
        code = (await rl.question('OTP code from inbox: ')).trim();
        if (!/^\d{4,8}$/.test(code)) code = '';
      }
    }
    await page.locator(otpSel).first().click();
    await sleep(rand(200, 500));
    for (const ch of code.replace(/\s/g, '')) {
      await page.keyboard.type(ch);
      await sleep(rand(90, 260));
    }
    log('otp typed — waiting');
    await sleep(rand(1500, 3000));
    // some flows auto-submit; otherwise press Next
    const next = page.getByRole('button', { name: /next|continue/i }).first();
    if (await next.isVisible().catch(() => false)) await next.click().catch(() => {});
    await sleep(rand(1200, 2600));
  }

  // --- step 3: phone (if screen shows) ---
  const bodyText = async () => (await page.locator('body').innerText().catch(() => '')).slice(0, 400);
  let txt = await bodyText();
  log('state:', txt.replace(/\n/g, ' | ').slice(0, 160));

  if (/mobile number|phone number|telefonnummer/i.test(txt) && phone) {
    const tel = page.locator('input[type="tel"], input[inputmode="numeric"], input[type="text"]').first();
    await tel.click().catch(() => {});
    await sleep(rand(200, 400));
    await typeHuman(page, phone);
    await sleep(rand(300, 800));
    await clickByText('Next');
    await sleep(rand(1200, 2500));
    txt = await bodyText();
    log('after phone:', txt.replace(/\n/g, ' | ').slice(0, 160));
  }

  // --- step 4: name ---
  txt = await bodyText();
  if (/name\?|navn|your name/i.test(txt) && firstName) {
    const boxes = page.locator('input[type="text"]');
    await boxes.nth(0).click();
    await sleep(rand(200, 400));
    await typeHuman(page, firstName);
    await sleep(rand(250, 700));
    await boxes.nth(1).click();
    await sleep(rand(200, 400));
    await typeHuman(page, lastName);
    await sleep(rand(300, 800));
    await clickByText('Next');
    await sleep(rand(1500, 2800));
    txt = await bodyText();
    log('after name:', txt.replace(/\n/g, ' | ').slice(0, 160));
  }

  // --- step 5: TOS ---
  txt = await bodyText();
  if (/Terms|Privacy|I agree|Jeg accepterer|vilkår/i.test(txt)) {
    const cb = page.locator('input[type="checkbox"], [role="checkbox"]').first();
    if (await cb.isVisible().catch(() => false)) {
      await cb.click().catch(() => {});
      await sleep(rand(300, 900));
    }
    const next = page.getByRole('button', { name: /next/i }).first();
    if (await next.isVisible().catch(() => false)) {
      await next.click().catch(() => {});
    }
    log('tos submitted');
    await page.waitForTimeout(6000);
  }

  log('final url:', page.url());
  log('title:', await page.title());

  profile.identity = { ...(profile.identity || {}), email, phone, firstName, lastName };
  saveProfile(profile);

  // keep window around so agent/human can inspect; close on stdin "done"
  log('leave open — type "done" to close');
  const done = await rl.question('> ');
  if (done.trim() === 'done') await context.close();
} catch (e) {
  console.error('[signup] error:', e.message);
  await context.close();
  process.exitCode = 1;
} finally {
  rl.close();
}
