import { App } from '../components/App';
import { getLeagueData } from '../lib/leagueData';

/** Re-read the league at most once a minute, so new scores need no redeploy. */
export const revalidate = 60;

/** The Sportsbook tab. Set to false to hide it on the live site (previews always show it). */
const SHOW_ODDS = true;

export default async function Page() {
  const showOdds = SHOW_ODDS || process.env.VERCEL_ENV === 'preview';
  return <App data={await getLeagueData()} showOdds={showOdds} />;
}
