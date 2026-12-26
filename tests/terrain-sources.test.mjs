import test from "node:test";
import assert from "node:assert/strict";
import { crc32, deflateSync } from "node:zlib";
import { pixel, samplePosition, surveyGrid, terrain } from "../alignment.js";
import { decodeGsiTerrain } from "../terrain-png.js";
import { completeSource, covers, terrainProviders, terrainSourceDetail, terrainSourceText } from "../terrain-sources.js";

const cells = value => new Float32Array(65536).fill(value);

function mockSource(id, spacingM, coverage, value, extra = {}) {
  return {
    id, provider: extra.provider ?? "mock", providerName: extra.providerName ?? "모의 공급처",
    name: id.toUpperCase(), label: `${id.toUpperCase()} ${spacingM} m`, spacingM,
    kind: "ground", kindLabel: "지면", datum: "시험 표고", updated: "2026-12", terms: "시험 이용 조건",
    coverage: { bounds: coverage, name: "시험 구역" },
    zoom: 11, readCell: value,
    async readTile(x, y) {
      this.calls.push([x, y]);
      return { status: "ok", cells: cells(value) };
    },
    calls: [],
    ...extra,
  };
}

const japan = [138.0, 35.0, 139.5, 36.0];
const japanFive = [138.4, 35.2, 138.9, 35.6];
const korea = [126.0, 34.0, 129.0, 38.0];
const insideFive = [35.36, 138.7];
const outsideFive = [35.45, 139.2];
const seoul = [37.55, 127.0];
const nowhere = [10.0, 10.0];

function mockProviders() {
  const a5 = mockSource("a5", 5, japanFive, 5, { provider: "a", providerName: "모의 공급처 A" });
  const a60 = mockSource("a60", 60, japan, 60, { provider: "a", providerName: "모의 공급처 A" });
  const b30 = mockSource("b30", 30, korea, 30, { provider: "b", providerName: "모의 공급처 B" });
  const providers = [
    { id: "a", name: "모의 공급처 A", sources: [a5, a60] },
    { id: "b", name: "모의 공급처 B", sources: [b30] },
  ];
  return { a5, a60, b30, providers };
}

function boundsText(x, y, zoom) {
  const width = 256 * 2 ** zoom;
  const lon = px => px / width * 360 - 180;
  const lat = py => Math.atan(Math.sinh(Math.PI * (1 - 2 * py / width))) * 180 / Math.PI;
  const [west, south, east, north] = [lon(x * 256), lat((y + 1) * 256), lon((x + 1) * 256), lat(y * 256)];
  return `위도 ${south.toFixed(3)}~${north.toFixed(3)}°, 경도 ${west.toFixed(3)}~${east.toFixed(3)}°`;
}

function tileCenter(tx, ty, zoom) {
  const width = 256 * 2 ** zoom;
  const lon = (tx + 0.5) * 256 / width * 360 - 180;
  const lat = Math.atan(Math.sinh(Math.PI * (1 - 2 * (ty + 0.5) * 256 / width))) * 180 / Math.PI;
  return [lat, lon];
}

test("모의 공급처 A 5 m·60 m와 B 30 m에서 실제 선택된 출처와 간격을 확인한다", async () => {
  const { a5, a60, b30, providers } = mockProviders();
  const five = await terrain(...insideFive, { providers });
  assert.equal(five.status, "selected");
  assert.equal(five.selection.source.id, "a5");
  assert.equal(five.selection.source.spacingM, 5);
  assert.equal(five.selection.fallback, null);
  assert.equal(five(...insideFive), 5);
  assert.equal(five.sourceLabel(...insideFive), "A5");
  assert.equal(five.cellSource(...insideFive).spacingM, 5);
  assert.equal(a5.calls.length, 9);
  assert.equal(a60.calls.length, 0);

  const fallback = await terrain(...outsideFive, { providers });
  assert.equal(fallback.status, "fallback");
  assert.equal(fallback.selection.source.id, "a60");
  assert.equal(fallback.selection.source.spacingM, 60);
  assert.equal(fallback.selection.fallback.from.id, "a5");
  assert.equal(fallback.selection.fallback.to.id, "a60");
  assert.equal(fallback.selection.fallback.reason, "coverage");
  assert.equal(fallback(...outsideFive), 60);
  assert.match(fallback.notice, /5 m/);
  assert.match(fallback.notice, /60 m/);
  assert.match(fallback.notice, /범위 밖/);
  assert.match(fallback.notice, /대체/);
  assert.match(terrainSourceText(fallback), /A60/);
  assert.match(terrainSourceText(fallback), /5 m → 60 m/);
  assert.equal(a5.calls.length, 9);
  assert.equal(a60.calls.length, 9);

  const koreaPoint = await terrain(...seoul, { providers });
  assert.equal(koreaPoint.status, "selected");
  assert.equal(koreaPoint.selection.source.id, "b30");
  assert.equal(koreaPoint.selection.source.spacingM, 30);
  assert.equal(koreaPoint.selection.fallback, null);
  assert.equal(koreaPoint(...seoul), 30);
  assert.equal(b30.calls.length, 9);
  assert.equal(a5.calls.length, 9);
  assert.equal(a60.calls.length, 9);

  const outside = await terrain(...nowhere, { providers });
  assert.equal(outside.status, "unsupported");
  assert.equal(outside.selection.source, null);
  assert.equal(outside.retry, false);
  assert.match(outside.notice, /지원 구역 밖/);
  assert.equal(outside(...nowhere), undefined);
  assert.equal(a5.calls.length, 9);
  assert.equal(a60.calls.length, 9);
  assert.equal(b30.calls.length, 9);
});

