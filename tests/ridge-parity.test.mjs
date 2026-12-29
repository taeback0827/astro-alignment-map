import test from "node:test";
import assert from "node:assert/strict";
import Astronomy from "../vendor/astronomy-engine/astronomy.browser.min.js";
import { pixel, rayPosition, ridge, skyLimit, terrain } from "../alignment.js";

globalThis.Astronomy = Astronomy;

const rad = Math.PI / 180;
const earth = 6371000;
const degree = 180 / Math.PI;
const world = { regions: [[-180, -85, 180, 85]], name: "전세계" };

// main의 느린 경로(격자 절단 + rayPosition + pixel)를 그대로 옮긴 참고 구현.
function referenceCuts(phi, lon, bearing, end, grid, zoom) {
  const arc = end / earth;
  const sin = Math.sin(phi), cos = Math.cos(phi);
  const north = cos * Math.cos(bearing);
  const east = Math.sin(bearing);
  const cuts = [end];
  if (grid) for (let m = 30; m < end; m += 30) cuts.push(m);
  const step = 2 * Math.PI / (256 * 2 ** zoom);
  const x0 = lon * rad / step;
  const x1 = x0 + Math.atan2(east * Math.sin(arc), cos * Math.cos(arc) - sin * Math.cos(bearing) * Math.sin(arc)) / step;
  for (let x = Math.floor(Math.min(x0, x1)) + 1; x < Math.max(x0, x1); x++) {
    const t = Math.tan((x - x0) * step);
    cuts.push(earth * Math.atan(cos * t / (east + sin * Math.cos(bearing) * t)));
  }
  const z = a => sin * Math.cos(a) + north * Math.sin(a);
  const turn = Math.atan(north / sin);
  const values = [sin, z(arc)];
  if (turn > 0 && turn < arc) values.push(z(turn));
  const low = Math.atanh(Math.min(...values)) / step;
  const high = Math.atanh(Math.max(...values)) / step;
  for (let y = Math.floor(low) + 1; y < high; y++) {
    const level = Math.tanh(y * step);
    const root = Math.sqrt(north * north - (level - sin) * (level + sin));
    const q = north + (north < 0 ? -root : root);
    for (const t of [(level - sin) / q, q / (level + sin)]) {
      const m = 2 * earth * Math.atan(t);
      if (m > 0 && m < end) cuts.push(m);
    }
  }
  return cuts.sort((a, b) => a - b);
}
function cellPixel(lat, lon, zoom) {
  const width = 256 * 2 ** zoom;
  return [Math.floor((lon + 180) / 360 * width), Math.floor((1 - Math.asinh(Math.tan(lat * rad)) / Math.PI) / 2 * width)];
}
const referenceElevation = (angle, height, eye) =>
  Math.atan2((earth + height) * Math.cos(angle) - earth - eye, (earth + height) * Math.sin(angle)) / rad;
function referenceRidge(site, az, cells) {
  const bearing = az * rad, zoom = site.height.zoom;
  const cuts = referenceCuts(site.lat * rad, site.lon, bearing, skyLimit(site) - 1e-6, true, zoom);
  let start = 0, alt = -90, peak, peakHeight, missing = false;
  for (const stop of cuts) {
    if (stop - start < 1e-6) continue;
    const { lat, lon } = rayPosition(site, bearing, (start + stop) / 2 / earth);
    if (cells) {
      cells.push(cellPixel(lat, lon, zoom));
    }
    const height = site.height(lat, lon, true);
    if (!Number.isFinite(height)) missing = true;
    else {
      const angle = referenceElevation(start / earth, height, site.eye);
      if (angle > alt) { alt = angle; peak = start; peakHeight = height; }
    }
    start = stop;
  }
  if (peak === undefined) return { missing, edges: [] };
  const { lat, lon } = rayPosition(site, bearing, peak / earth);
  return { missing, edges: [alt], point: [lat, lon, peakHeight] };
}

