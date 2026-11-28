// 아찔 판정 (충돌 대신): 차량 앞 경로에 들어온 학생을 찾고, 정지거리 안이면 "아찔"
import type { World } from '../World';
import type { Pedestrian, Vehicle } from '../types';
import { BAL } from '../config';
import { TILE_M } from '../map';
import { gauge } from './ScoreSystem';

const KMH = 3.6;

export function reactionTime(w: World): number {
  return BAL.reaction + (w.st.weather === 'fog' ? BAL.fogReaction : 0);
}
export function emergencyDecel(w: World): number {
  return BAL.emergencyDecel * ((BAL.weatherBrake as Record<string, number>)[w.st.weather] ?? 1);
}

/** 차 앞 경로 위 학생: 제약(정지)을 걸고, 처음 보는 학생이면 아찔 판정 */
export function scanPeds(w: World, v: Vehicle, cons: (g: number, vo: number, s0: number) => void) {
  if (!w.pedsOnRoad.size) return;
  const net = w.net;
  const look = Math.min(45, 8 + v.v * 3.5);
  const step = 1.25;
  const samples: { x: number; y: number; hx: number; hy: number; d: number }[] = [];
  let ri = v.ri, s = v.s, d = 0;
  let e = net.edges.get(v.route[ri])!;
  const cand = new Set<Pedestrian>();
  while (d <= look) {
    while (s > e.len) {
      s -= e.len; ri++;
      if (ri >= v.route.length) { d = look + 1; break; }
      e = net.edges.get(v.route[ri])!;
    }
    if (d > look) break;
    const { p, h } = net.posAt(e, s);
    samples.push({ x: p.x, y: p.y, hx: h.x, hy: h.y, d });
    const tx = Math.floor(p.x), ty = Math.floor(p.y);
    for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) {
      const lst = w.pedsOnRoad.get(net.idx(tx + ox, ty + oy));
      if (lst) for (const q of lst) cand.add(q);
    }
    s += step; d += step;
  }
  const alleyAhead = samples.some(sm => sm.d < 20 && w.walk.isAlley(Math.floor(sm.x), Math.floor(sm.y)));
  if (!cand.size) return;
  const react = reactionTime(w);
  const be = emergencyDecel(w);
  for (const p of cand) {
    let best = -1, bestAlong = 1e9;
    for (let i = 0; i < samples.length; i++) {
      const sm = samples[i];
      const along = (p.pos.x - sm.x) * sm.hx + (p.pos.y - sm.y) * sm.hy;
      if (Math.abs(along) < Math.abs(bestAlong)) { bestAlong = along; best = i; }
    }
    if (best < 0 || Math.abs(bestAlong) > 0.2) continue;
    const sm = samples[best];
    const lateral = Math.abs((p.pos.x - sm.x) * sm.hy - (p.pos.y - sm.y) * sm.hx);
    if (lateral > 0.36) continue;
    const g = sm.d + bestAlong * TILE_M;
    if (g < 0.3) continue;
    const need = react + (p.dart ? BAL.dartReaction : 0);
    const noticed = p.roadTime >= need;
    if (!p.seen.includes(v.id)) {
      p.seen.push(v.id);
      const r = noticed ? 0 : Math.max(0.15, need - p.roadTime);
      const stopDist = v.v * r + (v.v * v.v) / (2 * be);
      if (v.v * KMH >= BAL.nearMissKmh[0] && g <= stopDist) { nearMiss(w, v, p); continue; }
    }
    if (noticed || v.v * KMH < BAL.nearMissKmh[0]) cons(g, 0, 1.2);
  }
  // 골목에 사람이 보이면 서행 (15 km/h)
  if (alleyAhead) {
    for (const sm of samples) {
      if (sm.d > 20) break;
      const lst = w.pedsOnRoad.get(net.idx(Math.floor(sm.x), Math.floor(sm.y)));
      if (lst?.length && w.walk.isAlley(Math.floor(sm.x), Math.floor(sm.y))) { cons(Math.max(0, sm.d - 6), 15 / KMH, 0); break; }
    }
  }
}

export function nearMiss(w: World, v: Vehicle, p: Pedestrian) {
  const k = v.v * KMH;
  const [a, b, c] = BAL.nearMissKmh;
  void a;
  const grade: 'minor' | 'danger' | 'severe' = k < b ? 'minor' : k < c ? 'danger' : 'severe';
  v.v = 0;
  v.braking = 1.2;
  p.nearMissT = 2.2;
  w.stats.nearMiss[grade]++;
  w.stats.rushNearMiss++;
  const tile = w.walk.crosswalkTile.get(w.net.idx(Math.floor(p.pos.x), Math.floor(p.pos.y)));
  const cause = p.dart ? '뛰어들기' : p.state === 'jaywalking' ? (tile ? '신호 무시' : '무단횡단') : tile ? '횡단보도' : w.walk.isAlley(Math.floor(p.pos.x), Math.floor(p.pos.y)) ? '골목 보행' : '도로 위 보행';
  w.stats.nearMissPts.push({ x: p.pos.x, y: p.pos.y, grade, t: w.t, clock: w.st.clock, cause });
  const loss = BAL.gauges.safety[grade];
  w.emit({ type: 'nearMiss', x: p.pos.x, y: p.pos.y, grade, id: p.id, msg: `${cause} · ${Math.round(k)} km/h` });
  gauge(w, 'safety', -loss);
}