test("일시적 요청 실패는 지원 구역 밖과 구별하고 자동 대체하지 않는다", async () => {
  const { a5, a60, providers } = mockProviders();
  a5.readTile = async () => { a5.calls.push(["temp"]); return { status: "temporary", reason: "요청 시간 초과" }; };
  const temp = await terrain(...insideFive, { providers });
  assert.equal(temp.status, "temporary");
  assert.equal(temp.retry, true);
  assert.match(temp.notice, /요청 시간 초과/);
  assert.doesNotMatch(temp.notice, /지원 구역 밖/);
  assert.match(terrainSourceText(temp), /일시적 요청 실패/);
  assert.equal(temp(...insideFive), undefined);
  assert.equal(a5.calls.length, 1);
  assert.equal(a60.calls.length, 0);
  const outside = await terrain(...nowhere, { providers });
  assert.equal(outside.status, "unsupported");
  assert.equal(outside.retry, false);
});

test("5 m 범위 안의 타일 누락은 60 m로 대체하고 바뀐 구간과 간격을 알린다", async () => {
  const { a5, a60, providers } = mockProviders();
  const lat = 35.36, lon = 138.6;
  const centerX = Math.floor(pixel(lat, lon, 11)[0] / 256);
  a5.readTile = async (x, y) => {
    a5.calls.push([x, y]);
    if (x === centerX) return { status: "ok", cells: cells(5) };
    return { status: "missing", reason: "자료 없음" };
  };
  const height = await terrain(lat, lon, { providers });
  assert.equal(height.status, "selected");
  assert.equal(height(lat, lon), 5);
  const east = [lat, lon + 360 / 2048];
  assert.equal(height(...east), undefined);
  while (await height.load()) {}
  assert.equal(height(...east), 60);
  assert.equal(height.status, "fallback");
  assert.equal(height.selection.fallback.reason, "missing");
  assert.equal(height.selection.fallback.from.id, "a5");
  assert.equal(height.selection.fallback.to.id, "a60");
  assert.match(height.selection.fallback.section, /위도/);
  assert.match(height.notice, /A5 자료 없음/);
  assert.match(height.notice, /5 m → 60 m/);
  assert.equal(height.cellSource(...east).spacingM, 60);
  assert.equal(height.cellSource(lat, lon).spacingM, 5);
  assert.match(terrainSourceText(height), /일부 구간 대체/);
  assert.ok(terrainSourceText(height).includes(height.selection.fallback.section));
  assert.ok(a60.calls.length > 0);
});

test("지원 범위는 중앙이 아니라 표본 지점마다 확인한다", async () => {
  const { a5, a60, providers } = mockProviders();
  const height = await terrain(...insideFive, { providers });
  assert.equal(height.status, "selected");
  assert.equal(height(...insideFive), 5);
  assert.equal(height(...outsideFive), undefined);
  while (await height.load()) {}
  assert.equal(height(...outsideFive), 60);
  assert.equal(height.cellSource(...outsideFive).spacingM, 60);
  assert.equal(height.selection.status, "fallback");
  assert.equal(height.selection.fallback.reason, "coverage");
  assert.ok(a5.calls.length > 0 && a60.calls.length > 0);
});