function source(id, spacingM, zoom, readTile, datum = "시험 표고", coverage = world) {
  return {
    id, provider: "mock", providerName: "모의 공급처", name: id.toUpperCase(), label: `${id.toUpperCase()} ${spacingM} m`,
    spacingM, kind: "ground", kindLabel: "지면", datum, updated: "2026-12", terms: "시험 이용 조건",
    coverage, zoom, calls: [], readTile,
  };
}
function tileReader(seed, rule = () => null, heightFn) {
  const memo = new Map();
  return async function (x, y) {
    this.calls.push([x, y]);
    const key = `${this.id}:${x}:${y}`;
    if (!memo.has(key)) {
      const denied = rule(x, y);
      if (denied === "missing") memo.set(key, { status: "missing", reason: "자료 없음" });
      else if (denied === "temporary") memo.set(key, { status: "temporary", reason: "요청 시간 초과" });
      else {
        const cells = new Float32Array(65536);
        for (let i = 0; i < 65536; i++) {
          cells[i] = heightFn ? heightFn(x, y, i) : 100 + ((i * 37 + x * 11 + y * 13 + seed) % 240);
        }
        memo.set(key, { status: "ok", cells });
      }
    }
    return memo.get(key);
  };
}
function gradient(basePy) {
  return (x, y, i) => 100 + ((y * 256 + Math.floor(i / 256)) - basePy) * 50;
}
const provider = sources => ({ sources, providers: [{ id: "mock", name: "모의 공급처", sources }] });
const site = (height, lat, lon) => ({ lat, lon, eye: 901.6, distance: 0, height });
async function drain(height) { while (await height.load()) {} }
function tileCenter(tx, ty, zoom) {
  const width = 256 * 2 ** zoom;
  return [Math.atan(Math.sinh(Math.PI * (1 - 2 * (ty * 256 + 128) / width))) * degree,
    (tx * 256 + 128) / width * 360 - 180];
}
// 프리페치 3x3 바깥의 새 타일 16개로 fineProbes를 채운다.
function ringAround(lat, lon, zoom, count = 16) {
  const [px, py] = pixel(lat, lon, zoom);
  const size = 2 ** zoom, cx = Math.floor(px / 256), cy = Math.floor(py / 256);
  const out = [];
  for (let r = 2; out.length < count && r < 14; r++) {
    for (let dy = -r; dy <= r && out.length < count; dy++) {
      for (let dx = -r; dx <= r && out.length < count; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const tx = cx + dx, ty = cy + dy;
        if (tx < 0 || ty < 0 || tx >= size || ty >= size) continue;
        const [tlat, tlon] = tileCenter(tx, ty, zoom);
        if (tlat <= -85 || tlat >= 85) continue;
        out.push([tx, ty]);
      }
    }
  }
  return out;
}
async function probe(height, tiles, zoom, load = true) {
  for (const [tx, ty] of tiles) {
    const [lat, lon] = tileCenter(tx, ty, zoom);
    height(lat, lon, true);
  }
  if (load) await drain(height);
}
async function warm(height, lat, lon, zoom, load = true) {
  await probe(height, ringAround(lat, lon, zoom), zoom, load);
}
function nextUp(x) {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, x);
  const bits = view.getBigUint64(0);
  view.setBigUint64(0, x >= 0 ? bits + 1n : bits - 1n);
  return view.getFloat64(0);
}
const nextDown = x => -nextUp(-x);
// 범위 상자 안의 타일만 골라 fineProbes를 채운다.
async function warmInside(height, lat, lon, zoom, box) {
  const [px, py] = pixel(lat, lon, zoom);
  const size = 2 ** zoom, cx = Math.floor(px / 256), cy = Math.floor(py / 256);
  const tiles = [];
  for (let r = 2; tiles.length < 16 && r < 40; r++) {
    for (let dy = -r; dy <= r && tiles.length < 16; dy++) {
      for (let dx = -r; dx <= r && tiles.length < 16; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const tx = cx + dx, ty = cy + dy;
        if (tx < 0 || ty < 0 || tx >= size || ty >= size) continue;
        const [tlat, tlon] = tileCenter(tx, ty, zoom);
        if (tlon <= box[0] + 1e-6 || tlon >= box[2] - 1e-6 || tlat <= box[1] + 1e-6 || tlat >= box[3] - 1e-6) continue;
        tiles.push([tx, ty]);
      }
    }
  }
  await probe(height, tiles, zoom);
}
// x 교차 하나를 targetM에 오도록 사이트 경도를 정한다.
function placeX(lat, az, targetM, zoom) {
  const bearing = az * rad, phi = lat * rad, caz = Math.cos(bearing), east = Math.sin(bearing);
  const st = 2 * Math.PI / (256 * 2 ** zoom), arc = targetM / earth;
  const dx = Math.atan2(east * Math.sin(arc), Math.cos(phi) * Math.cos(arc) - Math.sin(phi) * caz * Math.sin(arc)) / st;
  const line = Math.floor(138.85 * rad / st + dx);
  return (line - dx) * st / rad;
}
// 고정한 위도선의 교차 거리가 targetM이 되도록 위도를 이분 탐색한다.
function placeY(latGuess, az, targetM, zoom) {
  const bearing = az * rad, step = 2 * Math.PI / (256 * 2 ** zoom), a = targetM / earth, caz = Math.cos(bearing);
  const ycAt = lat => {
    const phi = lat * rad, sin = Math.sin(phi), cos = Math.cos(phi);
    const z = sin * Math.cos(a) + cos * caz * Math.sin(a);
    return Math.abs(z) < 1 ? Math.atanh(z) / step : null;
  };
  const yc0 = ycAt(latGuess);
  if (yc0 === null) return null;
  const yy = Math.round(yc0);
  let lo = latGuess - 1e-3, hi = latGuess + 1e-3;
  let flo = ycAt(lo), fhi = ycAt(hi);
  if (flo === null || fhi === null) return null;
  flo -= yy; fhi -= yy;
  if (flo * fhi > 0) return null;
  for (let i = 0; i < 80; i++) {
    const mid = (lo + hi) / 2, v = ycAt(mid) - yy;
    if (v === null) return null;
    if (Math.abs(v) < 1e-13) return mid;
    if (flo * v <= 0) { hi = mid; fhi = v; } else { lo = mid; flo = v; }
  }
  return (lo + hi) / 2;
}
function assertClose(actual, expected, path = "value") {
  if (typeof expected === "number") {
    assert.ok(Math.abs(actual - expected) <= 1e-12, `${path}: ${actual} vs ${expected}`);
    return;
  }
  if (Array.isArray(expected)) {
    assert.ok(Array.isArray(actual) && actual.length === expected.length, `${path}: length`);
    expected.forEach((v, i) => assertClose(actual[i], v, `${path}[${i}]`));
    return;
  }
  if (expected && typeof expected === "object") {
    assert.deepEqual(Object.keys(actual).sort(), Object.keys(expected).sort(), `${path}: keys`);
    for (const k of Object.keys(expected)) assertClose(actual[k], expected[k], `${path}.${k}`);
    return;
  }
  assert.equal(actual, expected, path);
}
function assertSameState(fast, ref, label) {
  assert.equal(fast.provisionalCount, ref.provisionalCount, `${label}: provisionalCount`);
  assert.equal(fast.notice, ref.notice, `${label}: notice`);
  assert.equal(fast.status, ref.status, `${label}: status`);
  assert.equal(fast.zoom, ref.zoom, `${label}: zoom`);
  assert.deepEqual(JSON.parse(JSON.stringify(fast.selection)), JSON.parse(JSON.stringify(ref.selection)), `${label}: selection`);
  assert.deepEqual(fast.selection, ref.selection, `${label}: selection refs`);
}
// 같은 지형 두 벌을 같은 순서로 준비하고, 빠른 ridge와 참고 구현을 칸·값·기록까지 비교한다.
async function compareRays(fast, ref, rays, label) {
  for (const { lat, lon, az } of rays) {
    const fastSite = site(fast, lat, lon);
    const refSite = site(ref, lat, lon);
    const cells = [];
    const original = fast.cellValue;
    if (original) fast.cellValue = (cx, cy, zoom) => { cells.push([cx, cy]); return original(cx, cy, zoom); };
    const actual = ridge(fastSite, az);
    if (original) fast.cellValue = original;
    const expectedCells = [];
    const expected = referenceRidge(refSite, az, expectedCells);
    const where = `${label} (${lat},${lon} az=${az})`;
    assertClose(actual, expected, where);
    if (original && cells.length) assert.deepEqual(cells, expectedCells, `${where}: cells`);
  }
}

