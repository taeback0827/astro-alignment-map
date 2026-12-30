import { alignment, bodyPosition } from "./alignment.js";
import { accessAt } from "./access.js";

// 예시의 전경은 정상부 Z15 셀 중심이다. 촬영지 후보는 다른 계획과 같은 절차로 다시 계산한다.
export function fujiExample(target = "M31") {
  const moon = target === "moon";
  const point = {
    id: 1, number: 1, source: "후지산 DEM5A", active: true, manual: true, foreground: "mountain",
    ...(moon
      ? { name: "후지산 남서 사면", latitude: 35.3579237, longitude: 138.7262321, elevationM: 3587.7 }
      : { name: "후지산 남동 능선", latitude: 35.3592187, longitude: 138.7314677, elevationM: 3704 }),
  };
  return {
    ...point, options: { mode: "single", points: [point] }, target, mode: "center", timeZone: "Asia/Tokyo",
    radiusKm: 30, sensorWidthMm: 36, sensorHeightMm: 24, focalLengthMm: 200, offsetXDeg: 0, toleranceDeg: 0.2,
    ...(moon
      ? { date: "2027-02-20", startTime: "17:59", cameraM: 668.9, offsetYDeg: 2.3, moonCriterion: "center" }
      : { date: "2027-01-08", startTime: "23:51", cameraM: 1030.3, offsetYDeg: 2, frameY: 60 }),
  };
}

export const exampleCenter = target => target === "moon" ? [35.34204, 138.56142] : [35.303, 138.816];

export function lightAt(site, time) {
  const alt = bodyPosition(Astronomy.Body.Sun, site, time).altitude;
  return alt >= 0 ? "낮" : alt >= -18 ? "박명" : "밤";
}

export function rankShot(plan, site, time, evidence, style, error) {
  if (!Number.isFinite(error) || !["passed", "partial"].includes(style)) return;
  const access = accessAt(evidence, [site.lat, site.lon], time);
  if (access.excluded || site.mapGround?.water) return;
  const light = lightAt(site, time);
  const daylight = ["M31", "custom"].includes(plan.target) && light !== "밤";
  const rank = (style === "partial" ? 4 : 0) + (daylight ? 2 : 0) + (access.open ? 0 : 1);
  return { rank, light, open: !!access.open, partial: style === "partial", error };
}

export function shotOrder(a, b) {
  return a.rank - b.rank || a.error - b.error || a.best - b.best || a.index - b.index;
}

// 같은 날에도 접근 조건·야간 여부·검사 범위가 달라지면 구간을 나눈다.
export async function scanDay({ plan, sites, rows, evidence, verdict, signal, progress }) {
  const matches = [];
  let lastPaint = performance.now();
  for (const [index, site] of sites.entries()) {
    signal.throwIfAborted();
    if (site.observer && site.foreground === "통과") {
      let previous;
      for (const [minute, { time }] of rows.entries()) {
        if (performance.now() - lastPaint > 40) {
          progress(index);
          await new Promise(resolve => setTimeout(resolve, 0));
          signal.throwIfAborted();
          lastPaint = performance.now();
        }
        let result = alignment(plan, site, time);
        let loading;
        while ((loading = site.height.load?.())) {
          await loading;
          signal.throwIfAborted();
          result = alignment(plan, site, time);
        }
        if (result.error == null) continue;
        const shot = rankShot(plan, site, time, evidence, verdict(site, result)[1], result.error);
        if (!shot) continue;
        if (previous?.end === minute - 1 && previous.rank === shot.rank && previous.light === shot.light) {
          previous.end = minute;
          if (shot.error < previous.error) Object.assign(previous, { error: shot.error, best: minute });
        } else {
          previous = { ...shot, index, start: minute, best: minute, end: minute };
          matches.push(previous);
        }
      }
    }
  }
  return matches.sort(shotOrder);
}