test("중앙 5 m 타일이 없어도 이웃 타일의 5 m 자료를 유지한다", async () => {
  const { a5, a60, providers } = mockProviders();
  const lat = 35.36, lon = 138.6;
  const centerX = Math.floor(pixel(lat, lon, 11)[0] / 256);
  a5.readTile = async (x, y) => {
    a5.calls.push([x, y]);
    if (x === centerX) return { status: "missing", reason: "자료 없음" };
    return { status: "ok", cells: cells(5) };
  };
  const height = await terrain(lat, lon, { providers });
  assert.equal(height.status, "fallback");
  assert.equal(height(lat, lon), 60);
  const east = [lat, lon + 360 / 2048];
  assert.equal(height(...east), 60);
  while (await height.load()) {}
  assert.equal(height(...east), 5);
  assert.equal(height.cellSource(...east).spacingM, 5);
  assert.equal(height.selection.source.id, "a60");
  assert.equal(height.selection.fallback.from.id, "a5");
  assert.ok(a60.calls.length > 0);
});

test("이웃 타일 누락 시 호환되지 않는 성긴 자료를 높이로 채우지 않는다", async () => {
  const a5 = mockSource("a5", 5, japanFive, 5, { provider: "a", datum: "기준 A" });
  const a60 = mockSource("a60", 60, japan, 60, { provider: "a", datum: "기준 B" });
  const providers = [{ id: "a", name: "모의 공급처 A", sources: [a5, a60] }];
  const lat = 35.36, lon = 138.6;
  const centerX = Math.floor(pixel(lat, lon, 11)[0] / 256);
  a5.readTile = async (x, y) => {
    a5.calls.push([x, y]);
    return x === centerX ? { status: "ok", cells: cells(5) } : { status: "missing" };
  };
  const height = await terrain(lat, lon, { providers });
  assert.equal(height.status, "selected");
  assert.equal(height(lat, lon), 5);
  const east = [lat, lon + 360 / 2048];
  assert.equal(height(...east), undefined);
  while (await height.load()) {}
  assert.equal(height(...east), undefined);
  assert.equal(height.cellSource(...east), undefined);
  assert.equal(a60.calls.length, 0);
  assert.ok(height.selection.blocked.length >= 1);
  assert.match(height.notice, /불일치/);
  assert.match(height.notice, /보류/);
  assert.match(terrainSourceText(height), /보류/);
});

test("중앙 대체는 없는 촘촘한 타일의 구간과 해상도를 알린다", async () => {
  const lat = 35.36, lon = 138.6;
  const a5 = mockSource("a5", 5, japanFive, 5, { provider: "a", zoom: 15 });
  const a60 = mockSource("a60", 60, japan, 60, { provider: "a", zoom: 11 });
  const providers = [{ id: "a", name: "모의 공급처 A", sources: [a5, a60] }];
  a5.readTile = async (x, y) => { a5.calls.push([x, y]); return { status: "missing" }; };
  const height = await terrain(lat, lon, { providers });
  assert.equal(height.status, "fallback");
  assert.equal(height(lat, lon), 60);
  const [px, py] = pixel(lat, lon, 15);
  assert.equal(height.selection.fallback.section, boundsText(Math.floor(px / 256), Math.floor(py / 256), 15));
  assert.match(height.notice, /A5 자료 없음/);
  assert.match(height.notice, /5 m → 60 m/);
});

test("여러 타일이 빠지면 모든 대체 구간을 모아 알린다", async () => {
  const lat = 35.36, lon = 138.6;
  const a5 = mockSource("a5", 5, japanFive, 5, { provider: "a" });
  const a60 = mockSource("a60", 60, japan, 60, { provider: "a" });
  const providers = [{ id: "a", name: "모의 공급처 A", sources: [a5, a60] }];
  const [px, py] = pixel(lat, lon, 11);
  const cx = Math.floor(px / 256), cy = Math.floor(py / 256);
  a5.readTile = async (x, y) => {
    a5.calls.push([x, y]);
    return x === cx && y === cy ? { status: "ok", cells: cells(5) } : { status: "missing" };
  };
  const height = await terrain(lat, lon, { providers });
  assert.equal(height(lat, lon), 5);
  const east = tileCenter(cx + 1, cy, 11);
  const south = tileCenter(cx, cy + 1, 11);
  assert.equal(height(...east), undefined);
  assert.equal(height(...south), undefined);
  while (await height.load()) {}
  assert.equal(height(...east), 60);
  assert.equal(height(...south), 60);
  const sections = height.selection.fallback.sections;
  assert.ok(sections.length >= 2);
  assert.equal(height.selection.fallback.count, sections.length);
  for (const [la, lo] of [east, south]) {
    const [ex, ey] = pixel(la, lo, 11);
    assert.ok(sections.includes(boundsText(Math.floor(ex / 256), Math.floor(ey / 256), 11)));
  }
  assert.match(height.notice, /외|위도/);
  assert.ok(height.notice.includes(sections[0]));
  const before = height.notice;
  for (const [la, lo] of [east, east, south, south, east]) {
    assert.equal(height(la, lo + 0.001, true), 60);
    assert.equal(height(la, lo - 0.001, true), 60);
    assert.deepEqual(height.selection.fallback.sections, sections);
    assert.equal(height.notice, before);
  }
});