test("생성한 촬영지에서 능선 값과 격자 칸이 참고 구현과 같다", async () => {
  let value = 277;
  const rnd = () => (value = (value * 1664525 + 1013904223) >>> 0) / 4294967296;
  const randomAz = Array.from({ length: 4 }, () => rnd() * 360);
  const make = zoom => provider([
    source("fine", 5, zoom[0], tileReader(0, () => null, gradient(Math.floor(pixel(35.345, 138.85, zoom[0])[1])))),
    source("coarse", 60, zoom[1], tileReader(7)),
  ]);
  // 낮은 줌에서 넓게: 양 반구, 위도 84도, 180도 양쪽, 격자선 위와 1 ULP 옆.
  const zoom = [12, 10];
  const fast = await terrain(35.25, 138.85, make(zoom));
  const ref = await terrain(35.25, 138.85, make(zoom));
  await warm(fast, 35.25, 138.85, zoom[0]); await warm(ref, 35.25, 138.85, zoom[0]);
  const near = v => [v, nextUp(v), -nextUp(-v)];
  const rays = [];
  for (const lat of [0, ...near(35.345), ...near(-35.345), 84, -84]) {
    for (const az of [0, 90, 180, 270]) rays.push({ lat, lon: 138.85, az });
    rays.push({ lat, lon: -179.995, az: 90 }, { lat, lon: 179.995, az: 270 });
    rays.push({ lat, lon: 135, az: randomAz[0] });
  }
  for (const lon of [...near(135), ...near(-135), 180, -180, 179.999999]) {
    rays.push({ lat: 35.345, lon, az: 270 }, { lat: -35.345, lon, az: 0 });
  }
  for (let i = 0; i < 6; i++) {
    rays.push({ lat: rnd() * 168 - 84, lon: rnd() * 360 - 180, az: rnd() * 360 });
  }
  // 위험한 방위: N/E/S/W에서 1e-6~0.1도 사이(스치기·정점 경계 포함)
  for (const base of [0, 90, 180, 270]) {
    for (const d of [-0.05, -0.001, -1e-5, -1e-6, 0, 1e-6, 1e-5, 0.001, 0.05]) {
      rays.push({ lat: 35.345, lon: 138.85, az: (base + d + 360) % 360 });
    }
    for (const d of [-0.05, -1e-4, 1e-6, 0.05]) {
      rays.push({ lat: -35.345, lon: 138.85, az: (base + d + 360) % 360 });
    }
  }
  // 교차가 30 m 절단이나 다른 교차에 1e-9~1e-2 m 이내로 붙는 사이트
  for (const delta of [0, 1e-9, -1e-6, 1e-2]) {
    rays.push({ lat: 35.345, lon: placeX(35.345, 100, 90 + delta, 12), az: 100 });
    const ylat = placeY(35.345, 100, 90 + delta, 12);
    if (ylat !== null && Math.abs(ylat) < 84) rays.push({ lat: ylat, lon: 138.85, az: 100 });
    const step = 2 * Math.PI / (256 * 2 ** 12);
    const phi = 35.345 * rad, sin = Math.sin(phi), cos = Math.cos(phi), caz = Math.cos(100 * rad), north = cos * caz;
    const line = Math.round(Math.atanh(sin) / step) + 3;
    const level = Math.tanh(line * step);
    const det = north * north - (level - sin) * (level + sin);
    if (det >= 0) {
      const root = Math.sqrt(det), q = north + (north < 0 ? -root : root);
      const my = 2 * earth * Math.atan((level - sin) / q);
      if (my > 1 && my < 14990) rays.push({ lat: 35.345, lon: placeX(35.345, 100, my + delta, 12), az: 100 });
    }
  }
  rays.push({ lat: 35.345, lon: 138.85, az: 45 }, { lat: 35.345, lon: 138.85, az: randomAz[1] });
  await compareRays(fast, ref, rays, "bulk z12");
  await drain(fast); await drain(ref);
  assertSameState(fast, ref, "bulk z12");
});

