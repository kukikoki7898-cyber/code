import balance from '../config/balance.json';
import time from '../config/time.json';
import tools from '../config/tools.json';
import campaign from '../data/campaign.json';
import haessal from '../data/maps/haessal.json';
import type { ToolDef, ToolId } from './types';
import type { MapDef } from './map';

export type Balance = typeof balance;
export type TimeCfg = typeof time;
export const BAL: Balance = balance;
export const TIME: TimeCfg = time;
export const TOOLS: ToolDef[] = tools as ToolDef[];
export const TOOL = Object.fromEntries(TOOLS.map(t => [t.id, t])) as Record<ToolId, ToolDef>;
export const CAMPAIGN = campaign as {
  days: { day: number; weather: string; event?: string }[];
  events: Record<string, { name: string; desc: string }>;
  weather: Record<string, { name: string; icon: string; desc: string }>;
};
export const MAPS: Record<string, MapDef> = { haessal: haessal as unknown as MapDef };
export const CAMPAIGN_DAYS = 20;
