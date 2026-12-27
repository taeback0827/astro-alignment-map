import { foregroundAngles, framing } from "./alignment.mjs";
import { savedEquipment } from "./equipment.js";
import { project } from "./silhouette.js";

// project(..., 1)로 얻은 광선 (x, y, 1)에서 원반에 접하는 경계면의 기울기.
// pointGeometry의 경계면 거리식 (slope - x) / hypot(1, slope) = sin(r) / depth.
function diskEdges([x, y], radiusDeg) {
  const k = Math.sin(radiusDeg * Math.PI / 180) * Math.hypot(x, y, 1);
  if (k >= 1) return;
  const span = t => k * Math.sqrt(1 + t * t - k * k);
  const edge = t => (t + span(t)) / (1 - k * k);
  return { edges: [edge(-x), edge(x), edge(-y), edge(y)], width: 2 * span(x) / (1 - k * k) };
}

export function focalRange(plan, { anchor, result, points }, { margin, diameter, lenses }) {
  const unknown = reason => ({ state: "미확인", reason, matches: [] });
  const behind = name => ({ state: "불가능", reason: `${name} · 광축 앞에 모두 들어오지 않습니다.`, matches: [] });
  if (![anchor.az, anchor.alt, result.azimuth, result.altitude, result.radiusDeg].every(Number.isFinite) ||
      result.radiusDeg <= 0) return unknown("달 위치·크기 또는 전경 높이 미확인");
  const missing = points.find(p => !Number.isFinite(p.az) || !Number.isFinite(p.alt));
  if (missing) return unknown(`${missing.name} · 전경 높이 또는 위치 미확인`);
  // 초점거리를 바꿔 framing을 다시 만들면 전경이 같은 비율에 남도록 광축까지 바뀐다.
  const lens = framing(plan);
  const moon = { az: result.azimuth, alt: result.altitude };
  const center = project(anchor, moon, 1, lens);
  const disk = center && diskEdges(center, result.radiusDeg);
  if (!disk) return behind("달 원반");
  const w = plan.sensorWidthMm, h = plan.sensorHeightMm;
  const min = w * diameter / disk.width;
  const room = [w, w, h, h].map(size => size * (0.5 - margin));
  const sides = ["왼쪽", "오른쪽", "위", "아래"];
  let max = Infinity, reason;
  function include(name, edges) {
    edges.forEach((slope, i) => {
      if (slope > 0 && room[i] / slope < max) {
        max = room[i] / slope;
        reason = `${name} · ${sides[i]} 여백`;
      }
    });
  }
  include("달 원반", disk.edges);
  for (const point of points) {
    const xy = project(anchor, point, 1, lens);
    if (!xy) return behind(point.name);
    const [x, y] = xy;
    include(point.name, [-x, x, -y, y]);
  }
  const matches = [];
  if (min > max) return { state: "불가능", min, max, reason, matches };
  // 등록 렌즈의 양 끝을 실제 센서 좌표로 재투영한다. 광축 고정 시 그 사이는 선형이다.
  function fits(focal) {
    const [x, y] = project(anchor, moon, focal, lens);
    const depth = Math.hypot(x, y, focal);
    const clearance = Math.min((room[0] - Math.abs(x)) / Math.hypot(focal, room[0]),
      (room[2] - Math.abs(y)) / Math.hypot(focal, room[2]));
    if (clearance + 1e-12 < depth * Math.sin(result.radiusDeg * Math.PI / 180) / focal ||
        focal * disk.width + 1e-10 < w * diameter) return false;
    return points.every(point => {
      const [u, v] = project(anchor, point, focal, lens);
      return Math.abs(u) <= room[0] + 1e-10 && Math.abs(v) <= room[2] + 1e-10;
    });
  }
  for (const { name, camera, zoom } of lenses) {
    const focal = camera.calibrated ?? camera.focal;
    const [low, high] = zoom ?? [focal, focal];
    const start = Math.max(low, min), end = Math.min(high, max);
    if (start <= end && fits(start) && fits(end)) matches.push({ name, min: start, max: end });
  }
  return { state: "가능", min, max, reason, matches };
}

const mm = n => +n.toFixed(2);
const span = ({ min, max }) => min === max ? `${mm(min)} mm` : `${mm(min)}–${mm(max)} mm`;

export function rangePanel(form, plan, current) {
  form.parentElement.querySelector("#focalRange")?.remove();
  const panel = document.createElement("details");
  panel.id = "focalRange";
  panel.innerHTML = `
    <summary>여백과 달 크기로 초점거리 찾기</summary>
    <p>편집 기준 사진의 실제 달과 광축을 유지합니다. 가림은 별도로 확인하세요.</p>
    <div class="axes">
      <label>네 변 최소 여백 (%)<input type="number" min="0" max="49.99" step="any" value="10" required></label>
      <label>가로 대비 달 지름 (%)<input type="number" min="0.01" max="100" step="any" value="5" required></label>
    </div>
    <fieldset><legend>사진에 포함</legend>달 전체 원반</fieldset>
    <div role="status"></div>`;
  form.after(panel);
  const [margin, diameter] = panel.querySelectorAll("input");
  const output = panel.querySelector("[role=status]");
  function choice(name, point) {
    const label = document.createElement("label");
    const input = document.createElement("input");
    input.type = "checkbox";
    input.checked = !point;
    label.append(input, name);
    panel.querySelector("fieldset").append(label);
    return { input, name, point };
  }
  const choices = [choice("현재 전경")];
  for (const p of plan.options?.points ?? []) {
    if (p.shape || (p.latitude === plan.latitude && p.longitude === plan.longitude &&
        p.elevationM === plan.elevationM)) continue;
    choices.push(choice(`전경 #${p.id} ${p.name}`, p));
  }
  function draw() {
    panel.hidden = form.hidden;
    if (!panel.open || panel.hidden) return;
    if (!margin.validity.valid || !diameter.validity.valid) {
      output.textContent = "여백은 0~49.99%, 달 지름은 0.01~100%로 입력하세요.";
      return;
    }
    const { anchor, result } = current();
    const points = choices.filter(c => c.input.checked).map(({ name, point }) => {
      if (!point) return anchor.uncertain ? { name } : { name, az: anchor.az, alt: anchor.alt };
      if (![point.elevationM, anchor.eye, anchor.lat, anchor.lon].every(Number.isFinite)) return { name };
      const { bearing, altitude } = foregroundAngles(point, anchor.lat, anchor.lon, anchor.eye);
      return { name, az: bearing, alt: altitude };
    });
    const lenses = savedEquipment();
    const fit = focalRange(plan, { anchor, result, points }, {
      margin: margin.valueAsNumber / 100, diameter: diameter.valueAsNumber / 100, lenses: lenses ?? [],
    });
    const lines = [fit.state === "가능" ? `가능 범위 ${span(fit)}` : `초점거리 ${fit.state}`];
    lines.push(fit.min === undefined ? fit.reason :
      `하한 ${mm(fit.min)} mm · 달 지름 / 상한 ${mm(fit.max)} mm · ${fit.reason}`);
    if (fit.state === "가능") {
      lines.push(!lenses ? "장비 목록 미확인" : fit.matches.length ?
        `사용 가능: ${fit.matches.map(m => `${m.name} ${span(m)}`).join(", ")}` :
        "조건에 맞는 등록 렌즈가 없습니다.");
    }
    output.replaceChildren(...lines.map((text, i) => {
      const line = document.createElement(i ? "p" : "strong");
      line.textContent = text;
      return line;
    }));
  }
  panel.ontoggle = panel.oninput = draw;
  return draw;
}
