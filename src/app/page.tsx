import { App } from '../components/App';
import { getLeagueData } from '../lib/leagueData';

/** Re-read the league at most once a minute, so new scores need no redeploy. */
export const revalidate = 60;

/**
 * The Odds tab is being rebuilt, so only preview deployments show it.
 * Set SHOW_ODDS to true to put it on the live site.
 */
const SHOW_ODDS = false;

export default async function Page() {
  const showOdds = SHOW_ODDS || process.env.VERCEL_ENV === 'preview';
  return <App data={await getLeagueData()} showOdds={showOdds} />;
}
