// 게이지, 별점, 수입
import type { World } from '../World';
import type { Gauges } from '../types';
import { BAL, TOOL } from '../config';
import { TILE_M } from '../map';

export const GAUGE_NAME: Record<keyof Gauges, string> = { safety: '안전', punctuality: '등교', satisfaction: '주민 만족' };
const OVER_MSG: Record<keyof Gauges, string> = {
  safety: '아찔한 순간이 너무 많았습니다. 학부모들이 등굣길이 무섭다며 학교로 몰려왔습니다.',
  punctuality: '지각생이 쏟아졌습니다. 교장선생님이 교통 대책을 다시 세우라고 하십니다.',
  satisfaction: '학부모 항의가 빗발치듯 들어왔습니다. 구청 민원 게시판이 마비됐습니다.',
};

export function gauge(w: World, key: keyof Gauges, delta: number) {
  if (!delta) return;
  const g = w.st.gauges;
  g[key] = Math.max(0, Math.min(100, g[key] + delta));
  w.emit({ type: 'gauge', gauge: key, delta });
  if (g[key] <= 0 && !w.over) {
    w.over = { gauge: key, msg: OVER_MSG[key] };
    w.st.phase = 'gameover';
    w.emit({ type: 'gameover', gauge: key, msg: OVER_MSG[key] });
  }
}

export function stepScore(w: World, dt: number) {
  // 대로 정체 길이: 교차로 앞 대기열이 10타일을 넘으면 10초마다 민원 -1
  let maxQ = 0;
  for (const sid of w.net.roadSegs.get('daero') ?? []) {
    for (const lid of w.net.segments.get(sid)!.lanes) {
      const e = w.net.edges.get(lid)!;
      if (!e.endJ) continue;
      const list = w.occ.get(lid);
      if (!list?.length) continue;
      let tail = -1;
      let expect = e.len;
      for (let i = list.length - 1; i >= 0; i--) {
        const v = list[i];
        if (v.v > 1.5 || expect - v.s > 9) break;
        tail = v.s - v.len;
        expect = tail;
      }
      if (tail >= 0 || expect < e.len) maxQ = Math.max(maxQ, (e.len - Math.max(0, tail)) / TILE_M);
    }
  }
  w.queueLen = maxQ;
  if (maxQ > BAL.gauges.satisfaction.queueTiles) {
    w.queueTimer += dt;
    if (w.queueTimer >= 10) { w.queueTimer -= 10; gauge(w, 'satisfaction', -BAL.gauges.satisfaction.queuePer10s); }
  }
}

export function endRushScore(w: World) {
  const S = w.stats, G = BAL.gauges;
  const kind = w.rush!.kind;
  // 아직 못 온 학생은 지각
  for (const p of w.peds) {
    if (p.state === 'arrived') continue;
    if (kind === 'AM' && !p.bus) { S.late++; gauge(w, 'punctuality', -G.punctuality.late); }
    else if (p.academy) { S.academyLate++; gauge(w, 'punctuality', -G.punctuality.academyLate); }
  }
  for (const v of w.vehicles) {
    if (v.state === 'parked' || v.state === 'illegalParked') continue;
    w.rushCars++; w.rushDelay += v.delay; S.carsDone++; S.delaySum += v.delay;
  }
  if (kind !== 'VISIT') {
    if (S.rushNearMiss === 0) gauge(w, 'safety', G.safety.cleanRush);
    const lateRate = kind === 'AM' ? S.late / Math.max(1, S.students) : S.academyLate / Math.max(1, S.academyStudents);
    if (lateRate < G.punctuality.goodRate) gauge(w, 'punctuality', G.punctuality.goodBonus);
  }
  const avg = w.rushDelay / Math.max(1, w.rushCars);
  gauge(w, 'satisfaction', -(avg / 30) * G.satisfaction.delayPer30s);
  if (avg < G.satisfaction.goodDelay && kind !== 'VISIT') gauge(w, 'satisfaction', G.satisfaction.goodBonus);
  w.lastRush = { kind, avgDelay: avg, cars: w.rushCars, nearMiss: S.rushNearMiss };
  S.gaugeLog.push({ t: kind === 'AM' ? '등교 후' : kind === 'PM' ? '하교 후' : '방문 후', g: { ...w.st.gauges } });
  w.peds = [];
  w.vehicles = [];
  w.pendingVehicles = [];
}

