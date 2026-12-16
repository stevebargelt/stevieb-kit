// @ts-check
// verify-pulse's journeys (SKILL.md): starts `pulse --sample` from the committed bundle on a free port,
// drives the page in headless Chromium, and saves a screenshot and an accessibility-tree excerpt per journey.
//   node drive.mjs <repo root> --doctor
//   node drive.mjs <repo root> <evidence-dir> <journey>... | all

import { spawn } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import net from 'node:net';
import path from 'node:path';

const [root, ...args] = process.argv.slice(2);
const pulseDir = path.join(root, 'tools/pulse');

let chromium;
try {
  ({ chromium } = createRequire(path.join(pulseDir, 'package.json'))('@playwright/test'));
} catch {
  console.error('doctor: tools/pulse has no packages: run (cd tools/pulse && npm ci && npx playwright install --with-deps chromium)');
  process.exit(1);
}

/** @returns {Promise<number>} a free port on 127.0.0.1 */
const anyPort = () =>
  new Promise((resolve) => {
    const s = net.createServer().listen(0, '127.0.0.1', () => {
      const p = /** @type {net.AddressInfo} */ (s.address()).port;
      s.close(() => resolve(p));
    });
  });

// Never 4313, the owner's pulse: the OS may hand it out when the owner's pulse is not running.
async function freePort() {
  for (;;) {
    const port = await anyPort();
    if (port !== 4313) return port;
  }
}

// VERIFY_PULSE_BIN and VERIFY_PULSE_START_MS are for test-verify-skill only: a pulse that never starts.
const startMs = Number(process.env.VERIFY_PULSE_START_MS ?? 15_000);

async function startPulse() {
  const port = await freePort();
  const child = spawn(process.env.VERIFY_PULSE_BIN ?? path.join(pulseDir, 'pulse'), ['--sample'], {
    env: { PATH: process.env.PATH ?? '', HOME: '/nonexistent', PULSE_PORT: String(port) },
  });
  await new Promise((resolve, reject) => {
    let out = '';
    // A pulse that never prints its start line is stopped, not left running after drive exits.
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`pulse did not start in ${startMs / 1000} s: ${out}`));
    }, startMs);
    child.stdout.on('data', (d) => {
      out += d.toString();
      if (out.includes(`on http://127.0.0.1:${port}`)) { clearTimeout(timer); resolve(); }
    });
    child.stderr.on('data', (d) => { out += d.toString(); });
    child.on('exit', (code) => { clearTimeout(timer); reject(new Error(`pulse exited ${code}: ${out}`)); });
  });
  return { url: `http://127.0.0.1:${port}/`, child };
}

const one = (s) => s.replace(/\s+/g, ' ').trim();