test("수직 기준이나 지면·표면 구분이 다르면 자동 대체를 보류하고 높이를 채우지 않는다", async () => {
  for (const extra of [{ datum: "다른 기준" }, { kind: "surface", kindLabel: "표면" }]) {
    const a5 = mockSource("a5", 5, japanFive, 5, { provider: "a", datum: "시험 표고" });
    const a60 = mockSource("a60", 60, japan, 60, { provider: "a", ...extra });
    const providers = [{ id: "a", name: "모의 공급처 A", sources: [a5, a60] }];
    const height = await terrain(...outsideFive, { providers });
    assert.equal(height.status, "incompatible");
    assert.equal(height.selection.source, null);
    assert.equal(height(...outsideFive), undefined);
    assert.match(height.notice, /불일치/);
    assert.match(height.notice, /보류/);
  }
  const unknown = mockSource("unknown", 5, japanFive, 5, { provider: "a", datum: "미확인" });
  const height = await terrain(...insideFive, {
    providers: [{ id: "a", name: "모의 공급처 A", sources: [unknown] }],
  });
  assert.equal(height.status, "unconfirmed");
  assert.equal(height(...insideFive), undefined);
  assert.match(height.notice, /출처·수직 기준 미확인/);
  assert.equal(unknown.calls.length, 0);
});

test("온라인 3×3 밖까지 필요한 표본을 모두 읽고 동시 요청을 제한한다", async () => {
  let active = 0, peak = 0;
  const source = mockSource("z15", 5, japan, 5, { provider: "a", zoom: 15 });
  const tileKeys = new Set();
  source.readTile = async (x, y) => {
    tileKeys.add(`${x}/${y}`);
    active++;
    peak = Math.max(peak, active);
    await new Promise(resolve => setTimeout(resolve, 2));
    active--;
    return { status: "ok", cells: cells(100) };
  };
  const providers = [{ id: "a", name: "모의 공급처 A", sources: [source] }];
  const lat = 35.345, lon = 138.867;
  const height = await terrain(lat, lon, { providers });
  const points = surveyGrid((east, south) => samplePosition(lat, lon, east, south), 250);
  let finite = 0;
  do {
    finite = points.filter(([la, lo]) => Number.isFinite(height(la, lo))).length;
  } while (await height.load());
  assert.equal(finite, 77);
  for (const [la, lo] of points) assert.equal(height(la, lo), 100);
  assert.ok(peak <= 6, `동시 요청 ${peak}개`);
  assert.ok(peak > 1, "동시 요청을 묶어 처리해야 한다");
  assert.ok(tileKeys.size > 9);
});

test("촘촘한 타일이 읽히면 시선 간격을 촘촘하게 올리고 임시 실패를 성긴 높이로 덮지 않는다", async () => {
  const lat = 35.36, lon = 138.6;
  const fine = mockSource("fine", 5, japanFive, 5, { provider: "a", zoom: 15 });
  const coarse = mockSource("coarse", 60, japan, 60, { provider: "a", zoom: 11 });
  const providers = [{ id: "a", name: "모의 공급처 A", sources: [fine, coarse] }];
  const centerX = Math.floor(pixel(lat, lon, 15)[0] / 256);
  fine.readTile = async (x, y) => {
    fine.calls.push([x, y]);
    if (x === centerX) return { status: "missing", reason: "자료 없음" };
    return { status: "ok", cells: cells(5) };
  };
  const height = await terrain(lat, lon, { providers });
  assert.equal(height.status, "fallback");
  assert.equal(height.zoom, 11);
  const east = [lat, lon + 360 / 2 ** 15 * 1.5];
  assert.equal(height(...east), 60);
  while (await height.load()) {}
  assert.equal(height(...east), 5);
  assert.equal(height.zoom, 15);

  const tempFine = mockSource("temp", 5, japanFive, 5, { provider: "b", zoom: 15 });
  const tempCoarse = mockSource("tempc", 60, japan, 0, { provider: "b", zoom: 11 });
  const tempProviders = [{ id: "b", name: "모의 공급처 B", sources: [tempFine, tempCoarse] }];
  tempFine.readTile = async (x, y) => {
    tempFine.calls.push([x, y]);
    if (x === centerX) return { status: "missing" };
    return { status: "temporary", reason: "요청 시간 초과" };
  };
  const tempHeight = await terrain(lat, lon, { providers: tempProviders });
  assert.equal(tempHeight.status, "fallback");
  const farEast = [lat, lon + 360 / 2048];
  tempHeight(...farEast);
  while (await tempHeight.load()) {}
  assert.equal(tempHeight(...farEast), undefined);
  assert.equal(tempHeight.retry, true);
});

