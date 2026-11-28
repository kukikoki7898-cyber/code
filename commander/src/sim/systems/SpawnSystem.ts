// 시간대별 학생·차량 생성
import type { World } from '../World';
import type { Edge } from '../map';
import type { Pedestrian, Pt, RushKind, StopPlan, Vehicle, VehicleKind, Dir } from '../types';
import { BAL, TOOL } from '../config';
import { TILE_M } from '../map';

export interface SpawnEv { t: number; kind: 'student' | 'pmStudent' | 'parent' | 'pmParent' | 'visit' | 'through' | 'bus' | 'shuttle'; d: Record<string, any> }

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

export function buildSchedule(w: World, kind: RushKind): SpawnEv[] {
  const r = w.rng, st = w.st, net = w.net;
  const evs: SpawnEv[] = [];
  const mult = w.weekMult();
  const rush = w.rush!;
  const len = (rush.end - rush.start) * rush.secPerMin;
  const T = (min: number) => clamp(w.tOfMin(min), 0, len - 1);
  const weatherP = (BAL.parentWeather as Record<string, number>)[st.weather] ?? 1;
  const busRed = Math.max(0.2, 1 - BAL.busReduction * st.extraBuses);
  const buses = 2 + st.extraBuses;
  const N = Math.round(BAL.students * mult);
  const through = (n: number, peakMin: number) => {
    for (let i = 0; i < n; i++) {
      const t = r.chance(0.5) ? r.range(0, len) : clamp(r.normal(w.tOfMin(peakMin), 12 * rush.secPerMin), 0, len - 1);
      evs.push({ t, kind: 'through', d: {} });
    }
  };
  const origins = net.def.origins;

  if (kind === 'VISIT') {
    for (let i = 0; i < BAL.visitCars; i++) evs.push({ t: r.range(0, len * 0.75), kind: 'visit', d: {} });
    through(Math.round(30 * mult), rush.start + 15);
  } else if (kind === 'AM') {
    const parentShare = Math.min(0.6, BAL.parentShareAM * weatherP * busRed);
    const busKids = Math.min(Math.round(N * 0.25), buses * BAL.busCapacity);
    const busTimes = [...BAL.busTimesAM];
    for (let i = 0; i < st.extraBuses; i++) busTimes.push(472 + i * 8);
    const perBus = Math.ceil(busKids / busTimes.length);
    let left = busKids;
    for (const bt of busTimes) { const k = Math.min(perBus, left); left -= k; evs.push({ t: T(bt), kind: 'bus', d: { kids: k } }); }
    const walkers = N - busKids;
    for (let i = 0; i < walkers; i++) {
      const grade = 1 + Math.floor(r.next() * 6);
      const start = grade <= 3 ? st.schedule.g13 : st.schedule.g46;
      const deadline = start + 20;
      const arrival = clamp(r.normal(start + BAL.amArrivalOffsetMin, BAL.amArrivalSdMin), start - 18, deadline + 2);
      if (r.chance(parentShare)) {
        evs.push({ t: T(arrival - 90 / rush.secPerMin), kind: 'parent', d: { grade, deadline } });
      } else {
        const o = r.weighted(origins);
        const tile = r.pick(o.tiles);
        const fF = w.field('front', 'L')[net.idx(tile[0], tile[1])];
        const fB = w.field('back', 'L')[net.idx(tile[0], tile[1])];
        let dist = Math.min(fF, fB);
        if (!isFinite(dist)) dist = Math.min(w.field('front', 'J')[net.idx(tile[0], tile[1])], w.field('back', 'J')[net.idx(tile[0], tile[1])]);
        const travelMin = (dist * TILE_M) / BAL.walkSpeed / rush.secPerMin;
        evs.push({ t: T(arrival - travelMin * 1.3), kind: 'student', d: { grade, deadline, origin: o.id, tile } });
      }
    }
    through(Math.round(BAL.throughAM * mult), 505);
  } else {
    const sports = st.event === 'sportsDay';
    const parentShare = Math.min(0.6, BAL.parentSharePM * weatherP * (sports ? 3 : 1) * busRed);
    const busKids = Math.min(Math.round(N * 0.25), buses * BAL.busCapacity);
    const dism = (g: number) => sports ? 780 : g <= 2 ? st.schedule.pm12 : g <= 4 ? st.schedule.pm34 : st.schedule.pm56;
    for (let i = 0; i < N; i++) {
      const grade = 1 + Math.floor(r.next() * 6);
      const exitMin = dism(grade) + r.range(0, BAL.pmSpreadMin);
      if (i < busKids) { evs.push({ t: T(exitMin), kind: 'pmStudent', d: { grade, dest: 'bus', deadline: 9999 } }); continue; }
      if (r.chance(parentShare)) { evs.push({ t: T(exitMin - 4 + r.range(0, 6)), kind: 'pmParent', d: { grade } }); continue; }
      if (r.chance(BAL.academyShare)) {
        // 학원까지 걷는 시간 + 여유
        const g = r.pick([...net.def.school.front, ...net.def.school.back]);
        const dist = w.field('acad', 'L')[net.idx(g[0], g[1])];
        const walkMin = isFinite(dist) ? (dist * TILE_M) / BAL.walkSpeed / rush.secPerMin : 30;
        evs.push({ t: T(exitMin), kind: 'pmStudent', d: { grade, dest: 'acad', deadline: exitMin + walkMin * 1.6 + BAL.academyDeadlineMin } });
        continue;
      }
      const o = r.weighted(origins);
      const tile = r.pick(o.tiles);
      evs.push({ t: T(exitMin), kind: 'pmStudent', d: { grade, dest: `o:${tile[0]},${tile[1]}`, deadline: 9999 } });
    }
    const busTimes = [...BAL.busTimesPM];
    for (let i = 0; i < st.extraBuses; i++) busTimes.push(805 + i * 8);
    for (const bt of busTimes) evs.push({ t: T(bt - 2), kind: 'bus', d: { kids: 0 } });
    const shuttles = Math.round(BAL.shuttlesPM * (st.event === 'academyOpen' ? 2 : 1) * mult);
    for (let i = 0; i < shuttles; i++) evs.push({ t: T(r.pick([st.schedule.pm12, st.schedule.pm34, st.schedule.pm56]) - 3 + r.range(0, 8)), kind: 'shuttle', d: {} });
    through(Math.round(BAL.throughPM * mult), 800);
  }
  evs.sort((a, b) => a.t - b.t);
  return evs;
}

