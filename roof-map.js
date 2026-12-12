import { currentPlan, saveOptions } from "./plan.js";
import { buildingCheck, buildingText } from "./alignment.js";
import { createSearch, localMinutes, minuteIndex } from "./alignment.mjs";
import { buildings, delftScene, latLon, loadDelftGrid, obstruction, roofSettings, roofSight, saveRoofSettings, skyObstruction } from "./roof.js";

const $ = selector => document.querySelector(selector);
const form = $("#plan");
const fields = form.elements;
const panel = $("#roofs");
const slider = $("#roofMinute");
const mode = $("#roofMode");
const tripod = $("#tripod");
let grid;
const corners = buildings[0].ring.slice(0, 3);
const cameras = [[-118.39, -56.52], [-104, -73], [-117, -40],
  [-97, -90], [85, -25], [-20, 100]];
let map, layer, day, selected = 0;
let offset = [0, 0];

function change(values) {
  for (const [name, value] of Object.entries(values)) fields[name].value = value;
  form.dispatchEvent(new Event("input"));
}

function choose(point) {
  if (!point) {
    change({ latitude: "", longitude: "", elevationM: "" });
    $("#precision").textContent = "외곽만 있음 · 높이와 지붕 형상 미확인. 기준점으로 저장하지 않았습니다.";
    return;
  }
  const [latitude, longitude] = latLon(point);
  change({ latitude, longitude, elevationM: point[2] });
}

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
  loadDelftGrid().then(value => {
    grid = value;
    if (mode.value !== "flat") update();
  });
  map = L.map("roofMap", { scrollWheelZoom: false, zoomAnimation: false, maxZoom: 21 });
  $("#zoomAll").onclick = () => map.fitBounds([...cameras, ...buildings.flatMap(b => b.ring)].map(latLon),
    { padding: [18, 18] });
  $("#zoomSample").onclick = () => map.setView(latLon(cameras[selected]), 21);
  const streets = L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 21, maxNativeZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>',
  });
  $("#streets").onchange = event => event.target.checked ? streets.addTo(map) : streets.remove();
  for (const { id, ring, ground } of buildings) {
    const shape = L.polygon(ring.map(latLon), {
      color: ring[0].length === 3 ? "#365961" : "#737578", weight: 1.5,
      fillColor: ring[0].length === 3 ? "#458b84" : "#888", fillOpacity: 0.45,
    }).addTo(map);
    shape.bindPopup(`${id} · 대지 표고 ${ground} m`);
    if (ring[0].length === 2) shape.on("click", () => choose(null));
  }
  for (const [i, label] of ["남서 끝", "남동 끝", "북동 끝", "외곽 37339"].entries()) {
    const button = document.createElement("button");
    button.textContent = label;
    button.onclick = () => choose(corners[i]);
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
  const scale = 600 / Math.max(plan.sensorWidthMm, plan.sensorHeightMm);
  canvas.height = Math.max(1, Math.round(scale * plan.sensorHeightMm));
  canvas.width = Math.max(1, Math.round(scale * plan.sensorWidthMm));
  const ctx = canvas.getContext("2d");
  const { width, height } = canvas;
  ctx.fillStyle = "#153a40";
  ctx.fillRect(0, 0, width, height);
  ctx.translate(width / 2, height / 2);
  ctx.fillStyle = "white";
  ctx.fillRect(-14, -1, 28, 2);
  ctx.fillRect(-1, -14, 2, 28);
  if (!(Math.abs(result.x) < 90 && Math.abs(result.y) < 90)) return false;
  const pixels = angle => Math.tan(angle * Math.PI / 180) * plan.focalLengthMm * scale;
  const x = pixels(result.x), y = -pixels(result.y);
  if (Math.abs(x) > width / 2 || Math.abs(y) > height / 2) return false;
  ctx.fillStyle = "#ffd177";
  ctx.beginPath();
  ctx.arc(x, y, 7, 0, 2 * Math.PI);
  ctx.fill();
  return true;
}

function draw(plan, target) {
  layer.clearLayers();
  $("#cameras").replaceChildren();
  const minute = day[slider.valueAsNumber];
  $("#roofTime").textContent = `${plan.date} ${minute.label} · ${plan.timeZone}`;
  const height = mode.value === "direct" ? plan.cameraM : tripod.valueAsNumber;
  let sky;
  const anchor = latLon(target);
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
  const index = corners.findIndex(point => {
    const [lat, lon] = latLon(point);
    return plan?.latitude === lat && plan.longitude === lon && plan.elevationM === point[2];
  });
  for (const [i, button] of [...$("#corners").children].entries()) button.setAttribute("aria-pressed", i === index);
  $("#precision").textContent = index < 0 ? "직접 입력 · 지붕 정밀도 미확인" :
    `33689 · 해발 ${plan.elevationM} m · 라이다 기반 LoD2.2 지붕 복원 · 건물 적합 오차(RMSE) 0.20 m, 꼭짓점 정확도 미확인`;
  $("#inspection").hidden = index < 0 || !window.Astronomy;
  if ($("#inspection").hidden) {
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
      $("#sightline").textContent = "카메라 지상 높이를 0 m 이상으로 입력하세요.";
      return;
    }
    draw(plan, corners[index]);
    $("#eye").hidden = false;
  } catch (error) {
    $("#sightline").textContent = error.message;
  }
}

form.addEventListener("planchange", update);
fields.foreground.addEventListener("change", () => {
  if (!panel.hidden) panel.scrollIntoView();
});
update();
