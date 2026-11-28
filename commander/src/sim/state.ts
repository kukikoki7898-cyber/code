// 저장되는 게임 상태 (엔티티 제외)
import type { Facility, Gauges, Phase, Schedule, Weather } from './types';
import { BAL } from './config';

export interface GameState {
  saveVersion: number;
  seed: number;
  map: string;
  day: number;
  phase: Phase;
  clock: number;
  weather: Weather;
  event: string | null;
  budget: number;
  gauges: Gauges;
  facilities: Facility[];
  signalGreens: Record<string, number[]>;
  schedule: Schedule;
  extraBuses: number;
  totalScore: number;
  dayScores: { day: number; stars: number; score: number }[];
  endless: boolean;
  endlessUnlocked: boolean;
  nextId: number;
  noiseToday: number;
  riskHistory: { x: number; y: number; w: number }[];
  tutorialSeen: number[];
}

export const SAVE_VERSION = 1;

export function newState(seed: number): GameState {
  return {
    saveVersion: SAVE_VERSION,
    seed,
    map: 'haessal',
    day: 1,
    phase: 'prepAM',
    clock: 450,
    weather: 'clear',
    event: null,
    budget: BAL.startBudget,
    gauges: { safety: BAL.gauges.start, punctuality: BAL.gauges.start, satisfaction: BAL.gauges.start },
    facilities: [],
    signalGreens: {},
    schedule: { g13: BAL.defaultSchoolStart, g46: BAL.defaultSchoolStart, pm12: BAL.pmDismissal.g12, pm34: BAL.pmDismissal.g34, pm56: BAL.pmDismissal.g56 },
    extraBuses: 0,
    totalScore: 0,
    dayScores: [],
    endless: false,
    endlessUnlocked: false,
    nextId: 1,
    noiseToday: 0,
    riskHistory: [],
    tutorialSeen: [],
  };
}