export function processSpawns(w: World) {
  // 막혀서 못 들어온 차량부터 다시 시도
  if (w.pendingVehicles.length) {
    const still: Vehicle[] = [];
    for (const v of w.pendingVehicles) { v.delay += 0.1; if (!place(w, v)) still.push(v); }
    w.pendingVehicles = still;
  }
  const q = w.spawnQueue;
  while (w.spawnIdx < q.length && q[w.spawnIdx].t <= w.t) {
    const ev = q[w.spawnIdx++];
    switch (ev.kind) {
      case 'student': spawnStudentAM(w, ev.d); break;
      case 'pmStudent': spawnStudentPM(w, ev.d); break;
      case 'parent': spawnParent(w, 'AM', ev.d); break;
      case 'pmParent': spawnParent(w, 'PM', ev.d); break;
      case 'visit': spawnParent(w, 'VISIT', ev.d); break;
      case 'through': spawnThrough(w); break;
      case 'bus': spawnBus(w, ev.d.kids); break;
      case 'shuttle': spawnParent(w, 'SHUTTLE', ev.d); break;
    }
  }
}

// ───────────────────────── 학생

export function makePed(w: World, tile: Pt, dest: string, grade: number, deadline: number): Pedestrian {
  const r = w.rng;
  const base = (BAL.walkSpeed + r.range(-BAL.walkSpeedJitter, BAL.walkSpeedJitter)) * (w.st.weather === 'rain' ? BAL.rainWalkFactor : 1);
  const runner = r.chance(0.05);
  const p: Pedestrian = {
    id: w.pid++, grade, pos: { x: tile.x + 0.5, y: tile.y + 0.5 }, target: null, tile: { ...tile }, dest,
    jay: false, speed: runner ? BAL.runSpeed : base, baseSpeed: runner ? BAL.runSpeed : base, state: 'walking', deadline,
    academy: dest === 'acad', wait: 0, waitRolled: false, roadTime: 0, dart: false, noCheck: r.chance(BAL.noCheckShare),
    off: { x: r.range(-0.26, 0.26), y: r.range(-0.26, 0.26) }, late: false, seen: [], nearMissT: 0,
  };
  decideJaywalk(w, p);
  w.peds.push(p);
  return p;
}

