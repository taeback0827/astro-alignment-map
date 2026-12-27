import { pixel, terrain } from "./alignment.js";
import { pointLabel } from "./points.js";

const zoom = 15, width = 256 * 2 ** zoom;
const size = 320;
const [cx, cy] = pixel(35.3628, 138.7309, zoom);
const left = cx - size / 2, top = cy - size / 2;
const peak = { latitude: 35.360738, longitude: 138.727373, elevationM: 3776 };
const el = id => document.getElementById(id);
const inside = (x, y) => x >= 0 && y >= 0 && x < size && y < size;
const coordinates = p => `${p.latitude}°, ${p.longitude}°`;
const isPeak = p => p?.latitude === peak.latitude && p.longitude === peak.longitude;

function locate(point) {
  const [x, y] = pixel(point.latitude, point.longitude, zoom);
  return [x - left, y - top];
}

// Z15 셀 중앙으로 역투영. 검봉 기준점과 직접 입력한 좌표는 그대로 사용
export function summitPoint(x, y) {
  if (!Number.isInteger(x) || !Number.isInteger(y) || !inside(x, y)) return null;
  const latitude = Math.atan(Math.sinh(Math.PI * (1 - 2 * (top + y + .5) / width))) * 180 / Math.PI;
  const longitude = (left + x + .5) * 360 / width - 180;
  return { latitude: +latitude.toFixed(7), longitude: +longitude.toFixed(7) };
}

export async function summitGrid(pack, signal) {
  if (!pack) throw new Error("후지산 ZIP이 필요합니다.");
  const height = await terrain(peak.latitude, peak.longitude, { pack, signal });
  for (let x = left >> 8; x <= (left + size - 1) >> 8; x++) {
    for (let y = top >> 8; y <= (top + size - 1) >> 8; y++) height.wordAt(x * 256, y * 256);
  }
  await height.load();
  const axis = Array.from({ length: size }, (_, i) => summitPoint(i, i));
  const cells = axis.map(row => axis.map(col => height(row.latitude, col.longitude)));
  if (!cells.some(row => row.some(Number.isFinite))) throw new Error("정상부 표고를 읽을 수 없습니다.");
  return { cells, height };
}

// 북서광 음영과 20 m 등고선. 결측은 빈 칸으로 유지
function relief(cells, base = 3430, range = 340) {
  const layer = document.createElement("canvas");
  const width = layer.width = cells[0].length;
  const rows = layer.height = cells.length;
  const ctx = layer.getContext("2d");
  const image = ctx.createImageData(width, rows);
  for (let y = 0; y < rows; y++) for (let x = 0; x < width; x++) {
    const z = cells[y][x];
    if (!Number.isFinite(z)) continue;
    const west = cells[y][x - 1] ?? z, north = cells[y - 1]?.[x] ?? z;
    const slope = (cells[y][x + 1] ?? z) - west + (cells[y + 1]?.[x] ?? z) - north;
    const contour = [west, north].some(h => Math.floor(h / 20) !== Math.floor(z / 20));
    const shade = Math.max(-55, Math.min(55, 5 * slope)) - (contour ? 32 : 0);
    const t = Math.max(0, Math.min(1, (z - base) / range));
    image.data.set([51 + 196 * t + shade, 107 + 109 * t + shade, 120 + 44 * t + shade, 255], (y * width + x) * 4);
  }
  ctx.putImageData(image, 0, 0);
  return layer;
}