export interface DayResult {
  stars: number; score: number; lateRate: number; avgDelay: number; nearTotal: number;
  income: { label: string; amount: number }[]; upkeep: { label: string; amount: number }[]; disabled: string[];
}

export function endDay(w: World): DayResult {
  const S = w.stats, st = w.st, G = BAL.gauges;
  gauge(w, 'safety', G.safety.dayEnd);
  // 제한속도를 낮춘 구간마다 민원
  for (const f of st.facilities) {
    if (f.tool !== 'speedLimit') continue;
    const seg = w.net.segments.get(f.params!.seg as string);
    if (seg && Number(f.params!.kmh) < seg.defaultKmh) gauge(w, 'satisfaction', -G.satisfaction.lowLimitPerDay);
  }
  const nearTotal = S.nearMiss.minor + S.nearMiss.danger + S.nearMiss.severe;
  // 별점의 지각률은 등교 기준 (학원 지각은 게이지에서 따로 깎인다)
  const lateRate = S.late / Math.max(1, S.students);
  const avgDelay = S.delaySum / Math.max(1, S.carsDone);
  let stars = 0;
  if (!w.over) {
    stars = 1;
    if (S.nearMiss.severe === 0 && lateRate < BAL.stars.lateRate2) {
      stars = 2;
      if (nearTotal <= BAL.stars.nearMiss3 && avgDelay < BAL.stars.delay3) stars = 3;
    }
  }
  const g = st.gauges;
  let score = g.safety * 0.4 + g.punctuality * 0.3 + g.satisfaction * 0.3;
  if (st.event === 'inspection') score *= 2;
  score = Math.round(score * 10) / 10;
  // 수입
  const income = [{ label: '구청 예산', amount: BAL.dailyIncome }];
  if (stars) income.push({ label: `별점 보너스 (★${stars})`, amount: stars * BAL.starBonus });
  if (w.weekday() === 4) income.push({ label: '금요일 주간 보너스', amount: BAL.fridayBonus });
  for (const i of income) st.budget += i.amount;
  // 유지비 (모자라면 도우미 → 버스 순으로 끈다)
  const disabled: string[] = [];
  let upkeepTotal = w.upkeepTotal();
  while (upkeepTotal > st.budget) {
    const h = st.facilities.findIndex(f => f.tool === 'helper');
    if (h >= 0) { st.facilities.splice(h, 1); disabled.push('교통지도 도우미 1명'); }
    else if (st.extraBuses > 0) { st.extraBuses--; disabled.push('증편 버스 1대'); }
    else break;
    upkeepTotal = w.upkeepTotal();
  }
  const upkeep: { label: string; amount: number }[] = [];
  const byTool = new Map<string, number>();
  for (const f of st.facilities) if (TOOL[f.tool].upkeep) byTool.set(f.tool, (byTool.get(f.tool) ?? 0) + TOOL[f.tool].upkeep);
  if (st.extraBuses) byTool.set('bus', st.extraBuses * TOOL.bus.upkeep);
  for (const [k, a] of byTool) upkeep.push({ label: TOOL[k as keyof typeof TOOL].name, amount: a });
  const spend = Math.min(st.budget, upkeep.reduce((s, u) => s + u.amount, 0));
  st.budget -= spend;
  st.dayScores.push({ day: st.day, stars, score });
  st.totalScore = Math.round((st.totalScore + score) * 10) / 10;
  for (const p of S.nearMissPts) st.riskHistory.push({ x: p.x, y: p.y, w: p.grade === 'severe' ? 3 : p.grade === 'danger' ? 2 : 1 });
  if (st.riskHistory.length > 600) st.riskHistory.splice(0, st.riskHistory.length - 600);
  S.gaugeLog.push({ t: '하루 끝', g: { ...g } });
  return { stars, score, lateRate, avgDelay, nearTotal, income, upkeep, disabled };
}
