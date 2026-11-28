// localStorage 저장: 자동 슬롯 1개 + 수동 3개. 정비 단계 시작 시점의 GameState(엔티티 제외)만 저장한다.
import { SAVE_VERSION, type GameState } from '../sim/state';

const KEY = 'schoolCommander.v1.';
export interface SaveMeta { savedAt: string; day: number; label: string }
interface SaveFile { saveVersion: number; meta: SaveMeta; state: GameState }

function store(): Storage | null { try { return window.localStorage; } catch { return null; } }

export function writeSave(slot: 'auto' | 1 | 2 | 3, state: GameState, label: string): boolean {
  const s = store();
  if (!s) return false;
  const file: SaveFile = { saveVersion: SAVE_VERSION, meta: { savedAt: new Date().toISOString(), day: state.day, label }, state: JSON.parse(JSON.stringify(state)) };
  try { s.setItem(KEY + slot, JSON.stringify(file)); return true; } catch { return false; }
}

export function readSave(slot: 'auto' | 1 | 2 | 3): GameState | null {
  const s = store();
  if (!s) return null;
  try {
    const raw = s.getItem(KEY + slot);
    if (!raw) return null;
    const f = JSON.parse(raw) as SaveFile;
    if (f.saveVersion !== SAVE_VERSION || !f.state) return null;
    return f.state;
  } catch { return null; }
}

export function saveMeta(slot: 'auto' | 1 | 2 | 3): SaveMeta | null {
  const s = store();
  if (!s) return null;
  try { const raw = s.getItem(KEY + slot); return raw ? (JSON.parse(raw) as SaveFile).meta : null; } catch { return null; }
}

export function readSettings<T extends object>(def: T): T {
  const s = store();
  try { return { ...def, ...JSON.parse(s?.getItem(KEY + 'settings') ?? '{}') }; } catch { return def; }
}
export function writeSettings(v: object) { try { store()?.setItem(KEY + 'settings', JSON.stringify(v)); } catch { /* 저장 못 해도 게임은 된다 */ } }
