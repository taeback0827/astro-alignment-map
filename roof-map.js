import { addTerrain } from "./topography.js";
import { currentPlan, saveOptions } from "./plan.js";
import { drawTolerance } from "./placement.js";
import { setupArea } from "./area-editor.js";
import { highest, nearby, parts, projectRoof, roofReference, sample, source } from "./roof-pick.js";
import { buildingCheck, buildingText, targetEllipse } from "./alignment.js";
import { createSearch, foregroundAngles, framing, localMinutes, minuteIndex } from "./alignment.mjs";
import { buildings, delftScene, latLon, loadDelftGrid, localPoint, north, obstruction, roofSettings, roofSight, saveRoofSettings, skyObstruction } from "./roof.js";

const $ = selector => document.querySelector(selector);
const form = $("#plan");
const fields = form.elements;
const panel = $("#roofs");
const slider = $("#roofMinute");
const mode = $("#roofMode");
const tripod = $("#tripod");
let grid, loadingGrid = false;
const corners = buildings[0].ring.slice(0, 3);
const cameras = [[-118.39, -56.52], [-104, -73], [-117, -40],
  [-97, -90], [85, -25], [-20, 100]];
let map, layer, day, selected = 0;
let offset = [0, 0];

function change(values, roof) {
  for (const [name, value] of Object.entries(values)) fields[name].value = value;
  form.dispatchEvent(new CustomEvent("input", { detail: { roof } }));
}

function choose(point, part) {
  if (!point) {
    change({ latitude: "", longitude: "", elevationM: "" }, null);
    $("#precision").textContent = "외곽만 있음 · 높이와 지붕 형상 미확인. 기준점으로 저장하지 않았습니다.";
    return;
  }
  const [latitude, longitude] = latLon(point);
  const roof = roofReference(part ?? { id: "33689", kind: "꼭짓점", point });
  if (part?.origin) roof.origin = part.origin;
  change({ latitude, longitude, elevationM: point[2] }, roof);
}

const picker = $("#roofPicker"), view = $("#roofView"), model = $("#roofModel");
const yaw = $("#roofYaw"), pitch = $("#roofPitch"), zoom = $("#roofZoom");
let rule, hits = [], focusPoint, trial, project, lastRoof;

function editedRoof() {
  const options = currentPlan?.options;
  return options?.points.find(p => p.id === options.editing)?.roof;
}