test("같은 간격의 다른 기준 자료는 지원 경계에서 섞지 않고 먼 구간은 범위 밖을 채우지 않는다", async () => {
  const west = [138.0, 35.0, 138.5, 36.0];
  const east = [138.5, 35.0, 139.0, 36.0];
  const left = mockSource("left", 60, west, 10, { provider: "c", datum: "기준 A" });
  const right = mockSource("right", 60, east, 20, { provider: "c", datum: "기준 B" });
  const providers = [{ id: "c", name: "모의 공급처 C", sources: [left, right] }];
  const height = await terrain(35.36, 138.2, { providers });
  assert.equal(height.status, "selected");
  assert.equal(height(35.36, 138.2), 10);
  assert.equal(height(35.36, 138.8), undefined);
  assert.match(height.notice, /불일치|보류/);

  const single = mockSource("single", 60, japanFive, 7, { provider: "d", zoom: 11 });
  const farHeight = await terrain(...insideFive, {
    providers: [{ id: "d", name: "모의 공급처 D", sources: [single] }],
  });
  assert.equal(farHeight.far(35.36, 138.7), 7);
  const reads = single.calls.length;
  assert.equal(farHeight.far(10, 10), undefined);
  assert.equal(single.calls.length, reads);
});

test("잠정 사용은 타일이 확정되면 지우고 누락·임시 실패는 잠정으로 남기지 않는다", async () => {
  const lat = 35.36, lon = 138.6;
  const fine = mockSource("fine", 5, japan, 5, { provider: "e", zoom: 15 });
  const coarse = mockSource("coarse", 60, japan, 60, { provider: "e", zoom: 11 });
  const providers = [{ id: "e", name: "모의 공급처 E", sources: [fine, coarse] }];
  const [cx, cy] = pixel(lat, lon, 15).map(v => Math.floor(v / 256));
  let mode = "missing";
  fine.readTile = async (x, y) => {
    if (x === cx && y === cy) return { status: "missing" };
    if (mode === "missing") return { status: "missing" };
    if (mode === "temp") return { status: "temporary", reason: "요청 시간 초과" };
    return { status: "ok", cells: cells(5) };
  };
  const height = await terrain(lat, lon, { providers });
  const east = [lat, lon + 360 / 2 ** 15 * 1.2];
  assert.equal(height(...east), 60);
  assert.equal(height.selection.provisional.length, 1);
  while (await height.load()) {}
  assert.equal(height.selection.provisional.length, 0);
  assert.equal(height(...east), 60);
  assert.equal(height.selection.fallbacks[0].reason, "missing");

  mode = "temp";
  const temp = await terrain(lat, lon, { providers });
  const tempEast = [lat, lon + 360 / 2 ** 15 * 1.2];
  assert.equal(temp(...tempEast), 60);
  assert.equal(temp.selection.provisional.length, 1);
  while (await temp.load()) {}
  assert.equal(temp.selection.provisional.length, 0);
  assert.equal(temp(...tempEast), undefined);
});

test("정밀 요청 한도 뒤 같은 저해상도 타일에 속한 두 정밀 구간을 따로 기록한다", async () => {
  const fine = mockSource("fine", 5, japan, 5, { zoom: 15 });
  const coarse = mockSource("coarse", 60, japan, 60);
  const height = await terrain(...insideFive, { providers: [{ id: "mock", sources: [fine, coarse] }] });
  const [x, y] = pixel(...insideFive, 15).map(v => Math.floor(v / 256));
  for (let i = 2; i < 18; i++) height(...tileCenter(x + i, y, 15), true);
  const first = Math.ceil((x + 18) / 16) * 16;
  const points = [first, first + 1].map(tx => tileCenter(tx, y, 15));
  height(...points[0], true);
  await height.load();
  assert.deepEqual(points.map(point => height(...point, true)), [60, 60]);
  assert.equal(coarse.calls.length, 1);
  assert.deepEqual(height.selection.provisional[0].sections,
    [boundsText(first, y, 15), boundsText(first + 1, y, 15)]);
  assert.notEqual(height.cellAt(...points[0]), height.cellAt(...points[1]));
});