// 이미 읽은 Z15 타일만 그린다. 배경 표시가 시선 판정에 필요한 타일 목록을 바꾸지 않는다.
export function surveyRelief(L, map, sites, height) {
  const ground = sites.map(site => site.ground).filter(Number.isFinite);
  if (!ground.length || !height.cachedElevation) return null;
  const box = L.latLngBounds(sites.map(s => [s.lat, s.lon]));
  const nw = map.project(box.getNorthWest(), zoom).floor();
  const se = map.project(box.getSouthEast(), zoom).ceil();
  const width = se.x - nw.x, rows = se.y - nw.y;
  if (width <= 0 || rows <= 0 || width > 1024 || rows > 768) return null;
  const cells = Array.from({length:rows}, (_, y) =>
    Array.from({length:width}, (_, x) => height.cachedElevation(nw.x + x, nw.y + y)));
  const min = Math.min(...ground), range = Math.max(60, Math.max(...ground) - min);
  const layer = relief(cells, min, range);
  const bounds = [map.unproject(nw, zoom), map.unproject(se, zoom)];
  return L.imageOverlay(layer.toDataURL(), bounds, {
    opacity:.8, className:"surveyRelief", pane:"tilePane", interactive:false,
    alt:"일본 국토지리원 표고를 가공한 검사 구역 지형",
  });
}

