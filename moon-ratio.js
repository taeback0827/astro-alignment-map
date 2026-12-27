import { viewpoint } from "./alignment.js";
import { framing } from "./alignment.mjs";
import { profile } from "./foreground.js";
import { verifiedRoof } from "./roof-pick.js";
import { project } from "./silhouette.js";

const rad = Math.PI / 180;

export function ratioPoint(point, camera) {
  if (!point || ![point.latitude, point.longitude].every(Number.isFinite) ||
      Math.abs(point.latitude) > 90 || Math.abs(point.longitude) > 180)
    return { foreground: "위치 누락" };
  if (point.shape) {
    if (!["fixed", "segment"].includes(point.shape.rule)) return { foreground: "고정점 필요" };
    return profile({ ...point, radiusKm: 100 }, camera, camera.height).anchors[0];
  }
  if (!Number.isFinite(point.elevationM)) return { foreground: "높이 누락" };
  if (!verifiedRoof(point)) return { foreground: "지붕 자료 불일치" };
  return viewpoint({ ...point, radiusKm: 100 }, camera.lat, camera.lon,
    camera.height, camera.tripodM, camera.errorM);
}

function visibility(site) {
  if (site.needsReselection) return "기준점 재선택 필요";
  if (site.point && !Number.isFinite(site.point.z)) return "높이 누락";
  if (site.foreground === "가림")
    return site.fujiBuilding?.state === "가림" || site.scene?.front.hit ? "건물 가림" : "가림";
  if (site.foreground === "통과" && (site.uncertain || site.trace?.range === "경계")) return "통과(경계)";
  return site.foreground;
}

// 두 지평 방향의 대원 각거리. 방위각 0° 경계와 거의 겹치는 두 점도 처리한다.
export function moonRatio(plan, anchor, result, a, b, target, tolerance) {
  const states = [visibility(a), visibility(b)];
  const diameter = result.radiusDeg * 2;
  if (![a.az, a.alt, b.az, b.alt, diameter, target, tolerance].every(Number.isFinite) ||
      diameter <= 0 || target <= 0 || tolerance < 0)
    return { states, frame: "미확인" };
  const delta = (b.az - a.az) * rad;
  const h = b.alt * rad, f = a.alt * rad;
  const forward = Math.cos(h) * Math.cos(delta);
  const angle = Math.atan2(Math.hypot(Math.cos(h) * Math.sin(delta),
    Math.sin(h) * Math.cos(f) - forward * Math.sin(f)),
    Math.sin(h) * Math.sin(f) + forward * Math.cos(f)) / rad;
  const ratio = angle / diameter;
  const within = Math.abs(ratio - target) <= tolerance + 1e-12;
  const lens = framing(plan);
  const outside = [];
  if (result.frame !== "화면 안") outside.push(`달 ${result.frame ?? "미확인"}`);
  for (const [name, point] of [["A", a], ["B", b]]) {
    const xy = project(anchor, point, plan.focalLengthMm, lens);
    if (!xy || Math.abs(xy[0]) > plan.sensorWidthMm / 2 + 1e-9 ||
        Math.abs(xy[1]) > plan.sensorHeightMm / 2 + 1e-9) outside.push(`${name} 화면 밖`);
  }
  return { states, angle, diameter, ratio, within, frame: outside.join(", ") || "모두 포함" };
}
