// The one sanitiser for AWS error text. Only the account id and role name may be stored or shown:
// ARNs, assumed-role session names (often an email), bare emails, key ids and account ids are replaced with
// neutral tokens, whitespace is collapsed, and the length is capped. Used by every message that is stored or printed; no imports.

export const MESSAGE_CAP = 300;

export function sanitiseMessage(message: string | undefined | null, maxLen = MESSAGE_CAP): string {
  if (!message) return '';
  let out = String(message)
    .replace(/arn:aws[\w-]*:[^\s,;"'()[\]]*[^\s,;"'()[\].]/g, '[arn]')
    .replace(/assumed-role\/[^/\s]+\/[^\s,;"'()[\]]+/g, '[assumed-role]')
    .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[email]')
    .replace(/\b(AKIA|ASIA)[A-Z0-9]{16}\b/g, '[key-id]')
    .replace(/\b\d{12}\b/g, '[account]')
    .replace(/\s+/g, ' ')
    .trim();
  if (out.length > maxLen) out = out.slice(0, Math.max(0, maxLen - 1)) + '…';
  return out;
}
