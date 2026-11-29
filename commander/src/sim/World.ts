// 시뮬레이션 전체 상태 + step(dt). Phaser 를 쓰지 않는다.
import { Network, TILE_M, inRect, type Edge, type Segment } from './map';
import { WalkGrid, type WalkMode } from './walk';
import { Rng, hashSeed } from './rng';
import { BAL, MAPS, TIME, TOOL, CAMPAIGN, CAMPAIGN_DAYS } from './config';
import { newState, type GameState } from './state';
import type {
  Crosswalk, DayStats, Dir, Facility, Helper, Pedestrian, Pt, RushKind, SignalController, Vehicle, ToolId, Gauges,
} from './types';
import type { Command } from './commands';
import { applyCommand } from './commands';
import { buildSignals, stepSignals, stepHelpers } from './systems/SignalSystem';
import { buildSchedule, processSpawns, type SpawnEv } from './systems/SpawnSystem';
import { stepVehicles } from './systems/MovementSystem';
import { stepPeds } from './systems/PedSystem';
import { stepParking } from './systems/ParkingSystem';
import { stepScore, endRushScore, gauge } from './systems/ScoreSystem';
import { applyDayConditions } from './systems/EventSystem';

export interface SimEvent {
  type: 'nearMiss' | 'late' | 'toast' | 'gameover' | 'illegal' | 'tow' | 'arrive' | 'rushEnd' | 'gauge';
  x?: number; y?: number; grade?: 'minor' | 'danger' | 'severe'; msg?: string; id?: number; gauge?: keyof Gauges; delta?: number;
}

export interface DropZone {
  id: string; lane: string; slots: number[]; occ: (number | null)[]; tiles: Pt[]; curb: Pt;
}

export interface RushInfo { kind: RushKind; start: number; end: number; secPerMin: number }

export class World {
  st: GameState;
  net: Network;
  walk: WalkGrid;
  rng: Rng;
  vehicles: Vehicle[] = [];
  peds: Pedestrian[] = [];
  signals: SignalController[] = [];
  helpers: Helper[] = [];
  dropZones: DropZone[] = [];
  crosswalkList: Crosswalk[] = [];
  stats: DayStats;
  rush: RushInfo | null = null;
  t = 0;
  tick = 0;
  spawnQueue: SpawnEv[] = [];
  spawnIdx = 0;
  pendingVehicles: Vehicle[] = [];
  commands: Command[] = [];
  cmdLog: { tick: number; cmd: Command }[] = [];
  events: SimEvent[] = [];
  routeCache = new Map<string, string[] | null>();
  occ = new Map<string, Vehicle[]>();
  commits = new Map<string, Map<number, string>>();
  pedsOnRoad = new Map<number, Pedestrian[]>();
  waitingAt = new Map<string, number>();
  waitMaxAt = new Map<string, number>();
  crossingOn = new Map<string, number>();
  laneCaps = new Map<string, { s0: number; s1: number; cap: number }[]>();
  queueTimer = 0;
  rushCars = 0;
  queueLen = 0;
  lastRush: { kind: RushKind; avgDelay: number; cars: number; nearMiss: number } | null = null;
  rushDelay = 0;
  heat: Float32Array;
  destSets = new Map<string, Set<number>>();
  towCooldown = 0;
  vid = 1;
  pid = 1;
  over: { gauge: keyof Gauges; msg: string } | null = null;
  rushDone = false;
  unlocked: Set<ToolId> = new Set();

  constructor(state?: GameState) {
    this.st = state ?? newState(Date.now() % 1_000_000);
    this.net = new Network(MAPS[this.st.map]);
    this.walk = new WalkGrid(this.net);
    this.rng = new Rng(this.st.seed);
    this.stats = this.freshStats();
    this.heat = new Float32Array(this.net.w * this.net.h);
    this.setupDay();
  }

  // ───────────────────────── 하루 준비
  weekIndex(): number { return Math.floor((this.st.day - 1) / 5); }
  weekday(): number { return (this.st.day - 1) % 5; } // 0=월 … 4=금
  weekMult(): number {
    const w = this.weekIndex();
    if (w < BAL.weekMultiplier.length) return BAL.weekMultiplier[w];
    const last = BAL.weekMultiplier[BAL.weekMultiplier.length - 1];
    return last * Math.pow(1 + BAL.endlessWeeklyGrowth, w - BAL.weekMultiplier.length + 1);
  }

  setupDay() {
    applyDayConditions(this);
    this.unlocked = new Set(Object.values(TOOL).filter(t => t.unlock <= this.st.day || this.st.endless).map(t => t.id));
    this.rebuild();
  }

  dayPlan(day: number): { weather: string; event?: string } {
    if (day <= CAMPAIGN_DAYS && !this.st.endless) return CAMPAIGN.days[day - 1];
    const r = new Rng(hashSeed(this.st.seed, day, 77));
    const weathers = ['clear', 'clear', 'clear', 'clear', 'rain', 'rain', 'snow', 'fog'];
    const events = [undefined, undefined, undefined, 'roadwork', 'openClass', 'academyOpen', 'sportsDay'];
    return { weather: r.pick(weathers), event: r.pick(events) };
  }

