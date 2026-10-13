/** Remove quoted reply text so we only look at what the broker newly wrote. */
export function stripQuoted(text: string): string {
  const out: string[] = [];
  for (const line of text.replace(/\r\n/g, '\n').split('\n')) {
    const t = line.trim();
    if (/^On .+wrote:$/i.test(t) || /^-{2,}\s*Original Message/i.test(t)) break;
    if (line.trimStart().startsWith('>')) continue;
    out.push(line);
  }
  return out.join('\n').trim();
}

// 3-6 digit dollar amounts only, so "$2.50/mi" is not mistaken for a load rate.
const RATE_RE = /\$\s?(\d{1,3}(?:,\d{3})+|\d{3,6})(\.\d{1,2})?(?!\d)/;
const DATE_RE = /\b(\d{1,2}\/\d{1,2}(?:\/\d{2,4})?)\b|\b((?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\.? \d{1,2})\b/i;

/** Best-effort guesses shown next to the raw reply; never used for decisions. */
export function extractHints(text: string): { rate: number | null; pickup: string | null } {
  const t = stripQuoted(text);
  const rate = RATE_RE.exec(t);
  const date = DATE_RE.exec(t);
  return {
    rate: rate ? parseFloat(`${rate[1].replace(/,/g, '')}${rate[2] ?? ''}`) : null,
    pickup: date ? (date[1] ?? date[2]) : null,
  };
}