function inspectRoof() {
  if (!picker.open) return;
  const demo = model.value === sample.id;
  const blocks = demo ? [sample] : buildings;
  const block = blocks.find(b => b.id === model.value);
  const fixed = demo ? trial : editedRoof();
  const option = currentPlan?.options.points.find(p => p.id === currentPlan.options.editing);
  $("#applyRoofView").disabled = demo || !fixed || !option?.active || pitch.valueAsNumber === 90;
  const site = demo ? [0, -20] : cameras[selected].map((v, i) => v + offset[i]);
  const height = mode.value === "direct" ? fields.cameraM.valueAsNumber : tripod.valueAsNumber;
  const eye = demo ? 1.65 : mode.value === "ground" && !tripod.validity.valid ? null :
    roofSight(site, block.ring[0], grid, mode.value, height).eye;
  const status = p => obstruction(site, eye, p.point, blocks);
  const describe = ({ id, kind, point: [x, y, z] }) =>
    `${id} ${kind} · ${demo ? "시험" : "NAP"} ${z.toFixed(3)} m · ` +
    `${demo ? "XY" : "RD"} ${(x + (demo ? 0 : 85000)).toFixed(3)}, ${(y + (demo ? 0 : 446000)).toFixed(3)} m`;
  $("#roofFixed").textContent = (demo ? "가상 시험동 · 남쪽 20 m에서 촬영 · 계획에 저장하지 않음" :
    `촬영 ${selected + 1}번 · 건물만 검사`) +
    (fixed ? ` · 확정: ${describe(fixed)} · ${status(fixed)}` : " · 확정점 없음");
  const center = demo ? [0, 4, 9] : [0, 0, 10];
  project = projectRoof(zoom.valueAsNumber > 1 ? focusPoint ?? fixed?.point ?? center : center,
    yaw.valueAsNumber, pitch.valueAsNumber, zoom.valueAsNumber * (demo ? 16 : 2.6));
  const hint = $("#roofHint"), choices = $("#roofChoices");
  for (const button of $("#topRules").children) button.setAttribute("aria-pressed", button.dataset.rule === rule);
  const available = parts(block);
  if (!available.length) hits = [];
  else if (rule) hits = rule === "all" ? available : highest(block, rule, site, eye, blocks);
  hint.textContent = !available.length ? "외곽만 있어 실제 지붕점을 확정할 수 없습니다." :
    rule === "building" && !block.spire ? "첨탑 자료 없음 · 건물 최고점 미확인" :
    rule === "visible" && !hits.length ? "보이는 윤곽 미확인 · 촬영지와 높이를 확인하세요." :
    (demo ? "가상 시험 자료" : source) + " · " + (hits.length
      ? `${hits.length}곳${rule ? "" : " · 앞에서 뒤 순서"} · 눌러 확정`
      : "지붕을 누른 뒤 그 주변을 확대하세요.");
  choices.replaceChildren();
  view.replaceChildren();
  function drawShape(tag, attrs) {
    const node = document.createElementNS(view.namespaceURI, tag);
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
    view.append(node);
  }
  const xy = p => project(p).slice(0, 2).join(",");
  const dot = (p, r, fill, stroke) => {
    const [cx, cy] = project(p);
    drawShape("circle", { cx, cy, r, fill, stroke, "stroke-width": 2 });
  };
  for (const b of blocks) {
    if (!parts(b).length) {
      drawShape("polygon", { points: b.ring.map(p => xy([...p, b.ground])).join(" "),
        fill: "none", stroke: "#9ab8b9", "stroke-dasharray": "5 5" });
      continue;
    }
    for (const p of b.ring) {
      drawShape("polyline", { points: `${xy(p)} ${xy([p[0], p[1], b.ground])}`, stroke: "#71999b" });
    }
    drawShape("polygon", { points: b.ring.map(xy).join(" "), fill: b === block ? "#48b8ac" : "#71999b",
      "fill-opacity": 0.5, stroke: "#b7e8df", "stroke-width": 2 });
    if (b.spire) drawShape("polygon", { points: [[-1, 4, 10], b.spire, [1, 4, 10]].map(xy).join(" "),
      fill: "#8fccc4", stroke: "white" });
    for (const p of parts(b)) dot(p.point, 5, "white", "#153a40");
  }
  for (const part of hits) {
    dot(part.point, 8, "none", "#fff594");
    const button = document.createElement("button");
    const side = demo && part.kind !== "첨탑" ? (part.point[1] === 8 ? "뒤쪽 " : part.point[1] === 0 ? "앞쪽 " : "") : "";
    button.textContent = `${side}${describe(part)} · ${status(part)} · 확정`;
    button.onclick = () => {
      focusPoint = part.point;
      if (demo) {
        trial = part;
        inspectRoof();
      } else choose(part.point, part);
    };
    choices.append(button);
  }
  if (fixed) dot(fixed.point, 12, "none", "#ffaf43");
}

function resetView() {
  focusPoint = model.value === sample.id ? trial?.point : editedRoof()?.point;
  yaw.value = 0;
  pitch.value = model.value === sample.id ? 0 : 38;
  zoom.value = 1;
  hits = [];
  rule = null;
  inspectRoof();
}

picker.ontoggle = inspectRoof;
function openDirection(angle, position) {
  const bearing = position ? foregroundAngles(currentPlan, ...latLon(position), 0).bearing
    : (angle - north * 180 / Math.PI + 360) % 360;
  location.href = `fuji.html?point=${currentPlan.options.editing}&viewBearing=${+bearing.toFixed(4) % 360}#shootingDirection`;
}
$("#applyRoofView").onclick = () => openDirection(yaw.valueAsNumber);
model.onchange = resetView;
for (const input of [yaw, pitch, zoom]) input.oninput = inspectRoof;
for (const button of $("#topRules").children) button.onclick = () => {
  rule = button.dataset.rule;
  inspectRoof();
};
view.onclick = event => {
  const { x, y } = new DOMPoint(event.clientX, event.clientY).matrixTransform(view.getScreenCTM().inverse());
  rule = null;
  hits = nearby(model.value === sample.id ? [sample] : buildings, project, x, y, 18 * 600 / view.clientWidth);
  if (hits.length) {
    model.value = hits[0].id;
    focusPoint = hits[0].point;
  }
  inspectRoof();
};

