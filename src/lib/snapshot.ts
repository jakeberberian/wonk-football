import type { OfficialSlots } from './bracketShape';
import { simulateSeason, type ModelSettings, type ResolvedGame, type SimulationResult } from './simulator';
import type { BaselineTeam, RosterOutlook } from './types';

export interface SimulationInput {
  /** Identifies the scenario, so the screen knows whether odds are current. */
  key: string;
  teams: BaselineTeam[];
  games: ResolvedGame[];
  official: OfficialSlots;
  settings: ModelSettings;
  outlook?: RosterOutlook;
}

export interface Snapshot {
  key: string;
  simulation: SimulationResult;
}

export interface SimulationRequest {
  requestId: number;
  input: SimulationInput;
}

export interface SimulationResponse {
  requestId: number;
  snapshot: Snapshot;
}

export function computeSnapshot({ key, teams, games, official, settings, outlook }: SimulationInput): Snapshot {
  return { key, simulation: simulateSeason(teams, games, settings, { official, outlook }) };
}
