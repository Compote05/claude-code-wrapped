// API list prices in USD per million tokens.
// Source: https://platform.claude.com/docs/en/about-claude/pricing (checked 2026-12-09).
// Older models were filled in from previous public price lists.
// Open a PR if a price changes: this file is the only place prices are defined.

export const PRICING_SOURCE = 'platform.claude.com/docs/en/about-claude/pricing';
export const PRICING_DATE = '2026-12-09';

// in = base input, w5 = 5-minute cache write, w1h = 1-hour cache write,
// read = cache hit / refresh, out = output.
// fast = multiplier applied when the request ran in fast mode.
const P = (inp, w5, w1h, read, out, extra = {}) => ({ in: inp, w5, w1h, read, out, ...extra });

const TABLE = {
  'fable-5-2': P(8, 10, 16, 0.2, 40, { fast: 2 }),
  'mythos-5-2': P(8, 10, 16, 0.2, 40, { fast: 2 }),
  'fable-5-1': P(10, 12.5, 20, 0.25, 50),
  'mythos-5-1': P(10, 12.5, 20, 0.25, 50),
  'fable-5': P(10, 12.5, 20, 1, 50),
  'mythos-5': P(10, 12.5, 20, 1, 50),
  'opus-5-5': P(4, 5, 8, 0.2, 20, { fast: 2 }),
  'opus-5': P(5, 6.25, 10, 0.5, 25, { fast: 2 }),
  'opus-4-8': P(5, 6.25, 10, 0.5, 25),
  'opus-4-7': P(5, 6.25, 10, 0.5, 25),
  'opus-4-6': P(5, 6.25, 10, 0.5, 25),
  'opus-4-5': P(5, 6.25, 10, 0.5, 25),
  'opus-4-1': P(15, 18.75, 30, 1.5, 75),
  'opus-4': P(15, 18.75, 30, 1.5, 75),
  'opus-3': P(15, 18.75, 30, 1.5, 75),
  'sonnet-5-5': P(2, 2.5, 4, 0.1, 10),
  'sonnet-5': P(2, 2.5, 4, 0.2, 10),
  'sonnet-4-6': P(3, 3.75, 6, 0.3, 15),
  'sonnet-4-5': P(3, 3.75, 6, 0.3, 15),
  'sonnet-4': P(3, 3.75, 6, 0.3, 15),
  'sonnet-3-7': P(3, 3.75, 6, 0.3, 15),
  'sonnet-3-5': P(3, 3.75, 6, 0.3, 15),
  // Haiku 5.5 is priced by prompt length: above 100k prompt tokens the second tier applies.
  'haiku-5-5': P(0.1, 0.125, 0.2, 0.01, 0.5, {
    longThreshold: 100_000,
    long: P(0.5, 0.625, 1, 0.05, 2.5),
  }),
  'haiku-4-5': P(1, 1.25, 2, 0.1, 5),
  'haiku-3-5': P(0.8, 1, 1.6, 0.08, 4),
  'haiku-3': P(0.25, 0.3, 0.5, 0.03, 1.25),
};

// Fallback when an unknown model of a known family shows up (newest known price of that family).
const FAMILY_FALLBACK = { fable: 'fable-5-2', mythos: 'mythos-5-2', opus: 'opus-5-5', sonnet: 'sonnet-5-5', haiku: 'haiku-5-5' };

const WEB_SEARCH_PER_REQUEST = 10 / 1000;
const US_GEO_MULTIPLIER = 1.1;

/**
 * Turns any model id into a canonical key such as "opus-5-5".
 * Handles "claude-opus-5-5", "claude-opus-4-5-20251101", "claude-3-5-sonnet-20241022",
 * "us.anthropic.claude-sonnet-4-...-v1:0", "claude-opus-5-5[1m]".
 */
export function modelKey(id) {
  if (!id || typeof id !== 'string') return null;
  let s = id.toLowerCase();
  s = s.replace(/\[.*?\]/g, '');
  s = s.replace(/^.*?claude-/, '');
  s = s.replace(/-v\d+(:\d+)?$/, '');
  s = s.replace(/-\d{8}$/, '');
  s = s.replace(/-latest$/, '');
  // Legacy naming: "3-5-sonnet" -> "sonnet-3-5"
  const legacy = s.match(/^(\d+(?:-\d+)?)-(opus|sonnet|haiku)$/);
  if (legacy) s = `${legacy[2]}-${legacy[1]}`;
  return s;
}

/** "opus-5-5" -> "Opus 5.5" */
export function modelName(id) {
  const key = modelKey(id);
  if (!key) return 'Unknown';
  const m = key.match(/^([a-z]+)-([\d-]+)$/);
  if (!m) return key;
  return `${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[2].replace(/-/g, '.')}`;
}

export function priceFor(id) {
  const key = modelKey(id);
  if (!key) return { price: null, estimated: true };
  if (TABLE[key]) return { price: TABLE[key], estimated: false };
  const fam = key.split('-')[0];
  if (FAMILY_FALLBACK[fam]) return { price: TABLE[FAMILY_FALLBACK[fam]], estimated: true };
  return { price: null, estimated: true };
}

/**
 * Cost in USD of one API response.
 * t = { input, cacheRead, cw5, cw1h, output, webSearch, fast, usGeo }
 */
export function costOf(id, t) {
  const { price, estimated } = priceFor(id);
  if (!price) return { cost: 0, estimated: true, unknown: true };
  let p = price;
  if (p.long) {
    const promptLen = t.input + t.cacheRead + t.cw5 + t.cw1h;
    if (promptLen > p.longThreshold) p = p.long;
  }
  let usd =
    (t.input * p.in + t.cw5 * p.w5 + t.cw1h * p.w1h + t.cacheRead * p.read + t.output * p.out) / 1e6;
  if (t.fast && price.fast) usd *= price.fast;
  if (t.usGeo) usd *= US_GEO_MULTIPLIER;
  usd += (t.webSearch || 0) * WEB_SEARCH_PER_REQUEST;
  return { cost: usd, estimated, unknown: false };
}