  freshStats(): DayStats {
    return {
      nearMiss: { minor: 0, danger: 0, severe: 0 }, nearMissPts: [], students: 0, arrived: 0, late: 0, academyLate: 0,
      academyStudents: 0, carsDone: 0, delaySum: 0, speeding: 0, turnedAway: 0, illegal: 0, tows: 0, jaywalks: 0,
      rushNearMiss: 0, gaugeStart: { ...this.st.gauges }, gaugeLog: [{ t: '시작', g: { ...this.st.gauges } }], income: [], walkHeat: {},
    };
  }

  // ───────────────────────── 시설 → 네트워크
  crosswalkById(id: string) { return this.crosswalkList.find(c => c.id === id); }

  rebuild() {
    const net = this.net, st = this.st;
    const cws: Crosswalk[] = [];
    net.def.crosswalks.forEach((c, i) => {
      const seg = net.segmentAt(c.road, c.at);
      if (!seg) return;
      const { tiles, ends } = net.crossLine(seg, c.at);
      cws.push({ id: `cw${i}`, road: c.road, segId: seg.id, axis: seg.axis, at: c.at, tiles, ends, signalId: c.signal ? `sig-${c.signal}` : undefined, base: true });
    });
    for (const f of st.facilities) {
      if (f.tool === 'crosswalk' || f.tool === 'raisedCrosswalk') {
        const t = f.tiles[0];
        const segId = net.segAt(t.x, t.y);
        if (!segId) continue;
        const seg = net.segments.get(segId)!;
        const at = seg.axis === 'x' ? t.x : t.y;
        const existing = cws.find(c => c.segId === seg.id && c.at === at);
        if (existing) { if (f.tool === 'raisedCrosswalk') existing.raised = true; continue; }
        const { tiles, ends } = net.crossLine(seg, at);
        cws.push({ id: f.id, road: seg.road, segId: seg.id, axis: seg.axis, at, tiles, ends, raised: f.tool === 'raisedCrosswalk', facilityId: f.id });
      }
    }
    for (const f of st.facilities) {
      const cw = f.params?.cw ? cws.find(c => c.id === f.params!.cw) : undefined;
      if (f.tool === 'yellowCarpet' && cw) cw.carpet = true;
      if (f.tool === 'crosswalkSignal' && cw) cw.signalId = `sig-${f.id}`;
    }
    this.crosswalkList = cws;

    const speedKmh: Record<string, number> = {};
    const oneWay: Record<string, Dir> = {};
    for (const f of st.facilities) {
      if (f.tool === 'speedLimit') speedKmh[f.params!.seg as string] = Number(f.params!.kmh);
      if (f.tool === 'oneWay') oneWay[f.params!.seg as string] = f.params!.dir as Dir;
    }
    const closed: Record<string, Dir> = {};
    if (st.event === 'roadwork') closed['school0'] = 'W';
    net.rebuild({ speedKmh, defaults: BAL.speedLimit as Record<'arterial' | 'school' | 'alley' | 'local', number>, oneWay, closed, facilities: st.facilities, crosswalks: cws, turnKmh: BAL.turnSpeedKmh });
    this.walk.reset(cws, st.facilities.filter(f => f.tool === 'fence').flatMap(f => f.tiles));
    this.routeCache.clear();

    // 드롭존
    this.dropZones = [];
    for (const f of st.facilities) {
      if (f.tool !== 'dropZone') continue;
      const lane = net.edges.get(f.params!.lane as string);
      if (!lane) continue;
      const seg = net.segments.get(lane.segId!)!;
      const slots = f.tiles.map(t => net.sOnLane(lane, (seg.axis === 'x' ? t.x : t.y) + 0.5)).sort((a, b) => a - b);
      const curb = f.tiles[1];
      this.dropZones.push({ id: f.id, lane: lane.id, slots, occ: slots.map(() => null), tiles: f.tiles, curb });
    }
    // 도우미
    this.helpers = st.facilities.filter(f => f.tool === 'helper').map(f => ({ id: f.id, crosswalkId: f.params!.cw as string, state: 'hold' as const, timer: 0 }));
    this.signals = buildSignals(this);
  }

  // ───────────────────────── 조회 도우미
  segOfTile(x: number, y: number): Segment | null {
    const id = this.net.segAt(x, y);
    return id ? this.net.segments.get(id)! : null;
  }

  laneAt(road: string, dir: Dir, along: number): { edge: Edge; s: number } | null {
    const seg = this.net.segmentAt(road, along);
    if (!seg) return null;
    for (const lid of seg.lanes) {
      const e = this.net.edges.get(lid)!;
      if (e.dir === dir) return { edge: e, s: this.net.sOnLane(e, along + 0.5) };
    }
    return null;
  }