/** 출발할 때 무단횡단 여부를 정한다 (8장 확률) */
export function decideJaywalk(w: World, p: Pedestrian) {
  const net = w.net;
  const i = net.idx(p.tile.x, p.tile.y);
  const legal = w.field(p.dest, 'L')[i];
  const jay = w.field(p.dest, 'J')[i];
  if (!isFinite(legal)) { p.jay = true; return; }
  if (!(jay < legal - 0.5)) { p.jay = false; return; }
  const J = BAL.jaywalk;
  let prob = J.base;
  if (legal - jay > J.farTiles) prob += J.farCrosswalk;
  if (w.st.clock >= J.lateRiskMin && w.rush?.kind === 'AM') prob += J.lateRisk;
  const cw = firstCrosswalkOnPath(w, p.tile, p.dest);
  if (cw) {
    const c = w.crosswalkById(cw);
    if (c?.carpet) prob *= J.yellowCarpet;
    if (w.helpers.some(h => h.crosswalkId === cw)) prob *= J.helper;
  }
  p.jay = w.rng.chance(prob);
}

function firstCrosswalkOnPath(w: World, start: Pt, dest: string): string | null {
  const f = w.field(dest, 'L');
  let cur = { ...start };
  for (let k = 0; k < 80; k++) {
    const id = w.walk.crosswalkTile.get(w.net.idx(cur.x, cur.y));
    if (id) return id;
    const n = w.walk.nextStep(f, cur.x, cur.y, 'L');
    if (!n) return null;
    cur = n;
  }
  return null;
}

function spawnStudentAM(w: World, d: Record<string, any>) {
  const net = w.net, r = w.rng;
  const tile = { x: d.tile[0], y: d.tile[1] };
  const i = net.idx(tile.x, tile.y);
  const fF = w.field('front', 'L')[i], fB = w.field('back', 'L')[i];
  let dest = fF <= fB ? 'front' : 'back';
  if (isFinite(fF) && isFinite(fB) && Math.abs(fF - fB) < 8 && r.chance(0.15)) dest = dest === 'front' ? 'back' : 'front';
  if (!isFinite(fF) && !isFinite(fB)) dest = w.field('front', 'J')[i] <= w.field('back', 'J')[i] ? 'front' : 'back';
  makePed(w, tile, dest, d.grade, d.deadline).src = 'walk';
  w.stats.students++;
}

function spawnStudentPM(w: World, d: Record<string, any>) {
  const net = w.net, r = w.rng;
  const front = net.def.school.front, back = net.def.school.back;
  // 목적지에 가까운 문으로 나온다
  const f = w.field(d.dest, 'L');
  const vF = Math.min(...front.map(([x, y]) => f[net.idx(x, y)]));
  const vB = Math.min(...back.map(([x, y]) => f[net.idx(x, y)]));
  let gate = vF <= vB ? front : back;
  if (r.chance(0.2)) gate = gate === front ? back : front;
  const g = r.pick(gate);
  const p = makePed(w, { x: g[0], y: g[1] }, d.dest, d.grade, d.deadline);
  if (d.dest === 'bus') p.bus = true;
  if (p.academy) w.stats.academyStudents++;
}

// ───────────────────────── 차량

const VLEN: Record<VehicleKind, number> = { through: 4.5, parent: 4.5, bus: 10, shuttle: 6.5 };

function newVehicle(w: World, kind: VehicleKind, route: string[], s0 = 0): Vehicle {
  const r = w.rng;
  const e = w.net.edges.get(route[0])!;
  const { p, h } = w.net.posAt(e, s0);
  return {
    id: w.vid++, kind, route, ri: 0, edgeId: route[0], s: s0, v: s0 > 0 ? 0 : Math.min(e.speed * 0.8, 6), vDesired: e.speed, state: 'driving',
    delay: 0, stopTimer: 0, speeder: kind === 'through' || kind === 'parent' ? r.chance(BAL.speederShare) : false,
    cameraRoll: r.next(), yieldRoll: r.next(), yellowRun: r.chance(BAL.yellowRunner), braking: 0, stoppedFor: 0,
    len: VLEN[kind], pos: p, heading: h, spawnT: w.t,
  };
}

