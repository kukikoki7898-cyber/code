// 단계 전환: 정비 → 등교 러시 → 정비 → 하교 러시 → 결산
import type { World } from './World';
import { TIME, CAMPAIGN_DAYS } from './config';
import { endDay, type DayResult } from './systems/ScoreSystem';

export const WEEKDAYS = ['월', '화', '수', '목', '금'];

export function startPhaseRush(w: World) {
  if (w.st.phase === 'prepAM') w.startRush('AM');
  else if (w.st.phase === 'prepNoon') w.startRush('PM');
}

/** 러시가 끝난 뒤 다음 단계. 결산이면 DayResult 를 돌려준다. */
export function afterRush(w: World): DayResult | null {
  const kind = w.rush?.kind;
  w.rush = null;
  if (w.over) return null;
  if (kind === 'AM') {
    if (w.st.event === 'openClass') { w.startRush('VISIT'); return null; }
    w.st.phase = 'prepNoon';
    w.st.clock = TIME.prepNoonClock;
    return null;
  }
  if (kind === 'VISIT') { w.startRush('PM'); return null; }
  w.st.phase = 'summary';
  const res = endDay(w);
  return res;
}

export function nextDay(w: World) {
  const st = w.st;
  if (st.day === CAMPAIGN_DAYS && !st.endless) { st.phase = 'ending'; st.endlessUnlocked = true; return; }
  st.day++;
  st.noiseToday = 0;
  st.phase = 'prepAM';
  st.clock = TIME.prepAMClock;
  w.stats = w.freshStats();
  w.setupDay();
}

export function startEndless(w: World) {
  w.st.endless = true;
  w.st.day = CAMPAIGN_DAYS;
  w.st.phase = 'summary';
  nextDay(w);
}

export function dayLabel(w: World): string {
  return `${w.st.day}일차(${WEEKDAYS[w.weekday()]})`;
}