function setup() {
  const pin = currentPlan?.roofPin;
  if (pin && cameras[pin.index] && Array.isArray(pin.offset) && pin.offset.length === 2 &&
      pin.offset.every(v => Number.isInteger(v) && Math.abs(v) <= 5) &&
      ["latitude","longitude","elevationM"].every(key => pin[key] === currentPlan[key])) {
    selected = pin.index;
    offset = pin.offset;
  }
  $("#clearRoof").onclick = () => {
    delete currentPlan.roofPin;
    const saved = saveOptions(currentPlan);
    update();
    if (!saved) $("#roofPin").textContent = "저장소 접근 불가 · 해제 상태를 저장하지 못했습니다.";
  };
  const saved = roofSettings();
  mode.value = saved.mode;
  tripod.value = saved.tripod;
  function setMode(value) {
    mode.value = value;
    saveRoofSettings(value, tripod.valueAsNumber);
  }
  mode.onchange = () => {
    setMode(mode.value);
    update();
  };
  fields.cameraM.addEventListener("input", () => {
    if (!panel.hidden) setMode("direct");
  });
  tripod.oninput = () => {
    saveRoofSettings(mode.value, tripod.valueAsNumber);
    update();
  };
  map = L.map("roofMap", { scrollWheelZoom: false, zoomAnimation: false, maxZoom: 21 });
  addTerrain(L, map);
  $("#zoomAll").onclick = () => map.fitBounds([...cameras, ...buildings.flatMap(b => b.ring)].map(latLon),
    { padding: [18, 18] });
  $("#zoomSample").onclick = () => map.setView(latLon(cameras[selected]), 21);
  const streets = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 21, maxNativeZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>',
  });
  $("#streets").onchange = event => event.target.checked ? streets.addTo(map) : streets.remove();
  const area = setupArea(map, corners, () => {
    const pin = currentPlan?.roofPin;
    if (pin && pin.id === currentPlan.options.editing &&
        [pin.latitude, pin.longitude, pin.elevationM].every(Number.isFinite)) {
      return { position: localPoint(...pin.ll), mode: "direct", height: pin.cameraM, plan: currentPlan,
        fixed: [...localPoint(pin.latitude, pin.longitude), pin.elevationM] };
    }
    const position = cameras[selected].map((n, i) => n + offset[i]);
    const height = mode.value === "direct" ? fields.cameraM.valueAsNumber : tripod.valueAsNumber;
    return { position, mode: mode.value, height, plan: currentPlan, fixed: editedRoof()?.point };
  }, choose, openDirection);
  for (const { id, ring, ground } of buildings) {
    const shape = L.polygon(ring.map(latLon), {
      color: ring[0].length === 3 ? "#365961" : "#737578", weight: 1.5,
      fillColor: ring[0].length === 3 ? "#458b84" : "#888", fillOpacity: 0.45,
    }).addTo(map);
    shape.bindPopup(`${id} · 대지 표고 ${ground} m`);
    if (ring[0].length === 2) shape.on("click", () => {
      if (!$("#pickArea").checked) choose(null);
    });
  }
  for (const [i, label] of ["남서 끝", "남동 끝", "북동 끝", "외곽 37339"].entries()) {
    const button = document.createElement("button");
    button.textContent = label;
    button.onclick = () => {
      if ($("#pickArea").checked) area(corners[i] ?? buildings[2].ring[0]);
      else choose(corners[i]);
    };
    $("#corners").append(button);
    if (corners[i]) L.circleMarker(latLon(corners[i]), {
      radius: 8, color: "#873f09", fillColor: "#ffaf43", fillOpacity: 1, weight: 2,
    }).addTo(map).on("click", button.onclick).bindTooltip(label);
  }
  layer = L.layerGroup().addTo(map);
  $("#delftTime").onclick = () => {
    setMode("flat");
    change({
      date: "2026-12-20", timeZone: "Europe/Amsterdam", startTime: "14:40", startOccurrence: "", cameraM: 1.65,
    });
  };
  slider.oninput = () => {
    const { label } = day[slider.valueAsNumber];
    change({ startTime: label.slice(0, 5), startOccurrence: label.length > 5 ? "2" : "" });
  };
}

