/**
 * A made-up league. The app shows it when no data source is configured, so the
 * code can be run and tested without any real names. Scores come from a seeded
 * random generator.
 */
import { Rng } from '../lib/simulator';
import type { Game, LeagueData, TeamInfo } from '../lib/types';

const NAMES = [
  'Gridiron Gnomes',
  'Punt Intended',
  'Waiver Wire Wizards',
  'The Fumbling Otters',
  'Hail Mary Poppins',
  'Fourth and Wrong',
  'Pylon Pirates',
  'Red Zone Raccoons',
  'Bench Press Mob',
  'Two Minute Drill Team',
  'Snap Judgments',
  'Kneel Before Us',
];

const teams: TeamInfo[] = NAMES.map((name, i) => ({
  id: `t${String(i + 1).padStart(2, '0')}`,
  name,
  manager: `Manager ${String.fromCharCode(65 + i)}`,
}));

/** Round-robin pairings by the circle method: 11 rounds, then it repeats. */
function pairings(week: number): Array<[number, number]> {
  const round = (week - 1) % 11;
  const ring = Array.from({ length: 11 }, (_, i) => ((i + round) % 11) + 1);
  const seats = [0, ...ring];
  return Array.from({ length: 6 }, (_, i) => [seats[i], seats[11 - i]]);
}

function schedule(): Game[] {
  const rng = new Rng(7, 'sample-league');
  const skill = teams.map(() => 126 + 9 * rng.normal());
  const score = (i: number) => Math.round((skill[i] + 22 * rng.normal()) * 100) / 100;
  const games: Game[] = [];
  for (let week = 1; week <= 14; week++) {
    pairings(week).forEach(([a, b], k) => {
      const played = week <= 13;
      games.push({
        id: `w${String(week).padStart(2, '0')}-${k + 1}`,
        week,
        teamAId: teams[a].id,
        teamBId: teams[b].id,
        status: played ? 'final' : 'upcoming',
        scoreA: played ? score(a) : 0,
        scoreB: played ? score(b) : 0,
      });
    });
  }
  return games;
}

export const SAMPLE_LEAGUE: LeagueData = {
  updatedLabel: 'Through Week 13',
  teams,
  games: schedule(),
  trades: [
    {
      id: 'sample-1',
      date: '2026-11-12',
      status: 'completed',
      sides: [
        {
          teamId: 't01',
          receives: ['Sample Running Back'],
          grade: 'B+',
          edge: { players: 1.8, picks: -0.5, total: 1.3 },
          players: [{ name: 'Sample Running Back', pos: 'RB', ppg: 13.2, sinceGames: 2, sincePoints: 29.4 }],
          throughWeek: 12,
        },
        {
          teamId: 't02',
          receives: ['Sample Receiver', 'Round 9 pick'],
          grade: 'B-',
          edge: { players: -1.8, picks: 0.5, total: -1.3 },
          players: [{ name: 'Sample Receiver', pos: 'WR', ppg: 11.1, sinceGames: 2, sincePoints: 18.6 }],
          throughWeek: 12,
        },
      ],
    },
  ],
  isSample: true,
};