test("남반구 정점·격자선·아주 가까운 경선에서 칸과 값이 같다", async () => {
  const zoom = [15, 11];
  const basePy = Math.floor(pixel(35.345, 138.85, 15)[1]);
  const make = () => provider([
    source("fine", 5, 15, tileReader(0, () => null, gradient(basePy))),
    source("coarse", 60, 11, tileReader(7)),
  ]);
  const meridional = Math.atan(Math.sinh(900000 * 2 * Math.PI / (256 * 2 ** 15))) * degree;
  const step = 2 * Math.PI / (256 * 2 ** 15);
  const cases = [
    { lat: -35.345, lon: 138.85, az: 90.05 },
    { lat: -35.345, lon: 138.85, az: 270 },
    { lat: -35.345, lon: 138.85, az: 269.92 },
    { lat: 35.345, lon: 135.0, az: 270 },
    { lat: 35.345, lon: 135.0, az: 225 },
    { lat: 0.0, lon: 135.5, az: 0 },
    { lat: 0.0, lon: 135.5, az: 45 },
    { lat: meridional, lon: 138.85, az: 0 },
    { lat: meridional, lon: 138.85, az: 180 },
    { lat: meridional, lon: 135, az: 90 },
    { lat: -meridional, lon: 135, az: 270 },
    { lat: 0, lon: 135, az: 90 },
    { lat: 35.345, lon: -1e-13 * step / rad, az: 180 },
    { lat: 35.345, lon: 1e-13 * step / rad, az: 360 },
  ];
  for (const { lat, lon, az } of cases) {
    const fast = await terrain(35.25, 138.85, make());
    const ref = await terrain(35.25, 138.85, make());
    await warm(fast, lat, lon, 15); await warm(ref, lat, lon, 15);
    await compareRays(fast, ref, [{ lat, lon, az }], `z15 ${lat},${lon} az=${az}`);
    await drain(fast); await drain(ref);
    assertSameState(fast, ref, `z15 ${lat},${lon} az=${az}`);
  }
});