// Each journey drives one feature of SKILL.md's feature map, returns what the page showed, and names the
// handle whose accessibility tree is its text evidence. A failed expectation throws.
const journeys = {
  async layout(page) {
    const ids = await page.locator('main > section, body > section, section[id]').evaluateAll((els) => els.map((e) => e.id).filter(Boolean));
    const want = ['hero', 'needs', 'pipeline', 'now', 'day', 'repos'];
    const order = want.map((id) => ids.indexOf(id));
    if (order.some((i) => i < 0) || order.some((i, k) => k > 0 && i < order[k - 1])) throw new Error(`sections are ${ids.join(', ')}`);
    return { handle: 'body', showed: `sections in order: ${want.map((i) => '#' + i).join(', ')}` };
  },
  async hero(page) {
    const spend = one(await page.locator('#hero .spend').innerText());
    if (!/^\$\d+\.\d\d agent spend/.test(spend)) throw new Error(`#hero .spend says "${spend}"`);
    return { handle: '#hero', showed: `the hero says "${spend}"` };
  },
  async drawer(page) {
    await page.locator('#needs .row[data-open="example/acorn#39"] .why').click();
    const d = page.locator('#drawer');
    await d.locator('h3').waitFor();
    const title = one(await d.locator('h3').innerText());
    if (title !== '#39 Retry webhook on 502') throw new Error(`the drawer opened "${title}"`);
    const heads = (await d.locator('h4').allInnerTexts()).map(one);
    return { handle: '#drawer', showed: `the acorn #39 row opens the drawer "${title}" with ${heads.join(', ')}` };
  },
  async pipeline(page) {
    const cols = (await page.locator('#pipeline .colh').allInnerTexts()).map(one).filter(Boolean);
    const chips = await page.locator('#pipeline .chip').count();
    if (cols.length === 0 || chips === 0) throw new Error(`pipeline has ${cols.length} columns and ${chips} chips`);
    return { handle: '#pipeline', showed: `columns ${cols.join(', ')} holding ${chips} chips` };
  },
  async now(page) {
    const cards = await page.locator('#now .card').count();
    if (cards === 0) throw new Error('Now shows no cards');
    return { handle: '#now', showed: `Now shows ${cards} cards, the first "${one(await page.locator('#now .card').first().innerText()).slice(0, 80)}"` };
  },
  async timeline(page) {
    await page.locator('button[data-zoom="7d"]').click();
    const ticks = (await page.locator('#day text.tick').allTextContents()).map(one);
    if (ticks.length === 0 || !ticks.every((t) => /^(Sun|Mon|Tue|Wed|Thu|Fri|Sat) \d+$/.test(t))) throw new Error(`7d ticks are ${ticks.join(', ')}`);
    return { handle: '#day', showed: `the 7d zoom shows days ${ticks.join(', ')}` };
  },
  async repos(page) {
    const prod = one(await page.locator('#repos li', { hasText: 'owner/acorn' }).locator('.prod').innerText());
    if (!prod.startsWith('prod runs ')) throw new Error(`acorn's row says "${prod}"`);
    return { handle: '#repos', showed: `owner/acorn's row says "${prod}"` };
  },
  async holds(page) {
    const line = page.locator('#repos li', { hasText: 'owner/acorn' }).locator('.holds');
    const text = one(await line.innerText());
    if (!/^held \d+ of \d+ pull requests? in \d+ days \(\d+%\)$/.test(text)) throw new Error(`acorn's holds line says "${text}"`);
    await line.hover();
    const tip = page.locator('#tip');
    await tip.waitFor();
    const reasons = (await tip.innerText()).split('\n').map(one).filter(Boolean);
    if (!reasons.some((r) => /: \d+ held, /.test(r))) throw new Error(`its tooltip says "${reasons.join('; ')}"`);
    return { handle: '#repos', showed: `owner/acorn's holds line says "${text}", its tooltip "${reasons[0]}" and ${reasons.length - 1} more` };
  },
  async ownerchecks(page) {
    const list = page.locator('#repos li', { hasText: 'owner/acorn' }).locator('.owner-checks');
    const text = one(await list.innerText());
    if (!/^owner checks: #\d+ (open|merged)(, #\d+ (open|merged))*$/.test(text)) throw new Error(`acorn's owner checks say "${text}"`);
    const href = await list.locator('a').first().getAttribute('href');
    if (!href?.startsWith('https://github.com/owner/acorn/pull/')) throw new Error(`its first link is ${href}`);
    return { handle: '#repos', showed: `owner/acorn's row says "${text}", the first linked to ${href}` };
  },
};

const pulse = await startPulse().catch((e) => {
  console.error(`doctor: ${e.message}`);
  process.exit(1);
});
let browser;
let failed = false;
try {
  browser = await chromium.launch().catch((e) => {
    throw new Error(`Chromium does not launch: run (cd tools/pulse && npx playwright install --with-deps chromium). ${e.message.split('\n')[0]}`);
  });
  const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  if (args[0] === '--doctor') {
    await page.goto(pulse.url);
    if (!(await page.content()).includes('SAMPLE DATA')) throw new Error(`${pulse.url} does not say SAMPLE DATA`);
    console.log(`doctor: ok, ${pulse.url} shows SAMPLE DATA`);
  } else {
    const [dir, ...asked] = args;
    if (!dir || asked.length === 0) throw new Error('usage: drive <evidence-dir> <journey>... | all');
    const names = asked.includes('all') ? Object.keys(journeys) : asked;
    mkdirSync(dir, { recursive: true });
    for (const name of names) {
      if (!journeys[name]) { console.log(`FAIL ${name}: no such journey (${Object.keys(journeys).join(', ')})`); failed = true; continue; }
      await page.goto(pulse.url);
      try {
        const { handle, showed } = await journeys[name](page);
        writeFileSync(path.join(dir, `${name}.txt`), await page.locator(handle).first().ariaSnapshot());
        await page.screenshot({ path: path.join(dir, `${name}.png`), fullPage: true });
        console.log(`PASS ${name}: ${showed}`);
      } catch (e) {
        await page.screenshot({ path: path.join(dir, `${name}.png`), fullPage: true }).catch(() => {});
        console.log(`FAIL ${name}: ${e.message.split('\n')[0]}`);
        failed = true;
      }
    }
  }
} catch (e) {
  console.error(`doctor: ${e.message}`);
  failed = true;
} finally {
  await browser?.close();
  pulse.child.kill();
}
process.exit(failed ? 1 : 0);
