import { describe, expect, it } from 'vitest';
import { lockdownWarnings } from './lockdown.js';

const now = new Date('2026-12-11T12:00:00Z');
const daysOut = (d: number) => new Date(now.getTime() + d * 24 * 3600_000).toISOString();

describe('lockdownWarnings', () => {
  it('warns 20 days out, with the command that renews the repository limit', () => {
    expect(lockdownWarnings([{ repo: 'owner/acorn', limit: { limit: 'collaborators_only', origin: 'repository', expires_at: daysOut(20) } }], now)).toEqual([
      "owner/acorn's interaction limit lapses in 20 days, on 2026-12-31. Renew it: gh api -X PUT repos/owner/acorn/interaction-limits -f limit=collaborators_only -f expiry=six_months",
    ]);
  });

  it('stays quiet 60 days out', () => {
    expect(lockdownWarnings([{ repo: 'owner/acorn', limit: { limit: 'collaborators_only', origin: 'repository', expires_at: daysOut(60) } }], now)).toEqual([]);
  });

  it('warns once for an account-wide limit, naming the repositories it covers, with the account command', () => {
    const limit = { limit: 'collaborators_only', origin: 'user', expires_at: daysOut(20) };
    expect(lockdownWarnings([{ repo: 'owner/acorn', limit }, { repo: 'owner/birch', limit }], now)).toEqual([
      "your account's interaction limit (owner/acorn, owner/birch) lapses in 20 days, on 2026-12-31. Renew it: gh api -X PUT user/interaction-limits -f limit=collaborators_only -f expiry=six_months",
    ]);
  });

  it('warns about an organization-wide limit with the organization command, which a repository PUT cannot renew', () => {
    expect(lockdownWarnings([{ repo: 'acme/acorn', limit: { limit: 'collaborators_only', origin: 'organization', expires_at: daysOut(20) } }], now)).toEqual([
      "acme's organization-wide interaction limit (acme/acorn) lapses in 20 days, on 2026-12-31. Renew it: gh api -X PUT orgs/acme/interaction-limits -f limit=collaborators_only -f expiry=six_months",
    ]);
  });

  it('warns about a public repository with no limit, which is how a lapsed one reads', () => {
    expect(lockdownWarnings([{ repo: 'owner/acorn', limit: {} }], now)).toEqual([
      'owner/acorn has no interaction limit, so anyone can comment on its issues: gh api -X PUT repos/owner/acorn/interaction-limits -f limit=collaborators_only -f expiry=six_months',
    ]);
  });
});