test("여러 자료·누락·실패·같은 줌·180도 경계에서 계획과 기록이 같다", async () => {
  const origin = [35.345, 138.85];
  const [px0, py0] = pixel(origin[0], origin[1], 15);
  const originTile = [Math.floor(px0 / 256), Math.floor(py0 / 256)];
  // 1~3개 자료: 시작 타일 누락으로 계획이 건너뛰는 경우
  for (const spec of [[[5, 15], [10, 15], [60, 11]], [[5, 14], [60, 14]], [[5, 15], [60, 11]]]) {
    const s0Tile = [Math.floor(pixel(origin[0], origin[1], spec[0][1])[0] / 256), Math.floor(pixel(origin[0], origin[1], spec[0][1])[1] / 256)];
    const make = () => provider([
      source("s0", spec[0][0], spec[0][1], tileReader(0, (x, y) => x === s0Tile[0] && y === s0Tile[1] ? "missing" : null)),
      ...spec.slice(1).map(([spacing, zoom], i) => source(`s${i + 1}`, spacing, zoom, tileReader(3 + i))),
    ]);
    const fast = await terrain(origin[0], origin[1], make());
    const ref = await terrain(origin[0], origin[1], make());
    const tiles = ringAround(origin[0], origin[1], spec[0][1]);
    await probe(fast, tiles, spec[0][1], false);
    await probe(ref, tiles, spec[0][1], false);
    await compareRays(fast, ref, [0, 60, 120, 180, 240, 300].map(az => ({ lat: origin[0], lon: origin[1], az })),
      `multi ${spec[0][0]}/${spec[1][0]}`);
    assertSameState(fast, ref, `multi ${spec[0][0]}/${spec[1][0]}`);
  }
  // finer 자료가 더 낮은 줌이고 일시 실패가 섞인 경우
  {
    const make = () => provider([
      source("s0", 10, 14, tileReader(0, (x, y) => (x + y) % 5 === 0 ? "missing" : (x * 7 + y) % 11 === 1 ? "temporary" : null)),
      source("s1", 10, 15, tileReader(7)),
    ]);
    const fast = await terrain(origin[0], origin[1], make());
    const ref = await terrain(origin[0], origin[1], make());
    await warm(fast, origin[0], origin[1], 14); await warm(ref, origin[0], origin[1], 14);
    await compareRays(fast, ref, [0, 90, 180, 270].map(az => ({ lat: origin[0], lon: origin[1], az })), "loaded dz");
    await drain(fast); await drain(ref);
    assert.equal(fast.zoom, 15);
    assertSameState(fast, ref, "loaded dz");
  }
  // 180도 경계: 경계 너머 타일의 캐시 키가 (0, ty + 1) 계획과 겹치지 않아야 한다.
  {
    const make = () => provider([
      source("edge", 5, 15, tileReader(0, () => null, x => x === 0 ? 3000 : 100)),
      source("coarse", 60, 11, tileReader(7)),
    ]);
    const fast = await terrain(35.25, -179.995, make());
    const ref = await terrain(35.25, -179.995, make());
    const [, py] = pixel(35.25, -179.995, 15);
    const tileRow = Math.floor(py / 256);
    const latNorth = Math.atan(Math.sinh(Math.PI * (1 - 2 * ((tileRow - 1) * 256 + 128) / (256 * 2 ** 15)))) * degree;
    const [, pyE] = pixel(latNorth, 179.995, 15);
    const rowE = Math.floor(pyE / 256);
    const tiles = [
      [2, tileRow - 1], [2, tileRow], [3, tileRow - 1], [3, tileRow],
      [2, tileRow - 2], [3, tileRow + 1], [4, tileRow - 1], [4, tileRow],
      [32765, rowE - 2], [32766, rowE - 2], [32767, rowE - 2], [32765, rowE - 1],
      [32766, rowE - 1], [32767, rowE - 1], [32766, rowE], [32767, rowE],
      [2, tileRow + 1], [3, tileRow + 2],
    ];
    await probe(fast, tiles, 15); await probe(ref, tiles, 15);
    const [pxO, pyO] = pixel(35.25, -179.995, 15);
    const cellO = cellPixel(35.25, -179.995, 15);
    if (fast.cellValue) fast.cellValue(cellO[0], cellO[1], 15);
    if (ref.cellValue) ref.cellValue(cellO[0], cellO[1], 15);
    await compareRays(fast, ref, [{ lat: latNorth, lon: 179.995, az: 90 }], "antimeridian cache");
    assertSameState(fast, ref, "antimeridian cache");
  }
});

