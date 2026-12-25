import { viewpoint } from "./alignment.js";
import { foregroundAngles, framing } from "./alignment.mjs";
import { project } from "./silhouette.js";
import { verifiedRoof } from "./roof-pick.js";

const rad = Math.PI / 180;
// 정렬 지도의 지원 범위. A의 사용자 지정 검색 반경과는 독립적이다.
const maxSightKm = 100;

function unavailable(state = "자료 부족") {
  return { state, together: false, x: undefined, y: undefined };
}

// A 촬영지에서 저장한 B 지점이 화면 안에 보이는지만 검사한다.
// A의 구도와 판정은 그대로 두고, B의 방향 조건이나 천체 조건은 쓰지 않는다.
export function secondaryForeground(plan, primary, point) {
  const site = primary?.site;
  if (!plan || !site || !point || point.shape !== undefined) return unavailable();
  if (!Number.isFinite(point.latitude) || Math.abs(point.latitude) > 90 ||
      !Number.isFinite(point.longitude) || Math.abs(point.longitude) > 180 ||
      !Number.isFinite(point.elevationM) || point.elevationM < -500 || point.elevationM > 10000 ||
      (point.foreground !== undefined && !["building", "mountain"].includes(point.foreground)) ||
      (point.roof !== undefined && !verifiedRoof(point))) return unavailable();
  if (![plan.focalLengthMm, plan.sensorWidthMm, plan.sensorHeightMm].every(n => Number.isFinite(n) && n > 0))
    return unavailable();
  if (typeof site.height !== "function" || !Number.isFinite(site.lat) || !Number.isFinite(site.lon) ||
      !Number.isFinite(site.az) || !Number.isFinite(site.alt) || !Number.isFinite(site.eye)) return unavailable();

  // 화면 밖의 먼 대안까지 지형 타일을 요청하지 않도록 투영을 먼저 한다.
  const { bearing: az, altitude: alt } = foregroundAngles(point, site.lat, site.lon, site.eye);
  if (![az, alt].every(Number.isFinite)) return unavailable();
  const projected = project(site, { az, alt }, plan.focalLengthMm, framing(plan));
  if (!projected || !projected.every(Number.isFinite)) return unavailable("화면 밖");
  const width = plan.sensorWidthMm, height = plan.sensorHeightMm;
  const tolerance = plan.focalLengthMm * 1e-7 * rad;
  const [u, v] = projected;
  if (Math.abs(u) > width / 2 + tolerance || Math.abs(v) > height / 2 + tolerance)
    return unavailable("화면 밖");
  const x = 50 + 100 * Math.max(-width / 2, Math.min(width / 2, u)) / width;
  const y = 50 + 100 * Math.max(-height / 2, Math.min(height / 2, v)) / height;

  // 극점을 지나는 시선은 메르카토르 격자로 추적할 수 없다.
  if (Math.abs(site.lat) > 83) return { state: "자료 부족", together: false, x, y };
  const target = viewpoint({ ...point, radiusKm: maxSightKm }, site.lat, site.lon,
    site.height, site.tripodM, site.errorM);
  const state = target.foreground === "통과" ? "통과" :
    target.foreground === "가림" ? "가림" : "자료 부족";
  return { state, together: primary.passed === true && state === "통과", x, y };
}
