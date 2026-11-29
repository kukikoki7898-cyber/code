// 날씨와 특별 이벤트 (러시 중 돌발 상황은 PedSystem·ParkingSystem 안의 확률로 일어난다)
import type { World } from '../World';
import type { Weather } from '../types';

export function applyDayConditions(w: World) {
  const plan = w.dayPlan(w.st.day);
  w.st.weather = plan.weather as Weather;
  w.st.event = plan.event ?? null;
}
