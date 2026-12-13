// The live proof is wired into CI's `check` job: what would let it silently stop running is the workflow, so read it.
// Until the merge installs it, the copy is .github/staged-workflows/ci.yml (ADR 0004); after, .github/workflows/ci.yml.

import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const kit = (p: string) => fileURLToPath(new URL(`../../${p}`, import.meta.url));
const staged = kit('.github/staged-workflows/ci.yml');
const ci = fs.readFileSync(fs.existsSync(staged) ? staged : kit('.github/workflows/ci.yml'), 'utf8');

describe("CI's check job", () => {
  it('installs Chromium and runs tools/pulse/live-proof, which ends with PASS pulse live proof', () => {
    const step = ci.slice(ci.indexOf('- name: pulse live proof'));
    expect(step).toMatch(/^- name: pulse live proof[^\n]*\n\s+working-directory: tools\/pulse\n\s+run: \|\n\s+npx playwright install --with-deps chromium\n\s+\.\/live-proof\n/);
    expect(fs.readFileSync(fileURLToPath(new URL('./live-proof', import.meta.url)), 'utf8')).toMatch(/npx playwright test --config playwright\.config\.ts\necho "PASS pulse live proof"\n$/);
  });
});
