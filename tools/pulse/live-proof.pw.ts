// pulse's live proof (#100): the page as the owner drives it, in headless Chromium against `pulse --sample` run from
// the committed bundle on a free PULSE_PORT. Each test is one of the browser checks it replaced (63.1, 64.1,
// 65.1 / 66.2, 75.1, 81.1) or a later one (109.1, 182.1, 206.1) and prints an `ok` line; tools/pulse/live-proof
// prints `PASS pulse live proof` after them.

import { spawn, type ChildProcess } from 'node:child_process';
import net from 'node:net';
import { fileURLToPath } from 'node:url';
import { expect, test, type Page } from '@playwright/test';

const PULSE = fileURLToPath(new URL('./pulse', import.meta.url));

/** A free port on 127.0.0.1. */
const freePort = () =>
  new Promise<number>((resolve) => {
    const s = net.createServer().listen(0, '127.0.0.1', () => {
      const p = (s.address() as net.AddressInfo).port;
      s.close(() => resolve(p));
    });
  });

/** Starts `pulse --sample` and resolves with its URL once it says it is listening. */
async function startPulse(extra: Record<string, string> = {}): Promise<{ url: string; child: ChildProcess }> {
  const port = await freePort();
  const child = spawn(PULSE, ['--sample'], { env: { PATH: process.env.PATH ?? '', HOME: '/nonexistent', PULSE_PORT: String(port), ...extra } });
  await new Promise<void>((resolve, reject) => {
    let out = '';
    child.stdout!.on('data', (d: Buffer) => {
      out += d.toString();
      if (out.includes(`on http://127.0.0.1:${port}`)) resolve();
    });
    child.on('exit', (code) => reject(new Error(`pulse exited ${code}: ${out}`)));
  });
  return { url: `http://127.0.0.1:${port}/`, child };
}

const ok = (what: string) => console.log(`ok    ${what}`);

let pulse: { url: string; child: ChildProcess };
test.beforeAll(async () => {
  pulse = await startPulse();
});
test.afterAll(() => {
  pulse?.child.kill();
});

/** Opens the page with the page's own clock paused, so its 10 s repaint and the Copy button's 1 s reset never race a check. */
async function open(page: Page, url = pulse.url): Promise<void> {
  await page.clock.install();
  await page.goto(url);
  await page.clock.pauseAt(Date.now() + 1000);
}

const drawer = (page: Page) => page.locator('#drawer');
/** The page's own location.hash, as the address bar shows it. */
const hash = (page: Page) => page.evaluate(() => location.hash);