test("먼 구간은 타일 중심이 범위 밖이어도 지원되는 점의 읽힌 값을 쓰고 요청 상한을 지킨다", async () => {
  const lat = 35.36, lon = 138.6;
  const coverage = [138.59, 35.34, 138.61, 35.38];
  const single = mockSource("single", 1, coverage, 7, { provider: "f", zoom: 11 });
  const providers = [{ id: "f", name: "모의 공급처 F", sources: [single] }];
  const height = await terrain(lat, lon, { providers });
  assert.equal(height.far(lat, lon), 7);
  const reads = single.calls.length;
  assert.equal(height.far(10, 10), undefined);
  assert.equal(single.calls.length, reads);

  const many = mockSource("many", 5, japan, 3, { provider: "g", zoom: 15 });
  let requestCount = 0;
  many.readTile = async () => { requestCount++; return { status: "ok", cells: cells(3) }; };
  const farHeight = await terrain(lat, lon, {
    providers: [{ id: "g", name: "모의 공급처 G", sources: [many] }],
  });
  const before = requestCount;
  for (let i = 0; i < 60; i++) farHeight.far(lat, lon + i * 360 / 2 ** 15 * 1.1);
  while (await farHeight.load()) {}
  assert.ok(requestCount - before <= 16);
});

test("겹친 타일 요청은 한 요청이 실패해도 최대 6개를 넘지 않는다", async () => {
  let active = 0, peak = 0, armed = false, failOnce = true;
  const source = mockSource("batch", 5, japan, 5, { provider: "h", zoom: 15 });
  source.readTile = async (x, y) => {
    active++;
    peak = Math.max(peak, active);
    await new Promise(resolve => setTimeout(resolve, 3));
    active--;
    if (armed && failOnce && x === Math.floor(pixel(35.345, 138.867, 15)[0] / 256) + 10) {
      failOnce = false;
      throw new Error("boom");
    }
    return { status: "ok", cells: cells(5) };
  };
  const height = await terrain(35.345, 138.867, {
    providers: [{ id: "h", name: "모의 공급처 H", sources: [source] }],
  });
  armed = true;
  for (let i = 1; i <= 10; i++) height(35.345, 138.867 + i * 360 / 2 ** 15);
  const first = height.load();
  for (let i = 11; i <= 20; i++) height(35.345, 138.867 + i * 360 / 2 ** 15);
  const second = height.load();
  await Promise.allSettled([first, second]);
  assert.ok(peak <= 6, `동시 요청 ${peak}개`);
  assert.equal(failOnce, false);
});

test("먼 구간은 같은 타일을 여러 번 봐도 한도와 경계 점의 읽힌 값을 지킨다", async () => {
  const lat = 35.36, lon = 138.6;
  let reads = 0;
  const source = mockSource("far2", 60, japan, 4, { provider: "k", zoom: 11 });
  source.readTile = async () => { reads++; return { status: "ok", cells: cells(4) }; };
  const heights = await terrain(lat, lon, {
    providers: [{ id: "k", name: "모의 공급처 K", sources: [source] }],
  });
  const before = reads;
  const east = [lat, lon + 0.5];
  const west = [lat, lon - 0.5];
  for (let i = 0; i < 200; i++) { heights.far(...east); heights.far(...west); }
  assert.ok(reads - before <= 16);
  while (await heights.load()) {}
  assert.equal(heights.far(...east), 4);
  assert.equal(heights.far(...west), 4);
  const farther = [lat + 0.5, lon];
  heights.far(...farther);
  while (await heights.load()) {}
  assert.equal(heights.far(...farther), 4);

  const boundary = 130.80001;
  const edge = mockSource("edge", 60, [130.8, 34, 142, 36], 7, { provider: "l", zoom: 11 });
  const edgeHeight = await terrain(lat, boundary, {
    providers: [{ id: "l", name: "모의 공급처 L", sources: [edge] }],
  });
  const [px] = pixel(lat, boundary, 11);
  assert.ok(px / (256 * 2 ** 11) * 360 - 180 < 130.8);
  assert.equal(edgeHeight(lat, boundary), 7);
  assert.equal(edgeHeight.far(lat, boundary), 7);
});

