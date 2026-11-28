// 보행 그래프: 타일 격자 위 거리장(distance field). 학생은 값이 작아지는 쪽으로 걷는다.
import type { Network } from './map';
import type { Pt } from './types';

export type WalkMode = 'L' | 'J'; // L: 횡단보도로만, J: 무단횡단 허용

export class WalkGrid {
  net: Network;
  crosswalkTile = new Map<number, string>(); // 타일 → 횡단보도 id
  fence = new Set<number>();
  private fields = new Map<string, Float32Array>();

  constructor(net: Network) { this.net = net; }

  reset(crosswalks: { id: string; tiles: Pt[] }[], fences: Pt[]) {
    this.crosswalkTile.clear();
    for (const c of crosswalks) for (const t of c.tiles) this.crosswalkTile.set(this.net.idx(t.x, t.y), c.id);
    this.fence.clear();
    for (const f of fences) this.fence.add(this.net.idx(f.x, f.y));
    this.fields.clear();
  }

  isAlley(x: number, y: number) {
    const sid = this.net.segAt(x, y);
    return !!sid && this.net.segments.get(sid)!.zone === 'alley';
  }

  /** 차가 다니는 곳인가 (골목 일방통행이면 보행로가 남는다) */
  onCarway(x: number, y: number): boolean {
    return this.net.isRoad(x, y);
  }

  /** 걸을 수 있는 칸에 들어갈 때 드는 비용 (못 들어가면 Infinity) */
  cost(fromX: number, fromY: number, x: number, y: number, mode: WalkMode): number {
    const net = this.net;
    if (!net.inside(x, y)) return Infinity;
    const k = net.kind(x, y);
    if (k === 'sidewalk' || k === 'gate') return 1;
    if (k !== 'road') return Infinity;
    const i = net.idx(x, y);
    if (this.crosswalkTile.has(i)) {
      // 횡단보도는 가로지르는 방향으로만 (보도→횡단보도, 횡단보도→횡단보도)
      return 1;
    }
    if (this.isAlley(x, y)) return 1.25;
    if (mode === 'L') return Infinity;
    const fromRoad = net.isRoad(fromX, fromY) && !this.crosswalkTile.has(net.idx(fromX, fromY)) && !this.isAlley(fromX, fromY);
    if (!fromRoad && this.fence.has(net.idx(fromX, fromY))) return Infinity;
    return 3;
  }

  field(key: string, dests: Pt[], mode: WalkMode): Float32Array {
    const fk = key + '/' + mode;
    const hit = this.fields.get(fk);
    if (hit) return hit;
    const net = this.net;
    const n = net.w * net.h;
    const dist = new Float32Array(n).fill(Infinity);
    // 간단한 버킷 없는 다익스트라 (칸 1200개라 충분하다)
    const heap: [number, number][] = [];
    const push = (d: number, i: number) => {
      heap.push([d, i]);
      let c = heap.length - 1;
      while (c > 0) { const p = (c - 1) >> 1; if (heap[p][0] <= heap[c][0]) break; [heap[p], heap[c]] = [heap[c], heap[p]]; c = p; }
    };
    const pop = (): [number, number] => {
      const top = heap[0];
      const last = heap.pop()!;
      if (heap.length) {
        heap[0] = last;
        let c = 0;
        for (;;) {
          const l = c * 2 + 1, r = l + 1;
          let m = c;
          if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
          if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
          if (m === c) break;
          [heap[m], heap[c]] = [heap[c], heap[m]]; c = m;
        }
      }
      return top;
    };
    for (const d of dests) { const i = net.idx(d.x, d.y); dist[i] = 0; push(0, i); }
    const N = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    while (heap.length) {
      const [d, i] = pop();
      if (d > dist[i]) continue;
      const vx = i % net.w, vy = (i / net.w) | 0;
      for (const [dx, dy] of N) {
        const ux = vx + dx, uy = vy + dy;
        if (!net.inside(ux, uy) || !this.standable(ux, uy, mode)) continue;
        const ui = net.idx(ux, uy);
        const c = this.cost(ux, uy, vx, vy, mode);
        if (c === Infinity) continue;
        const nd = d + c;
        if (nd < dist[ui]) { dist[ui] = nd; push(nd, ui); }
      }
    }
    this.fields.set(fk, dist);
    return dist;
  }

  standable(x: number, y: number, mode: WalkMode): boolean {
    const k = this.net.kind(x, y);
    if (k === 'sidewalk' || k === 'gate') return true;
    if (k !== 'road') return false;
    if (mode === 'J') return true;
    return this.crosswalkTile.has(this.net.idx(x, y)) || this.isAlley(x, y);
  }

  /** 다음 칸 고르기 */
  nextStep(field: Float32Array, x: number, y: number, mode: WalkMode): Pt | null {
    const net = this.net;
    let best: Pt | null = null;
    const here = field[net.idx(x, y)];
    let bv = Infinity;
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const nx = x + dx, ny = y + dy;
      if (!net.inside(nx, ny)) continue;
      const fn = field[net.idx(nx, ny)];
      if (!(fn < here)) continue;
      const c = this.cost(x, y, nx, ny, mode);
      if (c === Infinity) continue;
      const v = fn + c;
      if (v < bv - 1e-6) { bv = v; best = { x: nx, y: ny }; }
    }
    return best;
  }
}