test('63.1: sections in order, Copy copies the row command, a chip tooltip says #number title and in stage', async ({ page, context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await open(page);
  const header = page.locator('#root > header');
  await expect(header.locator('h1')).toContainText('pulse');
  await expect(header).toContainText(/\d+ repos/);
  await expect(header).toContainText('GitHub API calls left');
  await expect(page.locator('#hero .verdict b')).toHaveText(/^(All moving|\d+ stuck)$/);
  const order = await page.locator('#root > *').evaluateAll((els) => els.map((e) => e.id || e.tagName.toLowerCase()));
  expect(order).toEqual(['header', 'hero', 'needs', 'pipeline', 'now', 'day', 'repos']);
  await expect(page.locator('#needs h2')).toContainText('Needs you');
  await expect(page.locator('#pipeline h2')).toContainText('Pipeline');
  await expect(page.locator('#now h2')).toContainText('Now');
  await expect(page.locator('#day h2')).toContainText('Timeline');
  await expect(page.locator('#repos h2')).toContainText('Repositories');
  ok('63.1 header, hero, Needs you, Pipeline, Now, Timeline, Repositories in that order');

  const row = page.locator('#needs .row').first();
  const command = await row.locator('code').innerText();
  const copy = row.locator('button[data-copy]');
  await expect(copy).toHaveText('Copy');
  await copy.click();
  await expect(copy).toHaveText('Copied');
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(command);
  await expect(drawer(page)).not.toHaveClass(/open/);
  ok(`63.1 Copy flips to Copied and the clipboard holds the row's command: ${command}`);

  const chip = page.locator('#pipeline .chip:not(.done)').first();
  const issue = (await chip.locator('b').innerText()).trim();
  const id = await chip.getAttribute('data-open');
  const state = (await (await page.request.get(`${pulse.url}api/state`)).json()) as { items: { id: string; title: string }[] };
  const title = state.items.find((i) => i.id === id)?.title;
  expect(title).toBeTruthy();
  await chip.hover();
  const tip = page.locator('#tip');
  await expect(tip).toBeVisible();
  await expect(tip).toContainText(`${issue} ${title}`);
  await expect(tip).toContainText('in stage ');
  ok(`63.1 a Pipeline chip's tooltip shows ${issue} ${title}, and in stage …`);
});

test('64.1: the drawer opens from a row, Esc closes it, the hash survives a reload, Back returns, the dim closes', async ({ page }) => {
  await open(page);
  await page.locator('#needs .row[data-open="example/acorn#39"] .why').click();
  const d = drawer(page);
  await expect(d).toHaveClass(/open/);
  await expect(d.locator('h3')).toHaveText('#39 Retry webhook on 502');
  for (const h of ['Path to merge', 'Checks on PR #52', 'Agent runs for #39']) await expect(d.locator('h4', { hasText: h })).toBeVisible();
  // Safari's address bar shows #example/acorn%2339; Chromium leaves the # unescaped. Either decodes to the item's id, as the page reads it.
  const opened = await hash(page);
  expect(decodeURIComponent(opened)).toBe('#example/acorn#39');
  ok(`64.1 the acorn #39 · PR #52 row opens #39 Retry webhook on 502: Path to merge, Checks on PR #52, Agent runs for #39, hash ${opened}`);

  await page.keyboard.press('Escape');
  await expect(d).not.toHaveClass(/open/);
  expect(await hash(page)).toBe('');
  ok('64.1 Esc closes the drawer and clears the hash');

  await page.locator('#now .card[data-open="sample#w1"]').click();
  await expect(d.locator('.kind')).toContainText('Agent run');
  await d.getByRole('link', { name: 'Issue #44' }).click();
  await expect(d.locator('h3')).toHaveText('#44 Add CSV export to reports');
  await page.reload();
  await expect(d).toHaveClass(/open/);
  await expect(d.locator('h3')).toHaveText('#44 Add CSV export to reports');
  await page.goBack();
  await expect(d.locator('.kind')).toContainText('Agent run · build · acorn');
  await expect(d.locator('h3')).toHaveText('Add CSV export to reports');
  ok('64.1 Now card → Issue #44 link → reload keeps the drawer; Back returns to the run');

  await page.keyboard.press('Escape');
  await expect(d).not.toHaveClass(/open/);
  await page.locator('#now .card[data-open="s1"]').click();
  await expect(d.locator('.kind')).toContainText('Claude session');
  await expect(d.locator('h4', { hasText: 'Usage' })).toBeVisible();
  await expect(d.locator('.meter')).toContainText('142k');
  ok('64.1 a session card shows Usage 142k');

  await page.locator('#scrim').click({ position: { x: 20, y: 400 } });
  await expect(d).not.toHaveClass(/open/);
  expect(await hash(page)).toBe('');
  ok('64.1 clicking the dim closes the drawer');
});

test('65.1 / 66.2: 7d zoom shows days and older bars and survives a reload; a run shows Usage; the hero shows agent spend', async ({ page }) => {
  await open(page);
  await expect(page.locator('#hero .spend')).toHaveText(/^\$\d+\.\d\d agent spend/);
  ok(`66.2 the hero shows ${await page.locator('#hero .spend').innerText()}`);

  await page.locator('button[data-zoom="7d"]').click();
  const sevenDays = async () => {
    await expect(page.locator('button[data-zoom="7d"]')).toHaveClass(/\bon\b/);
    const ticks = await page.locator('#day text.tick').allTextContents();
    expect(ticks.length).toBeGreaterThan(0);
    for (const t of ticks) expect(t).toMatch(/^(Sun|Mon|Tue|Wed|Thu|Fri|Sat) \d+$/);
    // The 7-day chart: x 170 is 7 days ago and x 1400 now, so a bar left of 5/7 of the way is from before yesterday.
    const before = 170 + (5 / 7) * 1230;
    const xs = await page.locator('#day rect.bar').evaluateAll((els) => els.map((e) => Number(e.getAttribute('x'))));
    expect(xs.filter((x) => x < before).length).toBeGreaterThan(0);
    return ticks;
  };
  const ticks = await sevenDays();
  ok(`65.1 7d zoom shows day labels (${ticks.join(', ')}) and bars before yesterday`);
  await page.reload();
  await sevenDays();
  ok('65.1 the 7d zoom survives a reload');

  // An older run that reported its usage: the sample's every 7th run (index 3 of 7) reports none.
  const id = await page.locator('#day rect.bar.run[data-open^="sample#h"]').evaluateAll((els) =>
    els.map((e) => e.getAttribute('data-open')!).find((i) => Number(i.slice('sample#h'.length)) % 7 !== 3),
  );
  expect(id).toBeTruthy();
  await page.locator(`#day rect.bar[data-open="${id}"]`).first().dispatchEvent('click');
  const d = drawer(page);
  await expect(d.locator('.kind')).toContainText('Agent run');
  await expect(d.locator('h4', { hasText: 'Usage' })).toBeVisible();
  const meter = d.locator('.meter');
  for (const label of ['turns', 'tokens in', 'tokens out', 'cost']) await expect(meter.locator('span', { hasText: new RegExp(`^${label}$`) })).toBeVisible();
  await expect(meter).toContainText(/\$\d+\.\d\d/);
  ok(`65.1 run ${id}'s drawer shows Usage: ${(await meter.innerText()).replace(/\s+/g, ' ')}`);
});

test('75.1: an issue whose Part of PR is in agent review sits in Review with no Queued Needs-you row', async ({ page }) => {
  await open(page);
  // acorn #33: partial PR #43 merged, PR #46 in agent review.
  const review = page.locator('xpath=//section[@id="pipeline"]//div[@class="rowh" and text()="acorn"]/following-sibling::div[4]');
  await expect(page.locator('#pipeline .colh').nth(4)).toContainText('Review');
  await expect(review.locator('.chip[data-open="example/acorn#33"]')).toBeVisible();
  await expect(page.locator('#needs .row[data-open="example/acorn#33"]')).toHaveCount(0);
  await expect(page.locator('#needs .row', { hasText: '#33 · PR #46' })).toHaveCount(0);
  ok('75.1 acorn #33 (Part of #43, PR #46 in agent review) is in the Review column with no Queued row in Needs you');
});

test('206.1: a needs-session pull request sits in the Session agent column with its reason, not in Needs you', async ({ page }) => {
  await open(page);
  // cedar-api #26: PR #60 labelled needs-session, its only owner steps .claude/ edits.
  const session = page.locator('xpath=//section[@id="pipeline"]//div[@class="rowh" and text()="cedar-api"]/following-sibling::div[6]');
  await expect(page.locator('#pipeline .colh').nth(6)).toContainText('Session agent');
  await expect(session.locator('.chip[data-open="example/cedar-api#26"]')).toBeVisible();
  await expect(page.locator('#needs .row[data-open="example/cedar-api#26"]')).toHaveCount(0);
  await session.locator('.chip[data-open="example/cedar-api#26"]').click();
  await expect(drawer(page).locator('.alert')).toContainText('Waits on a session agent · Held for a session agent: its owner steps are .claude/ edits');
  await expect(drawer(page).locator('.trail li.now')).toContainText('Held for a session agent');
  ok('206.1 cedar-api #26 (PR #60, needs-session) is in the Session agent column, not in Needs you, and its drawer says it waits on a session agent and why');
});

test('109.1: a promoting repository’s row says what prod runs', async ({ page }) => {
  await open(page);
  await expect(page.locator('#repos li', { hasText: 'owner/acorn' }).locator('.prod')).toHaveText('prod runs 3f9c2e1, promoted 1h 35m ago, 2 commits behind');
  await expect(page.locator('#repos li', { hasText: 'owner/birch-app' }).locator('.prod')).toHaveText('prod runs none of the newest 50 commits');
  await expect(page.locator('#repos li', { hasText: 'owner/cedar-api' }).locator('.prod')).toHaveCount(0);
  ok('109.1 acorn’s Repositories row shows prod runs 3f9c2e1, 2 commits behind; a repository without promotion shows no prod');
});

test('253.1: a repository’s row lists its pull requests labelled owner-check, newest first, each linked', async ({ page }) => {
  await open(page);
  const acorn = page.locator('#repos li', { hasText: 'owner/acorn' }).locator('.owner-checks');
  await expect(acorn).toHaveText('owner checks: #41 open, #37 merged');
  await expect(acorn.locator('a').first()).toHaveAttribute('href', 'https://github.com/owner/acorn/pull/41');
  await expect(page.locator('#repos li', { hasText: 'owner/birch-app' }).locator('.owner-checks')).toHaveCount(0);
  await acorn.locator('a').first().hover();
  await expect(page.locator('#tip')).toContainText('Pair the thermometer over Bluetooth');
  ok('253.1 acorn’s row says owner checks: #41 open, #37 merged, linked, with the title on hover; birch-app has none');
});

test('182.1: each repository’s row has its holds line, and hovering it shows the reasons and their waits', async ({ page }) => {
  await open(page);
  const acorn = page.locator('#repos li', { hasText: 'owner/acorn' }).locator('.holds');
  await expect(acorn).toHaveText('held 9 of 20 pull requests in 14 days (45%)');
  await expect(page.locator('#repos li', { hasText: 'owner/birch-app' }).locator('.holds')).toHaveText('held 0 of 6 pull requests in 14 days (0%)');
  await expect(page.locator('#repos li', { hasText: 'owner/driftwood' }).locator('.holds')).toHaveText('no pull requests in 14 days');
  await acorn.hover();
  const tip = page.locator('#tip');
  await expect(tip).toBeVisible();
  await expect(tip).toContainText('a staged workflow to read: 4 held, median 26h 30m to merge (4 merged)');
  await expect(tip).toContainText('iOS change not verified on a simulator: 1 held, none merged yet');
  ok('182.1 acorn’s row says held 9 of 20 pull requests in 14 days (45%), and its tooltip lists the reasons with their median waits');
});

test('81.1: before the first pipeline read finishes, the page already shows Now and Reading the pipeline…', async ({ page }) => {
  const slow = await startPulse({ PULSE_SAMPLE_PIPELINE_DELAY_MS: '600000' });
  try {
    await open(page, slow.url);
    await expect(page.locator('#now h2')).toContainText('Now');
    await expect(page.locator('#now .card').first()).toBeVisible();
    await expect(page.locator('#hero .verdict')).toContainText('Reading the pipeline…');
    await expect(page.locator('#pipeline')).toContainText('Reading the pipeline…');
    await expect(page.locator('#hero')).not.toContainText('All moving');
    ok('81.1 with the pipeline still being read, the page shows Now and Reading the pipeline…');
  } finally {
    slow.child.kill();
  }
});