/** 차로 시작점에 공간이 있으면 넣는다 */
export function place(w: World, v: Vehicle): boolean {
  if (v.s > 0) {
    // 진입로에서 나올 때: 바로 앞에 사람이 있으면 기다린다
    const e = w.net.edges.get(v.edgeId)!;
    for (const ds of [0, 2.5, 5, 7.5]) {
      const { p } = w.net.posAt(e, v.s + ds);
      for (const [dx, dy] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1]]) if (w.pedsOnRoad.has(w.net.idx(Math.floor(p.x) + dx, Math.floor(p.y) + dy))) return false;
    }
    if (e.crossings.some(c => Math.abs(c.s - v.s) < 6 && ((w.waitingAt.get(c.cw) ?? 0) + (w.crossingOn.get(c.cw) ?? 0)) > 0)) return false;
  }
  for (const o of w.vehicles) {
    if (o.edgeId !== v.edgeId || o.state === 'parked') continue;
    if (o.s - o.len < v.s + 3 && o.s > v.s - v.len - 6) return false;
  }
  w.vehicles.push(v);
  return true;
}
function placeOrQueue(w: World, v: Vehicle) { if (!place(w, v)) w.pendingVehicles.push(v); }

function shuffle<T>(w: World, a: T[]): T[] {
  const b = [...a];
  for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(w.rng.next() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; }
  return b;
}

function entryLanes(w: World, id: string): Edge[] {
  const e = w.net.def.entries.find(x => x.id === id)!;
  return w.net.lanesOf(e.road, e.dir, 'entry');
}
function exitLanes(w: World, id?: string): Edge[] {
  const ex = id ? w.net.def.exits.filter(x => x.id === id) : w.net.def.exits;
  return ex.flatMap(x => w.net.lanesOf(x.road, x.dir, 'exit'));
}

function routeVia(w: World, starts: Edge[], via: Edge[], exits: Edge[]): string[] | null {
  const net = w.net, cache = w.routeCache;
  for (const s of shuffle(w, starts)) {
    for (const v of shuffle(w, via)) {
      const r1 = s.id === v.id ? [s.id] : net.route(s.id, v.id, cache);
      if (!r1) continue;
      for (const x of shuffle(w, exits)) {
        if (x.id === v.id) return r1;
        const r2 = net.route(v.id, x.id, cache);
        if (r2) return [...r1, ...r2.slice(1)];
      }
    }
  }
  return null;
}

const OD_DAERO: [string, string, number][] = [['W', 'E', 40], ['E', 'W', 40], ['W', 'S', 5], ['E', 'SW', 5], ['S', 'E', 5], ['SW', 'W', 5]];

function spawnThrough(w: World) {
  const r = w.rng, sh = BAL.throughShare;
  const x = r.next();
  let route: string[] | null = null;
  if (x < sh.daero) {
    const od = r.weighted(OD_DAERO.map(([a, b, weight]) => ({ a, b, weight })));
    route = routeVia(w, entryLanes(w, od.a), entryLanes(w, od.a), exitLanes(w, od.b));
  } else {
    const road = x < sh.daero + sh.school ? 'school' : 'alley';
    const via = w.net.roadSegs.get(road)!.flatMap(sid => w.net.segments.get(sid)!.lanes).map(id => w.net.edges.get(id)!).filter(e => !e.disabled);
    const ids = ['W', 'E', 'SW', 'S'];
    for (let k = 0; k < 4 && !route; k++) {
      const a = r.pick(ids);
      route = routeVia(w, entryLanes(w, a), via, exitLanes(w).filter(e => !entryLanes(w, a).some(s => s.segId === e.segId)));
    }
  }
  if (!route) return;
  placeOrQueue(w, newVehicle(w, 'through', route));
}

function spawnBus(w: World, kids: number) {
  const bs = w.net.def.busStop;
  const stop = w.laneAt(bs.road, bs.dir as Dir, bs.at);
  if (!stop) return;
  const route = routeVia(w, entryLanes(w, 'S'), [stop.edge], exitLanes(w, 'E')) ?? routeVia(w, entryLanes(w, 'S'), [stop.edge], exitLanes(w));
  if (!route) return;
  const v = newVehicle(w, 'bus', route);
  v.stop = { edge: stop.edge.id, s: stop.s, kind: 'bus', dwell: BAL.busDwell };
  v.pickups = kids; // 등교: 내릴 학생 수
  placeOrQueue(w, v);
}

