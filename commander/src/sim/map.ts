// 맵 JSON → 타일 격자, 차로 그래프(도로 그래프), 횡단보도 목록
import type { Dir, Pt, Zone, Crosswalk, Facility } from './types';

export const TILE_M = 5; // 타일 1칸 = 5m

export interface RoadDef {
  id: string; name: string; zone: Zone; axis: 'x' | 'y'; band: [number, number]; span: [number, number];
  lanesPerDir: number; schoolZone?: [number, number];
}
export interface JunctionDef { id: string; name: string; rect: [number, number, number, number]; signal: boolean; major: string[] }
export interface MapDef {
  id: string; name: string; w: number; h: number;
  roads: RoadDef[];
  intersections: JunctionDef[];
  crosswalks: { road: string; at: number; signal?: string }[];
  school: { rect: number[]; front: number[][]; back: number[][]; playground: number[] };
  origins: { id: string; name: string; weight: number; tiles: number[][] }[];
  academies: number[][];
  busStop: { road: string; dir: Dir; at: number; tile: number[] };
  driveways: { origin: string; road: string; dir: Dir; at: number }[];
  entries: { id: string; name: string; road: string; dir: Dir }[];
  exits: { id: string; road: string; dir: Dir }[];
  lots: { sprite: string; rect: number[] }[];
  trees: number[][];
}

export type TileKind = 'grass' | 'road' | 'sidewalk' | 'school' | 'gate' | 'lot' | 'yard';

export interface Segment {
  id: string; road: string; name: string; axis: 'x' | 'y'; band: [number, number];
  a: number; b: number; zone: Zone; lanesPerDir: number;
  jLo?: string; jHi?: string; edgeLo: boolean; edgeHi: boolean;
  speedKmh: number; defaultKmh: number;
  oneWay: Dir | null; closed: Dir | null;
  lanes: string[];
  schoolZone?: [number, number];
}

export interface Edge {
  id: string;
  kind: 'lane' | 'conn';
  pts: Pt[];
  cum: number[];        // 누적 길이 (m)
  len: number;          // m
  speed: number;        // 제한속도 m/s
  zone: Zone;
  school: [number, number] | null; // 보호구역 s 범위 (m)
  segId?: string;
  dir?: Dir;
  laneIdx?: number;
  nLanes?: number;
  startJ?: string;
  endJ?: string;
  junction?: string;
  approach?: string;    // 연결로: 들어오는 구간 id
  turn?: 'S' | 'L' | 'R';
  inLane?: string;
  outLane?: string;
  conflicts: string[];
  next: string[];
  disabled: boolean;
  crossings: { s: number; cw: string }[];
  zones: { s0: number; s1: number; cap: number }[];
  entry?: string;
  exit?: string;
}

export interface Junction {
  id: string; name: string; rect: [number, number, number, number];
  major: string[]; baseSignal: boolean;
  inLanes: string[]; outLanes: string[]; conns: string[];
  approaches: string[];  // 들어오는 구간 id 목록
}

export const DIRV: Record<Dir, Pt> = { E: { x: 1, y: 0 }, W: { x: -1, y: 0 }, S: { x: 0, y: 1 }, N: { x: 0, y: -1 } };
export function rightOf(d: Dir): Dir { return d === 'E' ? 'S' : d === 'S' ? 'W' : d === 'W' ? 'N' : 'E'; }
export function opposite(d: Dir): Dir { return d === 'E' ? 'W' : d === 'W' ? 'E' : d === 'N' ? 'S' : 'N'; }
export const kmh = (v: number) => v / 3.6;

export function inRect(x: number, y: number, r: number[]): boolean {
  return x >= r[0] && x < r[0] + r[2] && y >= r[1] && y < r[1] + r[3];
}

export class Network {
  def: MapDef;
  w: number; h: number;
  tiles: TileKind[];
  tileSeg: (string | null)[];
  tileJunction: (string | null)[];
  segments = new Map<string, Segment>();
  junctions = new Map<string, Junction>();
  edges = new Map<string, Edge>();
  crosswalks = new Map<string, Crosswalk>();
  roadSegs = new Map<string, string[]>();

  constructor(def: MapDef) {
    this.def = def;
    this.w = def.w; this.h = def.h;
    const n = def.w * def.h;
    this.tiles = new Array(n).fill('grass');
    this.tileSeg = new Array(n).fill(null);
    this.tileJunction = new Array(n).fill(null);
    this.buildTiles();
    this.buildSegments();
  }