function preview(plan, result) {
  const canvas = $("#eye");
  drawTolerance(canvas.nextElementSibling, plan, { x: plan.offsetXDeg, y: plan.offsetYDeg });
  const scale = 600 / Math.max(plan.sensorWidthMm, plan.sensorHeightMm);
  canvas.height = Math.max(1, Math.round(scale * plan.sensorHeightMm));
  canvas.width = Math.max(1, Math.round(scale * plan.sensorWidthMm));
  const ctx = canvas.getContext("2d");
  const { width, height } = canvas;
  ctx.fillStyle = "#153a40";
  ctx.fillRect(0, 0, width, height);
  ctx.save();
  ctx.translate(width * (plan.frameX ?? 50) / 100, height * (plan.frameY ?? 50) / 100);
  ctx.fillStyle = "white";
  ctx.fillRect(-14, -1, 28, 2);
  ctx.fillRect(-1, -14, 2, 28);
  ctx.restore();
  ctx.translate(width / 2, height / 2);
  const point = framing(plan).project(result.x, result.y);
  if (!point) return false;
  const [x, y] = point.map(mm => mm * scale);
  if (Math.abs(x) > width / 2 || Math.abs(y) > height / 2) return false;
  ctx.fillStyle = "#ffd177";
  ctx.beginPath();
  ctx.arc(x, y, 7, 0, 2 * Math.PI);
  ctx.fill();
  return true;
}