test("먼 고줌 셀 식별자는 이웃 두 화소를 구분한다", async () => {
  const lat = 35.36, lon = 138.6;
  const width = 256 * 2 ** 22;
  const x0 = pixel(lat, lon, 22)[0];
  const adjacentLon = ((x0 + 1.5) / width) * 360 - 180;
  assert.equal(pixel(lat, adjacentLon, 22)[0], x0 + 1);
  const source = mockSource("z22", 1, japan, 12, { provider: "i", zoom: 22 });
  const height = await terrain(lat, lon, {
    providers: [{ id: "i", name: "모의 공급처 I", sources: [source] }],
  });
  assert.notEqual(height.cellAt(lat, lon), height.cellAt(lat, adjacentLon));
  assert.equal(height(lat, lon), 12);
  const farSource = mockSource("z22far", 1, japan, 9, { provider: "j2", zoom: 22 });
  const farHeight = await terrain(lat, lon, {
    providers: [{ id: "j2", name: "모의 공급처 J2", sources: [farSource] }],
  });
  assert.notEqual(farHeight.far.cellAt(lat, lon), farHeight.far.cellAt(lat, adjacentLon));
});

test("거부된 먼 타일 요청은 한도 안에서 다시 시도하고 나머지 타일을 막지 않는다", async () => {
  const lat = 35.36, lon = 138.6;
  let armed = false, failOnce = true;
  const points = Array.from({ length: 8 }, (_, i) => [35.1 + (i % 2) * 0.6, 138.2 + Math.floor(i / 2) * 0.35]);
  const source = mockSource("retryfar", 60, japan, 6, { provider: "m", zoom: 11 });
  source.readTile = async (x, y) => {
    if (armed && failOnce && x === Math.floor(pixel(...points[0], 11)[0] / 256) &&
        y === Math.floor(pixel(...points[0], 11)[1] / 256)) {
      failOnce = false;
      throw new Error("boom");
    }
    return { status: "ok", cells: cells(6) };
  };
  const heights = await terrain(lat, lon, {
    providers: [{ id: "m", name: "모의 공급처 M", sources: [source] }],
  });
  armed = true;
  for (const point of points) heights.far(...point);
  heights.far(...points[0]);
  const settled = await Promise.allSettled([heights.load()]);
  assert.equal(settled[0].status, "rejected");
  assert.equal(failOnce, false);
  // 같은 타일을 바로 다시 읽어도 거부 뒤 요청이 살아나야 한다.
  heights.far(...points[0]);
  assert.equal(await heights.load(), true);
  assert.equal(heights.far(...points[0]), 6);
  for (const point of points.slice(1)) {
    while (await heights.load()) {}
    assert.equal(heights.far(...point), 6);
  }

  const emptyReason = mockSource("emptyReason", 60, japan, 8, { provider: "m2", zoom: 11 });
  let rejectEmpty = false;
  emptyReason.readTile = async () => {
    if (rejectEmpty) {
      rejectEmpty = false;
      return Promise.reject(undefined);
    }
    return { status: "ok", cells: cells(8) };
  };
  const emptyHeight = await terrain(lat, lon, {
    providers: [{ id: "m2", name: "모의 공급처 M2", sources: [emptyReason] }],
  });
  rejectEmpty = true;
  emptyHeight(lat + 0.5, lon);
  const emptySettled = await Promise.allSettled([emptyHeight.load()]);
  assert.equal(emptySettled[0].status, "rejected");
  emptyHeight(lat + 0.5, lon);
  while (await emptyHeight.load()) {}
  assert.equal(emptyHeight(lat + 0.5, lon), 8);
});

function png(chunkName, data) {
  const bytes = Buffer.alloc(12 + data.length);
  bytes.writeUInt32BE(data.length);
  bytes.write(chunkName, 4);
  data.copy(bytes, 8);
  bytes.writeUInt32BE(crc32(bytes.subarray(4, -4)), bytes.length - 4);
  return bytes;
}

function gsiPng(values = new Map()) {
  const raw = Buffer.alloc(769 * 256);
  for (let row = 0; row < 256; row++) {
    for (let col = 0; col < 256; col++) {
      const height = values.get(row * 256 + col) ?? 0;
      const encoded = Number.isNaN(values.get(row * 256 + col)) ? 0x800000
        : height < 0 ? 0x1000000 + Math.round(height * 100) : Math.round(height * 100);
      const offset = row * 769 + col * 3 + 1;
      raw[offset] = encoded >> 16 & 255;
      raw[offset + 1] = encoded >> 8 & 255;
      raw[offset + 2] = encoded & 255;
    }
  }
  const data = deflateSync(raw);
  return Buffer.concat([
    Buffer.from("89504e470d0a1a0a", "hex"),
    png("IHDR", Buffer.from("00000100000001000802000000", "hex")),
    png("IDAT", data),
    png("IEND", Buffer.alloc(0)),
  ]);
}

