// The sportsbook's only door into the database. It forwards one request to the
// book_api() database function, which does all the checking (supabase/book.sql).

const BASE = Deno.env.get('SUPABASE_URL')!;
const KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Robots-Tag': 'noindex',
    },
  });

Deno.serve(async (request: Request) => {
  if (request.method !== 'POST') return json({ error: 'Send a POST.' }, 405);
  try {
    const text = await request.text();
    if (text.length > 100_000) return json({ error: 'That request is too big.' }, 413);
    const { action, payload } = JSON.parse(text);
    if (typeof action !== 'string') return json({ error: 'Unknown request.' }, 400);
    const response = await fetch(`${BASE}/rest/v1/rpc/book_api`, {
      method: 'POST',
      headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action, payload: payload ?? {} }),
    });
    // The response body can echo what was sent, so only the status is logged.
    if (!response.ok) throw new Error(`book_api status ${response.status}`);
    return json(await response.json());
  } catch (error) {
    console.error(error instanceof Error ? error.message : 'book request failed');
    return json({ error: 'The sportsbook had a problem. Try again.' }, 500);
  }
});