function draw(plan, target) {
  inspectRoof();
  layer.clearLayers();
  $("#cameras").replaceChildren();
  const minute = day[slider.valueAsNumber];
  $("#roofTime").textContent = `${plan.date} ${minute.label} · ${plan.timeZone}`;
  const height = mode.value === "direct" ? plan.cameraM : tripod.valueAsNumber;
  let sky;
  const anchor = latLon(target);
  L.circleMarker(anchor, { radius: 11, fill: false, color: "#873f09", interactive: false }).addTo(layer);
  const [x, y] = cameras[selected];
  const [east, north] = offset;
  const focus = latLon([x + east, y + north]);
  L.polyline([anchor, focus], { color: "#153a40", dashArray: "5 4", interactive: false }).addTo(layer);
  function check(point) {
    const ll = latLon(point);
    const { eye, ground, terrain } = roofSight(point, target, grid, mode.value, height);
    if (!Number.isFinite(eye) || eye >= target[2]) {
      const status = Number.isFinite(eye) ? "자료 부족 · 기준점은 카메라보다 높아야 합니다." : terrain;
      return { ll, status, unknown: true, color: "#798692", eye, ground };
    }
    const search = createSearch({ ...plan, cameraM: eye });
    sky ??= search.sky(minute.time);
    const result = search.inspect(sky, ll);
    const wall = obstruction(point, eye, target, buildings);
    const ray = result && skyObstruction(point, eye, result.skyAzimuth, result.skyAltitude, buildings);
    const causes = [wall, ray && "천체 방향 " + ray, terrain].filter(Boolean);
    const blocked = causes.filter(reason => reason.includes("가림")).join(" · ");
    const unknown = !blocked && causes.find(reason => reason.includes("자료 부족"));
    const matched = !blocked && !unknown && result?.matched;
    const status = blocked || unknown || (!result ? "계산 범위 밖" :
      (mode.value === "flat" ? "" : `${terrain} · `) +
      "표본 건물 통과 · 구도 " + (matched ? "일치" : "불일치"));
    const color = blocked ? "#ce4421" : unknown ? "#798692" : matched ? "#008074" : "white";
    return { ll, result, status, unknown, matched, color, eye, ground, point };
  }
  function describe({ ll, status, result, eye, ground, point }) {
    const pin = plan.roofPin;
    $("#clearRoof").hidden = !pin;
    $("#roofPin").textContent = pin ? `저장한 촬영지 ${pin.index + 1}번 · NAP ${pin.cameraM} m` :
      "번호 선택은 미리보기입니다.";
    $("#pinRoof").disabled = !Number.isFinite(eye);
    $("#pinRoof").onclick = () => {
      const { latitude, longitude, elevationM } = plan;
      plan.roofPin = { ll, cameraM:eye, index:selected, offset, latitude, longitude, elevationM,
        id:plan.options?.editing };
      const saved = saveOptions(plan);
      update();
      if (!saved) $("#roofPin").textContent = "저장소 접근 불가 · 이번 화면에서만 고정합니다.";
    };
    const visible = preview(plan, result ?? {});
    const site = mode.value === "flat" ? "평지 가정" :
      Number.isFinite(ground) ? `지면 NAP ${ground} m` : "지면 미확인";
    $("#sightline").textContent = `${selected + 1}번 · ${site}` +
      (Number.isFinite(eye) ? ` · 카메라 NAP ${Number(eye.toFixed(4))} m` : "") +
      ` · ${status}` + (result
      ? ` · 지붕 방위 ${result.bearing.toFixed(1)}° / 고도 ${result.altitude.toFixed(1)}°` : "") +
      (!visible && result ? " · 천체 중심은 화면 밖" : "") +
      ` · 촬영점 ${ll[0].toFixed(7)}°, ${ll[1].toFixed(7)}°`;
    if (result) {
      const scene = { ...delftScene(point, eye, target), blocks: buildings, contains: () => true };
      const check = buildingCheck(scene, { azimuth: result.skyAzimuth, altitude: result.skyAltitude,
        ellipse: plan.target === "moon" ? undefined : targetEllipse(plan),
        radiusDeg: plan.target === "moon" ? Math.asin(1737400 / sky.distance) * 180 / Math.PI : 0 });
      $("#sightline").textContent += ` · 예제 4동: ${buildingText(check)} · 접근 미확인`;
    }
  }
  let count = 0, missing = 0;
  for (let dx = -5; dx <= 5; dx++) for (let dy = -5; dy <= 5; dy++) {
    const sample = check([x + dx, y + dy]);
    const focused = dx === east && dy === north;
    if (sample.unknown) missing++;
    if (sample.matched) count++;
    if (focused) describe(sample);
    if ((!dx && !dy) || !(sample.matched || focused)) continue;
    L.circleMarker(sample.ll, { radius: 5, fillColor: sample.color, fillOpacity: 1,
      color: "#153a40", weight: focused ? 3 : 1, className: "roof-sample" })
      .addTo(layer).bindTooltip(sample.status).on("click", () => {
        offset = [dx, dy];
        draw(plan, target);
      });
  }
  $("#coverage").textContent = `선택점 주변 1 m 간격 · 121곳 중 구도 후보 ${count}곳 · 자료 부족 ${missing}곳`;
  if (mode.value !== "flat") {
    if (!grid) $("#coverage").textContent += grid === null ? " · AHN 파일을 읽지 못했습니다." : " · AHN 지면을 읽는 중";
    else if (missing && !count) $("#coverage").textContent += " · 지면 또는 건물 높이가 빠진 곳은 후보에서 제외했습니다.";
  }
  for (const [i, point] of cameras.entries()) {
    const { ll, status, unknown, color } = check(point);
    const dot = L.circleMarker(ll, { radius: 5, fillColor: color, fillOpacity: 1,
      color: "#153a40", weight: selected === i && !east && !north ? 3 : 1 }).addTo(layer);
    const button = document.createElement("button");
    button.textContent = `${i + 1}번`;
    button.title = status;
    button.setAttribute("aria-pressed", selected === i);
    button.onclick = () => {
      selected = i;
      offset = [0, 0];
      if (!map.getBounds().contains(ll)) map.panTo(ll);
      draw(plan, target);
      $("#cameras").children[i].focus({ preventScroll: true });
    };
    $("#cameras").append(button);
    dot.bindTooltip(`${i + 1}번 · ${button.title}`).on("click", button.onclick);
    if (unknown) L.polyline([[ll[0] - 0.000035, ll[1] - 0.000055],
      [ll[0] + 0.000035, ll[1] + 0.000055]], { color: "#153a40", weight: 2, interactive: false }).addTo(layer);
  }
}

