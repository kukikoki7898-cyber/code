// 타일 좌표 ↔ 화면 좌표 (아이소메트릭 2:1, 타일 64×32)
export const TW = 64;
export const TH = 32;
export function iso(x: number, y: number): { x: number; y: number } {
  return { x: (x - y) * (TW / 2), y: (x + y) * (TH / 2) };
}
export function unIso(sx: number, sy: number): { x: number; y: number } {
  const a = sx / (TW / 2), b = sy / (TH / 2);
  return { x: (a + b) / 2, y: (b - a) / 2 };
}
/** 깊이 정렬: 화면 y가 클수록 앞 */
export function depthOf(x: number, y: number): number { return 1000 + (x + y) * (TH / 2); }
