/** The deploy that is live right now. Open pages compare it to the one they loaded from. */
export const dynamic = 'force-dynamic';

export function GET() {
  const id = process.env.VERCEL_GIT_COMMIT_SHA ?? process.env.VERCEL_DEPLOYMENT_ID ?? 'local';
  return Response.json({ id }, { headers: { 'Cache-Control': 'no-store' } });
}