function update() {
  const opening = panel.hidden;
  panel.hidden = fields.foreground.disabled || fields.foreground.value !== "building";
  if (panel.hidden) return;
  if (!window.L) {
    $("#precision").textContent = "지도 파일을 읽을 수 없습니다.";
    return;
  }
  if (!map) setup();
  if (mode.value !== "flat" && grid === undefined && !loadingGrid) {
    loadingGrid = true;
    loadDelftGrid().then(value => {
      grid = value;
      loadingGrid = false;
      if (mode.value !== "flat") update();
    });
  }
  $("#tripodLabel").hidden = mode.value !== "ground";
  if (opening) {
    map.invalidateSize();
    $("#zoomAll").click();
  }
  layer.clearLayers();
  $("#cameras").replaceChildren();
  $("#coverage").textContent = "";
  $("#sightline").textContent = "";
  $("#roofTime").textContent = "";
  $("#eye").hidden = true;
  slider.disabled = true;
  const plan = currentPlan;
  const fixed = editedRoof();
  if (fixed !== lastRoof) {
    lastRoof = fixed;
    if (fixed) {
      model.value = fixed.id;
      focusPoint = fixed.point;
    }
    hits = [];
    rule = null;
  }
  const index = corners.findIndex(point => {
    const [lat, lon] = latLon(point);
    return plan?.latitude === lat && plan.longitude === lon && plan.elevationM === point[2];
  });
  for (const [i, button] of [...$("#corners").children].entries()) button.setAttribute("aria-pressed", i === index);
  $("#precision").textContent = index < 0 ? "직접 입력 · 지붕 정밀도 미확인" :
    `33689 · 해발 ${plan.elevationM} m · 라이다 기반 LoD2.2 지붕 복원 · 건물 적합 오차(RMSE) 0.20 m, 꼭짓점 정확도 미확인`;
  if (fixed && index < 0) $("#precision").textContent =
    `${fixed.id} · ${fixed.kind} · NAP ${plan.elevationM.toFixed(3)} m · ${source} · 개별 정확도 미확인`;
  const target = fixed?.point ?? corners[index];
  $("#inspection").hidden = !target || !window.Astronomy;
  if ($("#inspection").hidden) {
    inspectRoof();
    if (!opening) $("#zoomAll").click();
    return;
  }
  try {
    if (slider.dataset.date !== plan.date || slider.dataset.zone !== plan.timeZone) {
      day = localMinutes(plan.date, plan.timeZone);
      slider.dataset.date = plan.date;
      slider.dataset.zone = plan.timeZone;
    }
    slider.max = day.length - 1;
    slider.value = minuteIndex(day, plan);
    slider.disabled = false;
    if (mode.value === "ground" && !tripod.validity.valid) {
      inspectRoof();
      $("#sightline").textContent = "카메라 지상 높이를 0 m 이상으로 입력하세요.";
      return;
    }
    draw(plan, target);
    $("#eye").hidden = false;
  } catch (error) {
    $("#sightline").textContent = error.message;
  }
}

form.addEventListener("planchange", update);

// 복원 중 상단에 지붕 지도가 늦게 생겨도 화면 아래에서 누르던 버튼을 유지한다.
const formTop = form.getBoundingClientRect().top;
update();
if (!panel.hidden && formTop < 0) {
  const shift = form.getBoundingClientRect().top - formTop;
  if (Math.abs(shift) > 1) window.scrollBy({ top: shift, behavior: "instant" });
}
