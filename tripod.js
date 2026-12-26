import { alignment, centerTrace } from "./alignment.js";
import { match, profile } from "./foreground.js";
import { rangesBetween } from "./timeline.js";

export function heightsCm({ start, end, step, min = 0, max = Infinity }) {
  if (![start, end].every(cm => Number.isFinite(cm) && cm >= 25 && cm <= 75)) {
    throw new RangeError("지상 높이는 25~75 cm 안에서 입력하세요.");
  }
  if (start > end) throw new RangeError("시작 높이는 끝 높이 이하여야 합니다.");
  if (!Number.isFinite(step) || step <= 0) throw new RangeError("간격은 0보다 커야 합니다.");
  if (!(min >= 0 && min <= max)) throw new RangeError("장비의 최저·최고 높이를 확인하세요.");
  const count = Math.floor((end - start) / step + 1e-10) + 1;
  if (count > 101) throw new RangeError("한 번에 101개 이하가 되도록 간격을 늘리세요.");
  return Array.from({ length: count }, (_, i) => Number((start + i * step).toFixed(10)))
    .filter(cm => cm >= min && cm <= max);
}

export function compareHeight(plan, camera, times, positions) {
  const outline = plan.shape && profile(plan, camera, camera.height);
  const results = times.map((time, i) => outline
    ? match(plan, outline, time)
    : alignment(plan, camera, time, positions?.[i]));
  const ranges = rangesBetween(0, results.length - 1, i => results[i].error);
  return { results, ranges };
}

// 구도가 어긋나거나 전경이 가려져 정렬 검사가 먼저 끝나도 천체 시선은 따로 확인한다.
export function visibility(plan, camera, result) {
  const site = result.anchor ?? camera;
  const known = result.trace ?? result.skyTrace;
  const { trace: sky, far } = known ? { trace: known, far: result.far } : site.observer ?
    centerTrace(site, result.azimuth, result.altitude, result.overlap || plan.moonCriterion === "lower") : {};
  function state(trace) {
    if (!trace || trace.state === "자료 부족") return "미확인";
    return trace.range && trace.range !== trace.state ? `${trace.state} (${trace.range})` : trace.state;
  }
  return `전경 ${state(site.trace)} · 천체 ${state(sky)}` + (far ? " (원거리 미확인)" : "") + (site.uncertain ? " · 높이 불확실" : "");
}