export function summitPicker(points, useFujiData) {
  const dialog = el("summitPicker"), map = el("summitMap"), panel = el("fujiData");
  const status = el("summitStatus"), level = el("summitZoom");
  const mode = el("summitHeight"), manual = el("summitManual"), apply = el("summitApply");
  const home = panel.nextElementSibling;
  let data, controller, layer, height, selected, panelOpen;
  let x0, y0, span;

  function view() {
    span = size / Number(level.value);
    const [x, y] = selected ? locate(selected) : [size / 2, size / 2];
    const origin = v => Math.max(0, Math.min(size - span, v - span / 2));
    x0 = origin(x);
    y0 = origin(y);
    el("summitScale").textContent = `북쪽 ↑ · 가로 약 ${Math.round(span * 3.9)} m`;
    draw();
  }

  function draw() {
    if (!layer) return;
    const ctx = map.getContext("2d");
    const w = map.width;
    ctx.clearRect(0, 0, w, w);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(layer, x0, y0, span, span, 0, 0, w, w);
    function mark(point, triangle) {
      const [x, y] = locate(point);
      const u = (x + .5 - x0) * w / span, v = (y + .5 - y0) * w / span;
      ctx.beginPath();
      if (triangle) {
        ctx.moveTo(u, v - 17); ctx.lineTo(u - 16, v + 12); ctx.lineTo(u + 16, v + 12); ctx.closePath();
      } else {
        ctx.moveTo(u - 30, v); ctx.lineTo(u + 30, v);
        ctx.moveTo(u, v - 30); ctx.lineTo(u, v + 30);
      }
      ctx.lineWidth = 12;
      ctx.strokeStyle = "#152d38";
      ctx.stroke();
      ctx.lineWidth = 6;
      ctx.strokeStyle = triangle ? "#fff" : "#ffce22";
      ctx.stroke();
    }
    mark(peak, true);
    if (selected) mark(selected, false);
  }

  function update() {
    const dem = selected && height?.(selected.latitude, selected.longitude);
    const atPeak = isPeak(selected);
    mode.disabled = !selected;
    mode.querySelector('[value="reference"]').disabled = !atPeak;
    mode.querySelector('[value="dem"]').disabled = !Number.isFinite(dem);
    const entered = mode.value === "manual";
    manual.labels[0].hidden = !entered;
    const elevationM = entered ? (manual.validity.valid ? manual.valueAsNumber : undefined) :
      mode.value === "reference" && atPeak ? peak.elevationM : dem;
    apply.disabled = !selected || !Number.isFinite(elevationM);
    const cell = Number.isFinite(dem) ? `${height.sourceAt(selected.latitude, selected.longitude)} ${dem.toFixed(1)} m` : "격자 표고 미확인";
    const chosen = apply.disabled ? "해발 확인 필요" : `계산 ${elevationM} m`;
    el("summitReadout").textContent = selected ? `${coordinates(selected)} · ${cell} · ${chosen}` : "검봉 또는 지도에서 한 점을 선택하세요.";
    if (apply.disabled) return;
    const source = entered ? "후지산 직접 입력" : mode.value === "reference" ? "후지산 검봉 기준점" :
      `후지산 ${height.sourceAt(selected.latitude, selected.longitude)}`;
    return { ...selected, elevationM, foreground: "mountain", source };
  }

  function pick(x, y) {
    if (!layer || !inside(x, y)) return;
    selected = summitPoint(x, y);
    mode.value = "dem";
    manual.value = "";
    if (x < x0 || x >= x0 + span || y < y0 || y >= y0 + span) view();
    else draw();
    update();
  }

  async function load(pack) {
    controller?.abort();
    controller = new AbortController();
    const { signal } = controller;
    height = layer = null;
    map.dataset.ready = "false";
    el("summitTerrain").hidden = true;
    el("summitPeakInfo").textContent = `${coordinates(peak)} · 검봉 기준 3,776 m`;
    update();
    if (!pack) {
      panel.open = true;
      status.textContent = "분화구 지도에는 후지산 ZIP이 필요합니다. 아래에서 불러오거나 고해상도를 선택하세요.";
      return;
    }
    status.textContent = "정상부 표고를 읽는 중입니다.";
    try {
      const grid = await summitGrid(pack, signal);
      if (signal.aborted) return;
      layer = relief(grid.cells);
      height = grid.height;
      const h = height(peak.latitude, peak.longitude);
      el("summitPeakInfo").textContent += Number.isFinite(h) ?
        ` · 격자 ${h.toFixed(1)} m (차이 ${(peak.elevationM - h).toFixed(1)} m)` : " · 격자 표고 미확인";
      status.textContent = "일본 국토지리원 Z15 · 격자 간격 약 3.9 m · 등고 간격 20 m · 높은 곳은 모래색, 낮은 곳은 청록색입니다.";
      panel.open = !!pack.warning;
      view();
      update();
      el("summitTerrain").hidden = false;
      map.dataset.ready = "true";
    } catch {
      if (signal.aborted) return;
      height = layer = null;
      panel.open = true;
      status.textContent = "정상부 표고를 읽지 못했습니다. ZIP을 다시 불러오세요.";
      update();
    }
  }

  el("openSummit").onclick = async () => {
    const point = points.current;
    if (!point) return;
    el("summitTitle").textContent = `후지산 정상부 · ${pointLabel(point)} 한 점 고정`;
    el("summitWarning").hidden = !point.shape;
    selected = point.manual && !point.shape && point.foreground === "mountain" && inside(...locate(point)) ?
      { latitude: point.latitude, longitude: point.longitude } : null;
    mode.value = !selected || point.source.startsWith("후지산 DEM") ? "dem" :
      isPeak(selected) && point.elevationM === peak.elevationM && point.source === "후지산 검봉 기준점" ? "reference" : "manual";
    manual.value = mode.value === "manual" ? point.elevationM : "";
    level.value = "1";
    panelOpen = panel.open;
    el("summitPack").append(panel);
    panel.hidden = false;
    data = useFujiData(load);
    status.textContent = "저장된 후지산 자료를 확인하는 중입니다.";
    update();
    dialog.showModal();
    dialog.querySelector(".pickerBody").scrollTop = 0;
    await data.ready;
    if (dialog.open) load(data.pack);
  };
  dialog.onclose = () => {
    controller?.abort();
    height = layer = null;
    el("summitTerrain").hidden = true;
    map.dataset.ready = "false";
    data.connect();
    home.before(panel);
    panel.open = panelOpen;
  };
  el("summitCancel").onclick = () => dialog.close();
  el("summitPeak").onclick = () => {
    selected = peak;
    mode.value = "reference";
    manual.value = "";
    view();
    update();
  };
  level.onchange = view;
  mode.onchange = manual.oninput = update;
  map.onclick = event => {
    const rect = map.getBoundingClientRect();
    pick(x0 + Math.floor((event.clientX - rect.left) * span / rect.width),
      y0 + Math.floor((event.clientY - rect.top) * span / rect.height));
  };
  map.onkeydown = event => {
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
    if (!step) return;
    event.preventDefault();
    const [x, y] = selected ? locate(selected) : [size / 2, size / 2];
    pick(x + step[0], y + step[1]);
  };
  apply.onclick = () => {
    const point = update();
    if (!point) return;
    points.setPoint(point);
    dialog.close();
  };
}
