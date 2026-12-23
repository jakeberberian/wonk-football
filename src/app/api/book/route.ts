/**
 * Passes sportsbook requests to the `book` function next to the league feed, so
 * the browser never needs its address or key. Nothing is decided here: the
 * database checks every PIN, price, limit and cutoff.
 */
export const dynamic = 'force-dynamic';

const ACTIONS = new Set(['state', 'claim', 'login', 'logout', 'bet', 'parlay', 'post', 'reset', 'admin', 'exposure', 'oddslog', 'betfact', 'cashout', 'cashoutset', 'riskset', 'boostset', 'freeset', 'challenge', 'challengesave', 'visit', 'usage', 'commish', 'roster_get', 'roster_save', 'scoreset', 'closeweek']);
const MAX_BODY = 100_000;

const reply = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  Response.json(body, { status, headers: { 'Cache-Control': 'no-store', ...headers } });

/** The cookie that tells one browser from another for the Usage page. Set by the server so Safari keeps it. */
const VISITOR_COOKIE = 'wonk_vid';
const VISITOR_ID = /^[A-Za-z0-9_-]{8,64}$/;

function visitorId(request: Request, sent: unknown): string {
  const cookie = request.headers.get('cookie')?.split(/;\s*/).find((part) => part.startsWith(`${VISITOR_COOKIE}=`));
  const fromCookie = cookie?.slice(VISITOR_COOKIE.length + 1);
  if (fromCookie && VISITOR_ID.test(fromCookie)) return fromCookie;
  // A browser that cleared its cookie still has its saved id.
  if (typeof sent === 'string' && VISITOR_ID.test(sent)) return sent;
  return crypto.randomUUID().replace(/-/g, '');
}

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
  let sent: unknown = typeof body.payload === 'object' && body.payload !== null ? body.payload : {};
  let cookie: string | undefined;
  if (body.action === 'visit') {
    const given = (sent as { vid?: unknown }).vid;
    const vid = visitorId(request, given);
    sent = { ...(sent as Record<string, unknown>), vid };
    // A year, first party, not readable by scripts.
    cookie = `${VISITOR_COOKIE}=${vid}; Max-Age=31536000; Path=/; SameSite=Lax; HttpOnly${request.url.startsWith('https:') ? '; Secure' : ''}`;
  }
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(key ? { Authorization: `Bearer ${key}` } : {}) },
      body: JSON.stringify({ action: body.action, payload: sent }),
      cache: 'no-store',
    });
    if (!response.ok) throw new Error(`book function status ${response.status}`);
    const result = await response.json();
    if (cookie) return reply({ ...(result as object), vid: (sent as { vid: string }).vid }, 200, { 'Set-Cookie': cookie });
    return reply(result);
  } catch (error) {
    console.error(error);
    return reply({ error: 'The sportsbook didn’t respond. Try again.' }, 502);
  }
}
