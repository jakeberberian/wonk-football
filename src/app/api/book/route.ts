/**
 * Passes sportsbook requests to the `book` function next to the league feed, so
 * the browser never needs its address or key. Nothing is decided here: the
 * database checks every PIN, price, limit and cutoff.
 */
export const dynamic = 'force-dynamic';

const ACTIONS = new Set(['state', 'claim', 'login', 'logout', 'bet', 'parlay', 'post', 'reset', 'admin', 'exposure', 'oddslog', 'betfact', 'cashout', 'cashoutset', 'riskset', 'boostset', 'freeset', 'challenge', 'challengesave']);
const MAX_BODY = 100_000;

const reply = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });

function bookUrl(): string | null {
  const feed = process.env.LEAGUE_DATA_URL;
  if (!feed) return null;
  const url = new URL(feed);
  url.pathname = url.pathname.replace(/\/league\/?$/, '/book');
  // Never send sportsbook requests anywhere but the book function.
  return url.pathname.endsWith('/book') ? url.toString() : null;
}

export async function POST(request: Request): Promise<Response> {
  const url = bookUrl();
  if (!url) return reply({ unavailable: true });

  const text = await request.text();
  if (text.length > MAX_BODY) return reply({ error: 'That request is too big.' }, 413);
  let body: { action?: unknown; payload?: unknown };
  try {
    body = JSON.parse(text);
  } catch {
    return reply({ error: 'That request couldn’t be read.' }, 400);
  }
  if (typeof body?.action !== 'string' || !ACTIONS.has(body.action)) {
    return reply({ error: 'Unknown request.' }, 400);
  }

  const key = process.env.LEAGUE_DATA_KEY;
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(key ? { Authorization: `Bearer ${key}` } : {}) },
      body: JSON.stringify({ action: body.action, payload: body.payload ?? {} }),
      cache: 'no-store',
    });
    if (!response.ok) throw new Error(`book function status ${response.status}`);
    return reply(await response.json());
  } catch (error) {
    console.error(error);
    return reply({ error: 'The sportsbook didn’t respond. Try again.' }, 502);
  }
}