test("짧은 구간·스치는 기울기·범위 경계 재현", async () => {
  const cases = [
    { name: "y double z15", lat: 35.344990780644565, lon: 138.85, azs: [90.01], zoom: [15, 11],
      height: (px, py) => 100 + (((px * 17 + py * 53) & 255) * 3) },
    { name: "x double z15", lat: 35.345, lon: 138.84997844118755, azs: [0.001], zoom: [15, 11],
      height: px => px === 7429744 ? 2000 : 100 },
    { name: "y drop south z11", lat: -35.344815285349625, lon: 138.85, azs: [89.99], zoom: [11, 10],
      height: (px, py) => py === 317232 ? 2000 : 100 },
    { name: "x drop z11", lat: 35.345, lon: 138.849335294277, azs: [359.999], zoom: [11, 10],
      height: px => px === 464358 ? 2000 : 100 },
    { name: "grazing north z15", lat: 84.89999750703757, lon: 138.85, azs: [90.0001], zoom: [15, 11],
      height: (px, py) => px === 7429814 && py === 40213 ? 2000 : 100 },
    { name: "grazing south z15", lat: -84.89999750703757, lon: 138.85, azs: [89.9999], zoom: [15, 11],
      height: (px, py) => px === 7429814 && py === 8348394 ? 2000 : 100 },
    { name: "high latitude z15 north", lat: 84.98999243398605, lon: 137.305114426994, azs: [88.46065520288028], zoom: [15, 11],
      height: (px, py) => px === 7429743 && py === 15928 ? 3000 : 100 },
    { name: "high latitude z15 south", lat: -84.98999226716387, lon: 137.30511443197196, azs: [91.53941562640944], zoom: [15, 11],
      height: (px, py) => px === 7429743 && py === 8372679 ? 3000 : 100 },
    { name: "high latitude z18 north", lat: 84.98999899262422, lon: 137.30511504508922, azs: [88.46065520288028], zoom: [18, 14],
      height: (px, py) => px === 59437948 && py === 127417 ? 3000 : 100 },
    { name: "high latitude z11 north", lat: 84.98990581563305, lon: 137.30481916311555, azs: [88.46047759576247], zoom: [11, 10],
      height: (px, py) => px === 464358 && py === 996 ? 3000 : 100 },
  ];
  for (const c of cases) {
    const make = () => provider([
      source("fine", 5, c.zoom[0], tileReader(0, () => null,
        (x, y, i) => c.height(x * 256 + (i & 255), y * 256 + Math.floor(i / 256)))),
      source("coarse", 60, c.zoom[1], tileReader(7)),
    ]);
    const fast = await terrain(c.lat, c.lon, make());
    const ref = await terrain(c.lat, c.lon, make());
    await warm(fast, c.lat, c.lon, c.zoom[0]); await warm(ref, c.lat, c.lon, c.zoom[0]);
    await compareRays(fast, ref, c.azs.map(az => ({ lat: c.lat, lon: c.lon, az })), c.name);
    await drain(fast); await drain(ref);
    assertSameState(fast, ref, c.name);
  }
  // 범위 상자 경계가 타일 경계와 겹치거나 1 ULP 밖인 경우
  const coverageCase = async (name, box, origin, rays, heightFn = () => 500) => {
    const coverage = { regions: [box], name: "시험" };
    const make = () => provider([
      source("fine", 5, 15, tileReader(0, () => null,
        (x, y, i) => heightFn(x * 256 + (i & 255), y * 256 + Math.floor(i / 256))), "시험 표고", coverage),
      source("coarse", 60, 11, tileReader(7), "시험 표고", coverage),
    ]);
    const fast = await terrain(origin[0], origin[1], make());
    const ref = await terrain(origin[0], origin[1], make());
    await warmInside(fast, origin[0], origin[1], 15, box);
    await warmInside(ref, origin[0], origin[1], 15, box);
    await compareRays(fast, ref, rays, name);
    await drain(fast); await drain(ref);
    assertSameState(fast, ref, name);
  };
  {
    const box = [135, 30, 145, 40];
    const pyRow = Math.floor(pixel(35.345, 135, 15)[1]);
    await coverageCase("box west edge", box, [35.345, 135.005],
      [{ lat: 35.345, lon: nextDown(135), az: 0.01 }],
      (px, py) => px === 7340032 && Math.abs(py - pyRow) <= 5 ? 3000 : 500);
  }
  {
    const box = [130, -45, 145, 0];
    await coverageCase("box equator edge", box, [-0.005, 138.85],
      [{ lat: 1e-20, lon: placeX(1e-20, 89.99, 1e-5, 15), az: 89.99 }],
      (px, py) => py === 4194304 ? 2000 : 100);
  }
  {
    const width = 256 * 2 ** 15;
    const pyEdge = Math.floor(pixel(-35.345, 138.85, 15)[1] / 256) * 256;
    const edge = Math.atan(Math.sinh(Math.PI * (1 - 2 * pyEdge / width))) * degree;
    const box = [130, -45, 145, edge];
    const siteLat = nextUp(nextUp(edge));
    await coverageCase("box tile edge", box, [edge - 0.005, 138.85],
      [{ lat: siteLat, lon: placeX(siteLat, 89.994, 1e-5, 15), az: 89.994 }],
      (px, py) => py === pyEdge ? 2000 : 100);
  }
});