  /** 타일을 지나는 차로 (2칸 도로는 칸마다 한 차로) */
  laneOfTile(x: number, y: number): Edge | null {
    const seg = this.segOfTile(x, y);
    if (!seg) return null;
    let best: Edge | null = null, bd = Infinity;
    for (const lid of seg.lanes) {
      const e = this.net.edges.get(lid)!;
      const off = seg.axis === 'x' ? e.pts[0].y : e.pts[0].x;
      const c = (seg.axis === 'x' ? y : x) + 0.5;
      const d = Math.abs(off - c);
      if (d < bd) { bd = d; best = e; }
    }
    return best;
  }

  fieldDests(key: string): Pt[] {
    const d = this.net.def;
    if (key === 'front') return d.school.front.map(([x, y]) => ({ x, y }));
    if (key === 'back') return d.school.back.map(([x, y]) => ({ x, y }));
    if (key === 'bus') return [{ x: d.busStop.tile[0], y: d.busStop.tile[1] }];
    if (key === 'acad') return d.academies.map(([x, y]) => ({ x, y }));
    const m = /^o:(\d+),(\d+)$/.exec(key)!;
    return [{ x: +m[1], y: +m[2] }];
  }

  field(key: string, mode: WalkMode) { return this.walk.field(key, this.fieldDests(key), mode); }

  secPerMin(): number { return this.rush?.secPerMin ?? 4; }
  clockAt(t: number) { return this.rush ? this.rush.start + t / this.rush.secPerMin : this.st.clock; }
  tOfMin(min: number) { return this.rush ? (min - this.rush.start) * this.rush.secPerMin : 0; }

  emit(e: SimEvent) { this.events.push(e); if (this.events.length > 400) this.events.splice(0, 100); }

  facilityCost(tool: ToolId, tiles = 1) { return TOOL[tool].cost * Math.max(1, tiles); }
  newId(prefix: string) { return `${prefix}${this.st.nextId++}`; }

  upkeepTotal(): number {
    let u = 0;
    for (const f of this.st.facilities) u += TOOL[f.tool].upkeep;
    u += this.st.extraBuses * TOOL.bus.upkeep;
    return u;
  }

  // ───────────────────────── 명령
  exec(cmd: Command): { ok: boolean; msg?: string } {
    const res = applyCommand(this, cmd);
    if (res.ok) this.cmdLog.push({ tick: this.tick, cmd });
    return res;
  }
  enqueue(cmd: Command) { this.commands.push(cmd); }

  // ───────────────────────── 러시
  startRush(kind: RushKind) {
    const cfg = kind === 'AM' ? TIME.rushAM : kind === 'PM' ? TIME.rushPM : TIME.rushVisit;
    this.rush = { kind, start: cfg.startMin, end: cfg.endMin, secPerMin: cfg.realSecPerGameMin };
    this.st.phase = kind === 'AM' ? 'rushAM' : kind === 'PM' ? 'rushPM' : 'rushVisit';
    this.st.clock = cfg.startMin;
    this.rng = new Rng(hashSeed(this.st.seed, this.st.day, kind === 'AM' ? 1 : kind === 'PM' ? 2 : 3));
    this.t = 0; this.tick = 0;
    this.vehicles = []; this.peds = []; this.pendingVehicles = [];
    this.commits.clear();
    this.queueTimer = 0; this.towCooldown = 0; this.rushCars = 0; this.rushDelay = 0;
    this.stats.rushNearMiss = 0;
    this.rushDone = false;
    for (const dz of this.dropZones) dz.occ = dz.occ.map(() => null);
    for (const s of this.signals) { s.current = 0; s.elapsed = 0; s.state = 'green'; s.pendingAdvance = false; }
    for (const h of this.helpers) { h.state = 'hold'; h.timer = 0; }
    if (kind === 'AM' && Math.abs(this.st.schedule.g13 - this.st.schedule.g46) > BAL.staggerPenaltyGapMin) {
      gauge(this, 'satisfaction', -BAL.gauges.satisfaction.stagger);
    }
    this.spawnQueue = buildSchedule(this, kind);
    this.spawnIdx = 0;
  }

  step(dt: number) {
    if (!this.rush || this.over || this.rushDone) return;
    // 명령은 다음 틱 시작에 적용
    const cmds = this.commands.splice(0);
    for (const c of cmds) this.exec(c);
    this.towCooldown = Math.max(0, this.towCooldown - dt);
    // Spawn → Signal → Movement → Parking → Conflict(이동 안에서) → Event → Score
    processSpawns(this);
    stepSignals(this, dt);
    stepHelpers(this, dt);
    stepVehicles(this, dt);
    stepParking(this, dt);
    stepPeds(this, dt);
    stepScore(this, dt);
    this.t += dt;
    this.tick++;
    this.st.clock = this.clockAt(this.t);
    if (this.st.clock >= this.rush.end && !this.over) {
      endRushScore(this);
      this.rushDone = true;
      this.emit({ type: 'rushEnd' });
    }
  }
}

export { TILE_M, inRect };
