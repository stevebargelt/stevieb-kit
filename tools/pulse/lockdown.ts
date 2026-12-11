// The interaction limit that keeps strangers out of a public agent-runner repository (the Kit's
// runners/github-actions/bin/repo-lockdown sets it). GitHub caps it at six months and a workflow cannot renew
// it, so pulse warns before it lapses, with the one command that renews it.

/** A limit with fewer days than this left is warned about. repo-lockdown renews inside the same window. */
export const WARN_DAYS = 30;
const DAY = 24 * 3600_000;

/** `GET /repos/{repo}/interaction-limits`: an empty object when the repository has no limit. */
export interface GhInteractionLimit {
  limit?: string;
  origin?: string;
  expires_at?: string;
}

export interface RepoLimit {
  /** A public repository with the agent runner. */
  repo: string;
  limit: GhInteractionLimit;
}

const RENEW_USER = 'gh api -X PUT user/interaction-limits -f limit=collaborators_only -f expiry=six_months';
const renewRepo = (repo: string) => `gh api -X PUT repos/${repo}/interaction-limits -f limit=collaborators_only -f expiry=six_months`;
/** An organization-wide limit is renewed on the organization: GitHub refuses a repository's own (409) under it. */
const renewOrg = (repo: string) => `gh api -X PUT orgs/${repo.split('/')[0]}/interaction-limits -f limit=collaborators_only -f expiry=six_months`;

/** One line per limit that has lapsed or lapses within `WARN_DAYS`, saying when and the command that renews it. An
 * account-wide limit covers every repository: it is one line, naming them. */
export function lockdownWarnings(limits: RepoLimit[], now: Date): string[] {
  const out: string[] = [];
  const account = new Map<string, string[]>();
  for (const { repo, limit } of limits) {
    if (!limit.limit || !limit.expires_at) {
      out.push(`${repo} has no interaction limit, so anyone can comment on its issues: ${renewRepo(repo)}`);
      continue;
    }
    const left = Date.parse(limit.expires_at) - now.getTime();
    if (left >= WARN_DAYS * DAY) continue;
    if (limit.origin === 'user') {
      account.set(limit.expires_at, [...(account.get(limit.expires_at) ?? []), repo]);
      continue;
    }
    if (limit.origin === 'organization') {
      out.push(`${repo.split('/')[0]}'s organization-wide interaction limit (${repo}) ${lapses(limit.expires_at, left)}. Renew it: ${renewOrg(repo)}`);
      continue;
    }
    out.push(`${repo}'s interaction limit ${lapses(limit.expires_at, left)}. Renew it: ${renewRepo(repo)}`);
  }
  for (const [at, repos] of account) {
    out.push(`your account's interaction limit (${repos.join(', ')}) ${lapses(at, Date.parse(at) - now.getTime())}. Renew it: ${RENEW_USER}`);
  }
  return out;
}

function lapses(at: string, leftMs: number): string {
  const day = at.slice(0, 10);
  if (leftMs <= 0) return `lapsed on ${day}`;
  const days = Math.ceil(leftMs / DAY);
  return `lapses in ${days} day${days === 1 ? '' : 's'}, on ${day}`;
}
