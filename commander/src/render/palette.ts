// 파스텔 색
export const COL = {
  grass: 0xbfe3a5, grass2: 0xb3db97, road: 0x949fab, arterial: 0x87929e, alley: 0xa9afb6, schoolRoad: 0xd29a94,
  sidewalk: 0xece2d2, sidewalkEdge: 0xd6c9b4, school: 0xf3dcab, playground: 0xe9c98f, gate: 0xffc96b, lot: 0xd5e8bf, yard: 0xcfe6b5,
  lineY: 0xffd75e, lineW: 0xffffff, zebra: 0xffffff, carpet: 0xffd23f, drop: 0x4ea8ff, bump: 0xffcf33, fence: 0x7c5b3b,
  ok: 0x55d17a, bad: 0xff5d5d, risk: 0xff3b3b, walk: 0x3f8cff,
};
export function tileColor(kind: string, x: number, y: number, zone?: string): number {
  switch (kind) {
    case 'road': return zone === 'arterial' ? COL.arterial : zone === 'alley' ? COL.alley : zone === 'school' ? COL.schoolRoad : COL.road;
    case 'sidewalk': return COL.sidewalk;
    case 'school': return COL.school;
    case 'gate': return COL.gate;
    case 'lot': return COL.lot;
    default: return (x + y) % 2 ? COL.grass : COL.grass2;
  }
}
