import { App } from '../components/App';
import { getLeagueData } from '../lib/leagueData';

/** Re-read the league at most once a minute, so new scores need no redeploy. */
export const revalidate = 60;

export default async function Page() {
  return <App data={await getLeagueData()} />;
}
