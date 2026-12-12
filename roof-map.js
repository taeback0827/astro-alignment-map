import { readPlan } from "./plan.js";
import { localMinutes } from "./alignment.mjs";
import { viewpoint, alignment } from "./alignment.js";
import { buildings, latLon, obstruction } from "./roof.js";

const $ = selector => document.querySelector(selector);
const form = $("#plan");
const fields = form.elements;
const panel = $("#roofs");
const slider = $("#roofMinute");
const corners = buildings[0].ring.slice(0, 3);
const cameras = [[-118.39, -56.52], [-104, -73], [-117, -40],
  [-97, -90], [85, -25], [-20, 100]];
let map, layer, day, selected = 0;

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
  $("#delftTime").onclick = () => change({
    date: "2026-12-20", timeZone: "Europe/Amsterdam", startTime: "14:40", cameraM: 1.65,
  });
  slider.oninput = () => change({ startTime: day[slider.valueAsNumber].label.slice(0, 5) });
  if (window.Astronomy) {
    Astronomy.DefineStar(Astronomy.Body.Star1, 42 / 60 + 44.330 / 3600, 41 + 16 / 60 + 7.50 / 3600, 2500000);
  }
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

function draw(plan) {
  layer.clearLayers();
  $("#cameras").replaceChildren();
  const minute = day[slider.valueAsNumber];
  $("#roofTime").textContent = `${plan.date} ${minute.label} · ${plan.timeZone}`;
  const target = corners.find(point => point[2] === plan.elevationM);
  const anchor = latLon(target);
  L.polyline([anchor, latLon(cameras[selected])], { color: "#153a40", dashArray: "5 4", interactive: false }).addTo(layer);
  const height = () => plan.cameraM - 1.6;
  function check(point) {
    const ll = latLon(point);
    const site = viewpoint(plan, ...ll, height);
    const result = alignment(plan, site, minute.time);
    const wall = obstruction(point, site.eye, target, buildings);
    const blocked = wall.startsWith("건물 가림") || result.state.endsWith("가림");
    const unknown = wall.startsWith("자료 부족") || result.state === "자료 부족" || result.state.endsWith("미확인");
    const color = blocked ? "#ce4421" : unknown ? "#798692" : result.error !== undefined ? "#008074" : "white";
    return { ll, site, result, wall, blocked, unknown, color };
  }
  const [x, y] = cameras[selected];
  let count = 0, missing = 0;
  for (let dx = -5; dx <= 5; dx++) for (let dy = -5; dy <= 5; dy++) {
    const { ll, result, blocked, unknown } = check([x + dx, y + dy]);
    if (blocked) continue;
    if (unknown) missing++;
    else if (result.error !== undefined) {
      count++;
      L.circleMarker(ll, { radius: 3, color: "#008074", interactive: false }).addTo(layer);
    }
  }
  $("#coverage").textContent = `선택점 주변 1 m 간격 · 121곳 중 구도 후보 ${count}곳 · 자료 부족 ${missing}곳`;
  for (const [i, point] of cameras.entries()) {
    const { ll, site, result, wall, blocked, unknown, color } = check(point);
    const dot = L.circleMarker(ll, { radius: 5, fillColor: color, fillOpacity: 1,
      color: "#153a40", weight: selected === i ? 3 : 1 }).addTo(layer);
    const button = document.createElement("button");
    button.textContent = `${i + 1}번`;
    button.title = `${wall} · 구도 ${result.state}`;
    button.setAttribute("aria-pressed", selected === i);
    button.onclick = () => {
      selected = i;
      if (!map.getBounds().contains(ll)) map.panTo(ll);
      draw(plan);
      $("#cameras").children[i].focus({ preventScroll: true });
    };
    $("#cameras").append(button);
    dot.bindTooltip(`${i + 1}번 · ${button.title}`).on("click", button.onclick);
    if (unknown && !blocked) L.polyline([[ll[0] - 0.000035, ll[1] - 0.000055],
      [ll[0] + 0.000035, ll[1] + 0.000055]], { color: "#153a40", weight: 2, interactive: false }).addTo(layer);
    if (selected === i) {
      const visible = preview(plan, result);
      $("#sightline").textContent = `${i + 1}번 · ${wall} · 구도 ${result.state} · 방위 ${site.az.toFixed(1)}° / 고도 ${site.alt.toFixed(1)}°` +
        (visible ? "" : result.azimuth === undefined ? " · 계산 범위 밖" : " · 천체 중심은 화면 밖");
    }
  }
}

function update() {
  const opening = panel.hidden;
  panel.hidden = fields.foreground.value !== "building";
  if (panel.hidden) return;
  if (!map) setup();
  if (opening) {
    map.invalidateSize();
    $("#zoomAll").click();
  }
  layer.clearLayers();
  const plan = readPlan();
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
  if (slider.dataset.date !== plan.date || slider.dataset.zone !== plan.timeZone) {
    day = localMinutes(plan.date, plan.timeZone);
    slider.dataset.date = plan.date;
    slider.dataset.zone = plan.timeZone;
  }
  slider.max = day.length - 1;
  if (day[slider.valueAsNumber]?.label.slice(0, 5) !== plan.startTime) {
    slider.value = Math.max(0, day.findIndex(row => row.label === plan.startTime));
  }
  draw(plan);
}

form.addEventListener("planchange", update);
fields.foreground.addEventListener("change", () => {
  if (!panel.hidden) panel.scrollIntoView();
});
update();