test("국토지리원 PNG 타일의 높이·음수·결측을 해독하고 실제 지원 범위를 선택한다", async t => {
  const lat = 35.360738, lon = 138.727373;
  const [px, py] = pixel(lat, lon, 15);
  const values = new Map([
    [(py & 255) * 256 + (px & 255), 3767.82],
    [(178 * 256 + 53), -12.34],
    [(178 * 256 + 54), NaN],
  ]);
  const pngBytes = gsiPng(values);
  const decoded = await decodeGsiTerrain(new Uint8Array(pngBytes));
  assert.ok(Math.abs(decoded[(py & 255) * 256 + (px & 255)] - 3767.82) < 1e-9);
  assert.ok(Math.abs(decoded[178 * 256 + 53] + 12.34) < 1e-9);
  assert.ok(Number.isNaN(decoded[178 * 256 + 54]));

  const z11Rows = Array.from({ length: 256 }, () => Array(256).fill("100").join(",")).join("\n");
  const seen = [];
  t.mock.method(globalThis, "fetch", async url => {
    seen.push(url);
    if (url.includes("/dem5a_png/")) {
      return new Response(pngBytes, { status: 200, headers: { "Content-Type": "image/png" } });
    }
    return new Response(z11Rows, { status: 200, headers: { "Content-Type": "text/plain" } });
  });
  const selected = await terrain(lat, lon, { edition: "84-select" });
  assert.equal(selected.status, "selected");
  assert.equal(selected.selection.source.id, "gsi-dem5a");
  assert.equal(selected.selection.source.spacingM, 5);
  assert.equal(selected.selection.source.kind, "ground");
  assert.match(selected.selection.source.datum, /국토지리원/);
  assert.match(selected.selection.source.datum, /標高/);
  assert.ok(Math.abs(selected(lat, lon) - 3767.82) < 1e-3);
  assert.ok(seen.every(url => url.includes("dem5a_png")));
  assert.ok(seen.every(url => !url.includes("/xyz/dem/")));

  t.mock.restoreAll();
  const fallbackUrls = [];
  t.mock.method(globalThis, "fetch", async url => {
    fallbackUrls.push(url);
    if (url.includes("/dem5a_png/")) return new Response(null, { status: 404 });
    return new Response(z11Rows, { status: 200, headers: { "Content-Type": "text/plain" } });
  });
  const fallback = await terrain(lat, lon, { edition: "84-fallback" });
  assert.equal(fallback.status, "fallback");
  assert.equal(fallback.selection.source.id, "gsi-dem-z11");
  assert.equal(fallback.selection.source.spacingM, 60);
  assert.equal(fallback.selection.fallback.from.id, "gsi-dem5a");
  assert.equal(fallback.selection.fallback.reason, "missing");
  assert.equal(fallback(lat, lon), 100);
  assert.match(fallback.notice, /5 m → 약 60 m/);
  assert.match(fallback.notice, /DEM5A 자료 없음/);
  assert.ok(fallbackUrls.some(url => url.includes("/dem5a_png/")));
  assert.ok(fallbackUrls.some(url => url.includes("/xyz/dem/")));

  t.mock.restoreAll();
  const outsideUrls = [];
  t.mock.method(globalThis, "fetch", async url => { outsideUrls.push(url); return new Response(null, { status: 404 }); });
  const outside = await terrain(37.55, 127.0, { edition: "84-unsupported" });
  assert.equal(outside.status, "unsupported");
  assert.equal(outside(37.55, 127.0), undefined);
  assert.match(outside.notice, /지원 구역 밖/);
  assert.equal(outsideUrls.length, 0);
});

test("연결한 모든 내장 자료는 지원 범위·간격·종류·기준·갱신·이용 조건이 확인되어 있다", () => {
  assert.ok(terrainProviders.length >= 1);
  for (const provider of terrainProviders) {
    for (const source of provider.sources) {
      assert.ok(completeSource(source), `${source.id} metadata incomplete`);
      assert.ok(source.spacingM > 0);
      assert.ok(["ground", "surface"].includes(source.kind));
      assert.ok(source.datum && source.updated && source.terms);
      assert.ok(covers(source, 35.36, 138.73));
      assert.equal(covers(source, 37.55, 127.0), false);
    }
  }
  const gsi = terrainProviders.find(provider => provider.id === "gsi");
  assert.deepEqual(gsi.sources.map(source => source.spacingM), [5, 60]);
  assert.equal(gsi.sources[0].datum, gsi.sources[1].datum);
  assert.equal(gsi.sources[0].kind, gsi.sources[1].kind);
  assert.match(terrainSourceDetail({ selection: null }), /^$/);
});