  idx(x: number, y: number) { return y * this.w + x; }
  inside(x: number, y: number) { return x >= 0 && y >= 0 && x < this.w && y < this.h; }
  kind(x: number, y: number): TileKind { return this.inside(x, y) ? this.tiles[this.idx(x, y)] : 'grass'; }
  isRoad(x: number, y: number) { return this.kind(x, y) === 'road'; }
  segAt(x: number, y: number) { return this.inside(x, y) ? this.tileSeg[this.idx(x, y)] : null; }
  junctionAt(x: number, y: number) { return this.inside(x, y) ? this.tileJunction[this.idx(x, y)] : null; }

  private buildTiles() {
    const d = this.def;
    const set = (x: number, y: number, k: TileKind) => { if (this.inside(x, y)) this.tiles[this.idx(x, y)] = k; };
    // 도로
    for (const r of d.roads) {
      for (let t = r.span[0]; t < r.span[1]; t++) for (let b = r.band[0]; b <= r.band[1]; b++) {
        const [x, y] = r.axis === 'x' ? [t, b] : [b, t];
        set(x, y, 'road');
      }
    }
    for (const j of d.intersections) {
      const [x0, y0, w, h] = j.rect;
      for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) {
        set(x, y, 'road');
        this.tileJunction[this.idx(x, y)] = j.id;
      }
    }
    // 보도 (골목은 보도 없음)
    for (const r of d.roads) {
      if (r.zone === 'alley') continue;
      for (let t = r.span[0]; t < r.span[1]; t++) for (const b of [r.band[0] - 1, r.band[1] + 1]) {
        const [x, y] = r.axis === 'x' ? [t, b] : [b, t];
        if (this.inside(x, y) && this.tiles[this.idx(x, y)] === 'grass') set(x, y, 'sidewalk');
      }
    }
    // 학교
    const s = d.school.rect;
    for (let y = s[1]; y < s[1] + s[3]; y++) for (let x = s[0]; x < s[0] + s[2]; x++) if (this.kind(x, y) === 'grass') set(x, y, 'school');
    for (const g of [...d.school.front, ...d.school.back]) set(g[0], g[1], 'gate');
    // 건물 부지
    for (const l of d.lots) {
      if (l.sprite === 'bus_stop' || l.sprite === 'school' || l.sprite === 'playground') continue;
      const [x0, y0, w, h] = l.rect;
      for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) if (this.kind(x, y) === 'grass') set(x, y, 'lot');
    }
  }

  private buildSegments() {
    const d = this.def;
    for (const r of d.roads) {
      const cuts: { lo: number; hi: number; j: string }[] = [];
      for (const j of d.intersections) {
        const [x0, y0, w, h] = j.rect;
        const [blo, bhi, slo, shi] = r.axis === 'x' ? [y0, y0 + h - 1, x0, x0 + w] : [x0, x0 + w - 1, y0, y0 + h];
        if (blo <= r.band[0] && bhi >= r.band[1] && shi > r.span[0] && slo < r.span[1]) cuts.push({ lo: slo, hi: shi, j: j.id });
      }
      cuts.sort((p, q) => p.lo - q.lo);
      const pieces: Segment[] = [];
      let cur = r.span[0];
      let prevJ: string | undefined;
      for (const c of [...cuts, { lo: r.span[1], hi: r.span[1], j: '' }]) {
        if (c.lo > cur) {
          const seg: Segment = {
            id: `${r.id}${pieces.length}`, road: r.id, name: r.name, axis: r.axis, band: r.band,
            a: cur, b: c.lo, zone: r.zone, lanesPerDir: r.lanesPerDir,
            jLo: prevJ, jHi: c.j || undefined,
            edgeLo: !prevJ && cur === 0, edgeHi: !c.j && c.lo === (r.axis === 'x' ? this.w : this.h),
            speedKmh: 0, defaultKmh: 0, oneWay: null, closed: null, lanes: [],
            schoolZone: r.schoolZone,
          };
          pieces.push(seg);
        }
        cur = Math.max(cur, c.hi);
        prevJ = c.j || undefined;
      }
      for (const p of pieces) {
        this.segments.set(p.id, p);
        for (let t = p.a; t < p.b; t++) for (let b = p.band[0]; b <= p.band[1]; b++) {
          const [x, y] = p.axis === 'x' ? [t, b] : [b, t];
          if (this.inside(x, y)) this.tileSeg[this.idx(x, y)] = p.id;
        }
      }
      this.roadSegs.set(r.id, pieces.map(p => p.id));
    }
    for (const j of d.intersections) {
      this.junctions.set(j.id, { id: j.id, name: j.name, rect: j.rect, major: j.major, baseSignal: j.signal, inLanes: [], outLanes: [], conns: [], approaches: [] });
    }
  }

  /** 시설·설정이 바뀔 때마다 차로 그래프를 다시 만든다 (정비 단계에서만). */
  rebuild(opts: { speedKmh: Record<string, number>; defaults: Record<Zone, number>; oneWay: Record<string, Dir>; closed: Record<string, Dir>; facilities: Facility[]; crosswalks: Crosswalk[]; turnKmh: number }) {
    this.edges.clear();
    this.crosswalks.clear();
    for (const c of opts.crosswalks) this.crosswalks.set(c.id, c);
    for (const j of this.junctions.values()) { j.inLanes = []; j.outLanes = []; j.conns = []; j.approaches = []; }
    for (const s of this.segments.values()) {
      s.defaultKmh = opts.defaults[s.zone];
      s.speedKmh = opts.speedKmh[s.id] ?? s.defaultKmh;
      s.oneWay = opts.oneWay[s.id] ?? null;
      s.closed = opts.closed[s.id] ?? null;
      s.lanes = [];
      this.buildLanes(s);
    }
    for (const j of this.junctions.values()) this.buildConnectors(j, opts.turnKmh);
    // 이어지는 차로
    for (const e of this.edges.values()) {
      if (e.kind === 'lane' && e.endJ) {
        const j = this.junctions.get(e.endJ)!;
        e.next = j.conns.filter(c => this.edges.get(c)!.inLane === e.id);
      }
    }
    // 횡단보도 → 차로 위 위치
    for (const cw of this.crosswalks.values()) {
      const seg = this.segments.get(cw.segId);
      if (!seg) continue;
      for (const lid of seg.lanes) {
        const e = this.edges.get(lid)!;
        e.crossings.push({ s: this.sOnLane(e, cw.at + 0.5), cw: cw.id });
      }
    }
    for (const e of this.edges.values()) e.crossings.sort((p, q) => p.s - q.s);
    // 속도 구역 (과속방지턱, 고원식 횡단보도)
    for (const f of opts.facilities) {
      if (f.tool !== 'speedBump' && f.tool !== 'raisedCrosswalk') continue;
      const t = f.tiles[0];
      const segId = this.segAt(t.x, t.y);
      if (!segId) continue;
      const seg = this.segments.get(segId)!;
      const along = (seg.axis === 'x' ? t.x : t.y) + 0.5;
      const half = f.tool === 'speedBump' ? 2.5 : 1.0;
      for (const lid of seg.lanes) {
        const e = this.edges.get(lid)!;
        const s0 = this.sOnLane(e, along - half), s1 = this.sOnLane(e, along + half);
        e.zones.push({ s0: Math.min(s0, s1), s1: Math.max(s0, s1), cap: kmh(20) });
      }
    }
  }

  /** 도로 축 좌표(타일) → 차로 위 s(m) */
  sOnLane(e: Edge, along: number): number {
    const seg = this.segments.get(e.segId!)!;
    const fwd = e.dir === 'E' || e.dir === 'S';
    const v = fwd ? along - seg.a : seg.b - along;
    return Math.max(0, Math.min(e.len, v * TILE_M));
  }

  private buildLanes(s: Segment) {
    const W = s.band[1] - s.band[0] + 1;
    const c = s.band[0] + W / 2;
    const n = s.lanesPerDir;
    const lw = W / (2 * n);
    const dirs: Dir[] = s.axis === 'x' ? ['E', 'W'] : ['S', 'N'];
    for (const d of dirs) {
      if (s.oneWay && s.oneWay !== d) continue;
      for (let i = 0; i < n; i++) {
        let off: number;
        if (s.oneWay) off = s.band[0] + 0.7 * W;
        else {
          // 오른쪽 통행: E는 남쪽(+y), S는 서쪽(-x), W는 북쪽, N은 동쪽
          const sign = d === 'E' || d === 'N' ? 1 : -1;
          off = c + sign * (i + 0.5) * lw;
        }
        const fwd = d === 'E' || d === 'S';
        const p0 = fwd ? s.a : s.b, p1 = fwd ? s.b : s.a;
        const pts = s.axis === 'x' ? [{ x: p0, y: off }, { x: p1, y: off }] : [{ x: off, y: p0 }, { x: off, y: p1 }];
        const id = `${s.id}:${d}${i}`;
        const len = Math.abs(p1 - p0) * TILE_M;
        let school: [number, number] | null = null;
        if (s.zone === 'school' || s.zone === 'alley') school = [0, len];
        else if (s.schoolZone) {
          const [z0, z1] = s.schoolZone;
          const lo = Math.max(s.a, z0), hi = Math.min(s.b, z1);
          if (hi > lo) {
            const sa = fwd ? (lo - s.a) * TILE_M : (s.b - hi) * TILE_M;
            school = [sa, sa + (hi - lo) * TILE_M];
          }
        }
        const e: Edge = {
          id, kind: 'lane', pts, cum: [0, len], len, speed: kmh(s.speedKmh), zone: s.zone, school,
          segId: s.id, dir: d, laneIdx: i, nLanes: s.oneWay ? 1 : n,
          startJ: fwd ? s.jLo : s.jHi, endJ: fwd ? s.jHi : s.jLo,
          conflicts: [], next: [], disabled: s.closed === d, crossings: [], zones: [],
        };
        if ((fwd && s.edgeLo) || (!fwd && s.edgeHi)) e.entry = `${s.road}:${d}`;
        if ((fwd && s.edgeHi) || (!fwd && s.edgeLo)) e.exit = `${s.road}:${d}`;
        this.edges.set(id, e);
        s.lanes.push(id);
        if (e.endJ) this.junctions.get(e.endJ)!.inLanes.push(id);
        if (e.startJ) this.junctions.get(e.startJ)!.outLanes.push(id);
      }
    }
    for (const lid of s.lanes) {
      const e = this.edges.get(lid)!;
      if (e.endJ) { const j = this.junctions.get(e.endJ)!; if (!j.approaches.includes(s.id)) j.approaches.push(s.id); }
    }
  }

  private buildConnectors(j: Junction, turnKmh: number) {
    for (const inId of j.inLanes) {
      const a = this.edges.get(inId)!;
      for (const outId of j.outLanes) {
        const b = this.edges.get(outId)!;
        if (a.segId === b.segId) continue;
        const d1 = a.dir!, d2 = b.dir!;
        if (d2 === opposite(d1)) continue;
        const turn: 'S' | 'L' | 'R' = d1 === d2 ? 'S' : d2 === rightOf(d1) ? 'R' : 'L';
        const n1 = a.nLanes!, n2 = b.nLanes!;
        if (turn === 'S' && Math.min(a.laneIdx!, n2 - 1) !== b.laneIdx) continue;
        if (turn === 'R' && (a.laneIdx !== n1 - 1 || b.laneIdx !== n2 - 1)) continue;
        if (turn === 'L' && (a.laneIdx !== 0 || b.laneIdx !== 0)) continue;
        const P0 = a.pts[a.pts.length - 1], P3 = b.pts[0];
        let pts: Pt[];
        if (turn === 'S') pts = [P0, P3];
        else {
          const horiz = d1 === 'E' || d1 === 'W';
          const Q = horiz ? { x: P3.x, y: P0.y } : { x: P0.x, y: P3.y };
          pts = [];
          for (let i = 0; i <= 8; i++) {
            const t = i / 8, u = 1 - t;
            pts.push({ x: u * u * P0.x + 2 * u * t * Q.x + t * t * P3.x, y: u * u * P0.y + 2 * u * t * Q.y + t * t * P3.y });
          }
        }
        const cum = [0];
        for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y) * TILE_M);
        const len = Math.max(0.5, cum[cum.length - 1]);
        const id = `${j.id}>${inId}>${outId}`;
        const speed = turn === 'S' ? Math.min(a.speed, b.speed) : Math.min(a.speed, b.speed, kmh(turnKmh));
        this.edges.set(id, {
          id, kind: 'conn', pts, cum, len, speed, zone: a.zone, school: null, junction: j.id,
          approach: a.segId, turn, inLane: inId, outLane: outId, conflicts: [], next: [outId],
          disabled: a.disabled || b.disabled, crossings: [], zones: [],
        });
        j.conns.push(id);
      }
    }
    // 충돌 관계
    for (const c1 of j.conns) for (const c2 of j.conns) {
      if (c1 >= c2) continue;
      const e1 = this.edges.get(c1)!, e2 = this.edges.get(c2)!;
      if (e1.inLane === e2.inLane) continue;
      let conflict = e1.outLane === e2.outLane;
      if (!conflict) conflict = polylinesCross(e1.pts, e2.pts);
      if (conflict) { e1.conflicts.push(c2); e2.conflicts.push(c1); }
    }
  }

  /** 차로 위 s(m)의 좌표(타일)와 진행 방향 */
  posAt(e: Edge, s: number): { p: Pt; h: Pt } {
    const cum = e.cum;
    const ss = Math.max(0, Math.min(e.len, s));
    let i = 1;
    while (i < cum.length - 1 && cum[i] < ss) i++;
    const a = e.pts[i - 1], b = e.pts[i];
    const segLen = cum[i] - cum[i - 1] || 1e-6;
    const t = (ss - cum[i - 1]) / segLen;
    const dx = b.x - a.x, dy = b.y - a.y;
    const l = Math.hypot(dx, dy) || 1;
    return { p: { x: a.x + dx * t, y: a.y + dy * t }, h: { x: dx / l, y: dy / l } };
  }

  /** 출발 차로 → 목표 차로 최단 경로 (다익스트라, 차로 id 목록) */
  route(from: string, to: string, cache?: Map<string, string[] | null>): string[] | null {
    const key = from + '|' + to;
    if (cache?.has(key)) return cache.get(key)!;
    const dist = new Map<string, number>();
    const prev = new Map<string, string>();
    const open: [number, string][] = [[0, from]];
    dist.set(from, 0);
    let found = false;
    while (open.length) {
      let bi = 0;
      for (let i = 1; i < open.length; i++) if (open[i][0] < open[bi][0]) bi = i;
      const [d, id] = open.splice(bi, 1)[0];
      if (d > (dist.get(id) ?? Infinity)) continue;
      if (id === to) { found = true; break; }
      const e = this.edges.get(id)!;
      for (const nid of e.next) {
        const ne = this.edges.get(nid)!;
        if (ne.disabled) continue;
        const nd = d + ne.len / Math.max(1, ne.speed) + (ne.kind === 'conn' && ne.turn !== 'S' ? 3 : 0);
        if (nd < (dist.get(nid) ?? Infinity)) { dist.set(nid, nd); prev.set(nid, id); open.push([nd, nid]); }
      }
    }
    let res: string[] | null = null;
    if (found) {
      res = [to];
      let c = to;
      while (c !== from) { c = prev.get(c)!; res.push(c); }
      res.reverse();
    }
    cache?.set(key, res);
    return res;
  }

  lanesOf(road: string, dir: Dir, where: 'entry' | 'exit' | 'any' = 'any'): Edge[] {
    const out: Edge[] = [];
    for (const sid of this.roadSegs.get(road) ?? []) {
      const s = this.segments.get(sid)!;
      for (const lid of s.lanes) {
        const e = this.edges.get(lid)!;
        if (e.dir !== dir || e.disabled) continue;
        if (where === 'entry' && !e.entry) continue;
        if (where === 'exit' && !e.exit) continue;
        out.push(e);
      }
    }
    return out;
  }

  /** 도로 이름과 축 좌표로 그 위치의 구간 */
  segmentAt(road: string, along: number): Segment | null {
    for (const sid of this.roadSegs.get(road) ?? []) {
      const s = this.segments.get(sid)!;
      if (along >= s.a && along < s.b) return s;
    }
    return null;
  }

  /** 구간의 한 줄(횡단보도) 타일과 양쪽 보도 */
  crossLine(seg: Segment, at: number): { tiles: Pt[]; ends: [Pt, Pt] } {
    const tiles: Pt[] = [];
    for (let b = seg.band[0]; b <= seg.band[1]; b++) tiles.push(seg.axis === 'x' ? { x: at, y: b } : { x: b, y: at });
    const ends: [Pt, Pt] = seg.axis === 'x'
      ? [{ x: at, y: seg.band[0] - 1 }, { x: at, y: seg.band[1] + 1 }]
      : [{ x: seg.band[0] - 1, y: at }, { x: seg.band[1] + 1, y: at }];
    return { tiles, ends };
  }
}

function segCross(a: Pt, b: Pt, c: Pt, d: Pt): boolean {
  const o = (p: Pt, q: Pt, r: Pt) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  const d1 = o(c, d, a), d2 = o(c, d, b), d3 = o(a, b, c), d4 = o(a, b, d);
  return ((d1 > 1e-9 && d2 < -1e-9) || (d1 < -1e-9 && d2 > 1e-9)) && ((d3 > 1e-9 && d4 < -1e-9) || (d3 < -1e-9 && d4 > 1e-9));
}
function polylinesCross(p: Pt[], q: Pt[]): boolean {
  for (let i = 1; i < p.length; i++) for (let j = 1; j < q.length; j++) if (segCross(p[i - 1], p[i], q[j - 1], q[j])) return true;
  return false;
}
