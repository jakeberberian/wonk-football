// Read-only league feed for the website. It uses the service role key that
// Supabase gives every function, so the tables can stay closed to public keys.
// Callers must send a project key; the URL and key live in host settings, not Git.

const BASE = Deno.env.get('SUPABASE_URL')!;
const KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

async function rows(path: string): Promise<Record<string, unknown>[]> {
  const response = await fetch(`${BASE}/rest/v1/${path}`, {
    headers: { apikey: KEY, Authorization: `Bearer ${KEY}` },
  });
  if (!response.ok) throw new Error(`${path.split('?')[0]}: ${response.status}`);
  return await response.json();
}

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
  if (request.method !== 'GET') return json({ error: 'Read only.' }, 405);
  try {
    const [teams, games, trades, info] = await Promise.all([
      rows('teams?select=id,name,manager&order=id'),
      rows('games?select=*&order=week,id'),
      rows('trades?select=*&order=traded_on.desc,id'),
      rows('league_info?select=key,value'),
    ]);
    const label = info.find((row) => row.key === 'updated_label')?.value;
    return json({
      updatedLabel: typeof label === 'string' ? label : '',
      teams,
      games: games.map((g) => ({
        id: g.id,
        week: g.week,
        teamAId: g.team_a,
        teamBId: g.team_b,
        status: g.status,
        scoreA: Number(g.score_a),
        scoreB: Number(g.score_b),
        doneA: g.done_a === null ? null : Number(g.done_a),
        doneB: g.done_b === null ? null : Number(g.done_b),
        slot: g.slot,
      })),
      trades: trades.map((t) => ({ id: t.id, date: t.traded_on, status: t.status, sides: t.sides })),
      outlook: info.find((row) => row.key === 'roster_outlook')?.value,
      liveWeek: info.find((row) => row.key === 'live_week')?.value,
      takes: info.find((row) => row.key === 'trade_takes')?.value,
    });
  } catch (error) {
    console.error(error);
    return json({ error: 'Could not load the league.' }, 500);
  }
});