/** 학부모 차, 하교 픽업, 공개수업 방문, 학원 셔틀 */
function spawnParent(w: World, mode: 'AM' | 'PM' | 'VISIT' | 'SHUTTLE', d: Record<string, any>) {
  const r = w.rng, net = w.net;
  const gate: 'front' | 'back' = mode === 'VISIT' || mode === 'SHUTTLE' ? 'front' : r.chance(0.8) ? 'front' : 'back';
  // 출발지: 아파트 진입로 또는 맵 가장자리
  let starts: Edge[] = [];
  let s0 = 0;
  let west = true;
  if (mode === 'SHUTTLE') {
    const dw = net.def.driveways.find(x => x.origin === 'academy')!;
    const l = w.laneAt(dw.road, dw.dir as Dir, dw.at);
    if (l && r.chance(0.6)) { starts = [l.edge]; s0 = l.s; } else starts = entryLanes(w, 'E');
    west = false;
  } else if (r.chance(0.6)) {
    const dws = net.def.driveways.filter(x => x.origin !== 'academy');
    const dw = r.pick(dws);
    const l = w.laneAt(dw.road, dw.dir as Dir, dw.at);
    if (l && !l.edge.disabled) { starts = [l.edge]; s0 = l.s; west = dw.road === 'west'; }
  }
  if (!starts.length) {
    const ent = r.pick(['W', 'E', 'SW', 'S']);
    starts = entryLanes(w, ent);
    west = ent === 'W' || ent === 'SW';
  }
  // 정차 계획
  const gateTile = gate === 'front' ? net.def.school.front[0] : net.def.school.back[0];
  let plan: StopPlan | null = null;
  const dwell = mode === 'VISIT' ? r.range(BAL.visitDwell[0], BAL.visitDwell[1]) : mode === 'SHUTTLE' ? BAL.shuttleDwell : BAL.parentDwell;
  const zones = w.dropZones.filter(z => !net.edges.get(z.lane)!.disabled);
  if (zones.length && !r.chance(BAL.illegalWithZone)) {
    zones.sort((a, b) => Math.hypot(a.curb.x - gateTile[0], a.curb.y - gateTile[1]) - Math.hypot(b.curb.x - gateTile[0], b.curb.y - gateTile[1]));
    const z = zones[0];
    plan = { edge: z.lane, s: z.slots[z.slots.length - 1], kind: 'drop', dropZoneId: z.id, dwell };
  }
  if (!plan) {
    const road = gate === 'front' ? 'school' : 'alley';
    const along = gateTile[0];
    const prefer: Dir = west ? 'E' : 'W';
    let l = w.laneAt(road, prefer, along);
    if (!l || l.edge.disabled) l = w.laneAt(road, prefer === 'E' ? 'W' : 'E', along);
    if (!l || l.edge.disabled) return;
    plan = { edge: l.edge.id, s: l.s + r.range(-4, 4), kind: 'gate', dwell };
  }
  const via = net.edges.get(plan.edge)!;
  const route = routeVia(w, starts, [via], exitLanes(w));
  if (!route) return;
  const v = newVehicle(w, mode === 'SHUTTLE' ? 'shuttle' : 'parent', route, s0);
  v.stop = plan;
  if (mode === 'AM') v.child = { grade: d.grade, dest: gate, deadline: d.deadline };
  if (mode === 'AM') w.stats.students++;
  placeOrQueue(w, v);
}

export function spawnChildFromCar(w: World, v: Vehicle, ahead = 0) {
  if (!v.child) return;
  const c = v.child;
  v.child = null;
  const net = w.net;
  // 차의 오른쪽(보도 쪽) 칸
  const right = { x: -v.heading.y, y: v.heading.x };
  const base = { x: v.pos.x + v.heading.x * ahead, y: v.pos.y + v.heading.y * ahead };
  let tile: Pt | null = null;
  for (const k of [0.8, 1.3, 0]) {
    const tx = Math.floor(base.x + right.x * k), ty = Math.floor(base.y + right.y * k);
    if (w.walk.standable(tx, ty, 'L')) { tile = { x: tx, y: ty }; break; }
  }
  if (!tile) {
    const tx = Math.floor(base.x), ty = Math.floor(base.y);
    for (const [dx, dy] of [[0, 1], [0, -1], [1, 0], [-1, 0], [0, 2], [0, -2]]) if (w.walk.standable(tx + dx, ty + dy, 'L')) { tile = { x: tx + dx, y: ty + dy }; break; }
  }
  if (!tile) return;
  const p = makePed(w, tile, c.dest, c.grade, c.deadline);
  p.src = 'car';
  p.pos = { x: v.pos.x + right.x * 0.45, y: v.pos.y + right.y * 0.45 };
  void net; void TOOL;
}
