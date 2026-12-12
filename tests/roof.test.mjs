import test from "node:test";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import Astronomy from "../vendor/astronomy-engine/astronomy.browser.min.js";
import { createSearch } from "../alignment.mjs";
import { alignment, buildingCheck, viewpoint } from "../alignment.js";
import { highest, nearby, projectRoof, roofReference, sample, verifiedRoof } from "../roof-pick.js";
import { buildings, delftGrid, delftHeight, delftScene, latLon, obstruction, skyObstruction, roofSight } from "../roof.js";

globalThis.Astronomy = Astronomy;

test("겹친 처마는 앞에서 뒤 순서로, 지붕 동점은 모두 남기고 첨탑은 따로 고른다", () => {
  const project = projectRoof([0, 4, 10], 0, 0, 20);
  const hits = nearby([sample], project, 420, 170, 12);
  assert.deepEqual(hits.map(p => p.point), [[6, 0, 10], [6, 8, 10]]);
  assert.deepEqual(nearby([sample], project, 300, 170, 12).map(p => p.point), [[0, 0, 10], [0, 8, 10]]);
  assert.deepEqual(highest(sample, "roof").map(p => p.point), sample.ring);
  assert.deepEqual(highest(sample, "building").map(p => p.point), [[0, 4, 14]]);
  assert.deepEqual(highest(buildings[0], "building"), []);
  assert.deepEqual(nearby([buildings[2]], project, 300, 170, Infinity), []);
  const roof = { ...sample, spire: null };
  for (const [y, expected] of [[-20, 0], [28, 8]]) {
    assert.deepEqual(highest(roof, "visible", [0, y], 1.65, [roof]).map(p => p.point), [[0, expected, 10]]);
  }
});

test("델프트 모서리 중간을 복원하되 같은 평면 좌표의 다른 지붕으로 바꾸지 않는다", () => {
  const point = [-22.2325, -23.985, 11.286];
  const [latitude, longitude] = latLon(point);
  const p = { foreground: "building", latitude, longitude, elevationM: 11.286,
    roof: roofReference({ id: "33689", kind: "모서리", point }) };
  assert.ok(verifiedRoof(p));
  assert.ok(!verifiedRoof({ ...p, roof: { ...p.roof, id: "33690" } }));
  assert.ok(!verifiedRoof({ ...p, roof: { ...p.roof, source: "다른 판본" } }));
});

test("같은 평면 좌표의 델프트 지붕 끝을 건물별 NAP 높이로 구별한다", () => {
  const shared = buildings.flatMap(({ id, ring }) => ring
    .filter(([x, y]) => x === -7.548 && y === 24.518)
    .map(point => [id, ...latLon(point), point[2]]));
  assert.deepEqual(shared.sort(), [
    ["33689", 51.99818360, 4.36777553, 10.771],
    ["33690", 51.99818360, 4.36777553, 11.006],
  ], "원본 대조 · RD (84992.452, 446024.518)");
});

const flat = {
  origin: [0, 0], eye: 2, point: [0, 100, 12], datum: "NAP", buildingDatum: "NAP",
  north: 0, limit: 150, contains: () => true,
};
const moon = { azimuth: 0, altitude: 10, radiusDeg: 0.25 };
const fence = (m, z) => ({ id: String(m), ring: [[-10, m, z], [10, m, z]] });

test("가까운 벽부터 두 시선의 거리와 해발을 구하고 결측과 빈 구역을 구별한다", () => {
  const check = (...blocks) => buildingCheck({ ...flat, blocks }, moon);
  const result = check(fence(80, 11), fence(50, 8));
  assert.deepEqual(result.front.hit, { id: "50", distance: 50, line: 7, height: 8 });
  assert.equal(result.center.state, "통과");
  assert.equal(check(fence(50)).state, "자료 부족");
  assert.equal(check().state, "통과");
  const gap = { ...flat, contains: () => false, blocks: [fence(50, 8)] };
  assert.equal(buildingCheck(gap, moon).state, "전경 가림");
  assert.equal(buildingCheck({ ...gap, buildingDatum: null }, moon).state, "자료 부족");
  assert.equal(buildingCheck({ ...gap, blocks: [] }, moon).state, "자료 부족");
});

test("전경 뒤 120 m 벽은 달과 M31의 중심 아래 윤곽만 가린다", () => {
  const scene = { ...flat, lat: 52, blocks: [fence(120, 22.9)] };
  for (const body of [moon, { ...moon, radiusDeg: 0 }]) {
    const result = buildingCheck(scene, body, true);
    assert.equal(result.front.state, "통과");
    assert.equal(result.center.state, "통과");
    assert.equal(result.extent, "부분 가림");
    assert.equal(result.state, "천체 가림");
    assert.equal(buildingCheck(scene, body).state, "통과");
    assert.equal(buildingCheck({ ...scene, blocks: [fence(120, 30)] }, body).extent, "전체 가림");
  }
});

test("선택한 처마 접촉은 허용해도 같은 동의 앞 처마와 뒤 건물을 검사한다", () => {
  const selected = fence(100, 12);
  const body = { ...moon, altitude: Math.atan(0.1) * 180 / Math.PI };
  const check = (...blocks) => buildingCheck({ ...flat, blocks: [selected, ...blocks] }, body, false, true);
  assert.equal(check().state, "통과");
  assert.equal(check({ ...fence(50, 9), id: selected.id }).front.hit.distance, 50);
  assert.equal(check(fence(40), fence(130, 22)).center.hit.distance, 130);
});

test("델프트 13:37 2번은 구도가 맞아도 33690이 달만 가린다", () => {
  const point = buildings[0].ring[0];
  const [latitude, longitude] = latLon(point);
  const model = createSearch({ latitude, longitude, elevationM: point[2], cameraM: 1.65,
    radiusKm: 30, sensorWidthMm: 36, sensorHeightMm: 24, focalLengthMm: 35,
    offsetXDeg: 6.77, offsetYDeg: -7.39, toleranceDeg: 0.2, target: "moon", mode: "center" });
  const origin = [-104, -73];
  const sky = model.sky(new Date("2026-12-20T12:37:00Z"));
  const view = model.inspect(sky, latLon(origin));
  assert.ok(view.matched && Math.abs(view.error - 0.0054) < 0.001);
  const scene = delftScene(origin, 1.65, point);
  const body = { azimuth: view.skyAzimuth, altitude: view.skyAltitude, radiusDeg: 0.25 };
  const check = buildingCheck({ ...scene, blocks: buildings }, body);
  assert.equal(check.front.state, "통과");
  assert.equal(check.center.hit.id, "33690");
  assert.equal(check.state, "천체 가림");
  const district = buildingCheck(scene, body);
  assert.equal(district.front.state, "통과");
  assert.equal(district.center.hit.id, "37716");
  assert.ok(Math.abs(district.center.hit.distance - 63.24) < 0.02);
  assert.equal(district.state, "천체 가림");
  const plan = { latitude, longitude, elevationM: point[2], radiusKm: 30, target: "moon",
    offsetXDeg: 6.77, offsetYDeg: -7.39, toleranceDeg: 0.2, sensorWidthMm: 36, sensorHeightMm: 24, focalLengthMm: 35 };
  for (const foreground of ["mountain", "building"]) {
    const settings = { ...plan, foreground };
    const camera = viewpoint(settings, ...latLon(origin), delftHeight(null, "direct", 1.65));
    assert.equal(camera.foreground, "자료 부족");
    const result = alignment(settings, camera, new Date("2026-12-20T12:37:00Z"));
    assert.equal(result.state, "천체 가림");
    assert.equal(result.error, undefined);
    assert.equal(result.buildings.center.hit.id, "37716");
  }
});

test("100 m 지붕 단면에서 지면과 삼각대 높이를 한 번만 더한다", () => {
  const target = [100, 0, 11];
  const section = (ground, hill, datum = "NAP") => ({
    datum, at: x => x === 0 ? ground : x >= 50 && x < 50.5 ? hill : 0,
  });
  const view = (terrain, mode = "ground", height = 1.6) =>
    roofSight([0, 0], target, terrain, mode, height);
  const low = view(section(0, 7));
  assert.equal(low.eye, 1.6);
  assert.equal((low.eye + target[2]) / 2, 6.3);
  assert.match(low.terrain, /지형 가림/);
  const high = view(section(2, 7));
  assert.equal(high.eye, 3.6);
  assert.equal((high.eye + target[2]) / 2, 7.3);
  assert.equal(high.terrain, "지형 통과");
  assert.match(view(section(2, null)).terrain, /미확인/);
  assert.match(view(section(null, 7)).terrain, /미확인/);
  assert.match(view(section(2, 7, "ellipsoid")).terrain, /미확인/);
  assert.equal(view(section(2, 7), "direct").eye, 1.6);
  assert.match(view(section(2, 7), "direct").terrain, /지형 가림/);
  assert.equal(view(null, "flat").eye, 1.65);
  assert.match(view(null, "ground").terrain, /미확인/);
});

test("대각선 시선이 모서리만 지나는 셀의 가림과 결측도 검사한다", () => {
  for (const [z, expected] of [[8, "지형 가림"], [null, "자료 부족 · 지형 미확인"], [0, "지형 통과"]]) {
    const grid = { datum: "NAP", at: (x, y) => x >= 0.5 && x < 1 && y < 0.5 ? z : 0 };
    const sight = roofSight([0.05, 0.02], [2.05, 2.02, 11], grid, "ground", 1.6);
    assert.equal(sight.terrain, expected);
  }
});

test("델프트 실표고의 범위와 결측, NAP 높이를 확인한다", () => {
  const data = readFileSync(new URL("../examples/delft-dtm.bin", import.meta.url));
  const grid = delftGrid(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength));
  assert.equal(grid.at(-118.39, -56.52), 0.1785);
  assert.equal(grid.at(-104, -73), 0.0918);
  assert.equal(grid.at(-20, 100), null);
  assert.equal(grid.at(100, 0), null);
  assert.equal(grid.at(NaN, 0), null);
  assert.equal(delftGrid(new ArrayBuffer(4)), null);
  const target = buildings[0].ring[0];
  assert.deepEqual(roofSight([-118.39, -56.52], target, grid, "ground", 1.6),
    { ground: 0.1785, eye: 0.1785 + 1.6, terrain: "자료 부족 · 지형 미확인" });
  assert.deepEqual(roofSight([-20, 100], target, grid, "ground", 1.6),
    { ground: null, eye: null, terrain: "자료 부족 · 지형 미확인" });
});

test("델프트 5번에서 33690 꼭짓점까지 지형을 통과하지만 중간 한 칸이 비면 미확인이다", () => {
  const data = readFileSync(new URL("../examples/delft-dtm.bin", import.meta.url));
  const buffer = data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength);
  const grid = delftGrid(buffer);
  const site = [85, -25], target = buildings[1].ring[1];
  assert.deepEqual(roofSight(site, target, grid, "ground", 1.6),
    { ground: 0.3005, eye: 1.9005, terrain: "지형 통과" });

  // 북서쪽부터 0으로 세어 404열 266행. 원본 대신 메모리에서 읽은 한 칸만 지운다.
  assert.equal(grid.at(72.25, -23.25), 0.2167);
  new DataView(buffer, 4).setInt16(2 * (266 * 460 + 404), -32768, true);
  assert.deepEqual(roofSight(site, target, grid, "ground", 1.6),
    { ground: 0.3005, eye: 1.9005, terrain: "자료 부족 · 지형 미확인" });
});

const wall = { id: "경사", ring: [[4, -1, 3], [5, -1, 3], [5, 1, 7], [4, 1, 7]] };
const outline = { id: "외곽", ring: [[1, -1], [2, -1], [2, 1], [1, 1]] };

test("4 m 앞 벽 중앙의 보간 높이 5 m에 닿거나 그 위로 지나는 시선", () => {
  assert.equal(obstruction([0, 0], 1, [10, 0, 11], [wall]), "건물 가림 · 경사");
  assert.equal(obstruction([0, 0], 1, [10, 0, 11.1], [wall]), "표본 건물 통과");
});

test("외곽의 높이 누락은 통과가 아니며 뒤의 확실한 가림이 우선한다", () => {
  assert.equal(obstruction([0, 0], 1, [10, 0, 11], [outline]), "자료 부족 · 외곽 높이 없음");
  assert.equal(obstruction([0, 0], 1, [10, 0, 11], [outline, wall]), "건물 가림 · 경사");
});

test("목표점 자체와 그 뒤는 제외하고 같은 지붕의 앞쪽 벽은 검사한다", () => {
  assert.equal(obstruction([0, 0], 1, [4, 0, 5], [wall]), "표본 건물 통과");
  assert.equal(obstruction([0, 0], 1, [5, 0, 5], [wall]), "건물 가림 · 경사");
  assert.equal(obstruction([0, 2], 1, [10, 2, 2], [wall]), "표본 건물 통과");
});

test("델프트 1번에서 남서 끝은 보이고 달 중심만 14:20에 가렸다가 14:40에 보인다", () => {
  const camera = [-118.39, -56.52];
  // 2026-12-20 암스테르담 현지 시각, Astronomy Engine의 방위각과 고도(°).
  assert.equal(obstruction(camera, 1.65, buildings[0].ring[0], buildings), "표본 건물 통과");
  assert.equal(skyObstruction(camera, 1.65, 68.4440038402, 7.0444235934, buildings), "건물 가림 · 33689");
  assert.equal(skyObstruction(camera, 1.65, 72.0315622762, 9.8951503434, buildings), "표본 건물 통과");
});

test("1번과 동쪽 1 m는 일반 지도와 델프트 모두 통과하고 동쪽 2 m는 제외된다", () => {
  const target = buildings[0].ring[0];
  const [latitude, longitude] = latLon(target);
  const model = createSearch({
    latitude, longitude, elevationM: target[2], cameraM: 1.65, radiusKm: 30,
    sensorWidthMm: 36, sensorHeightMm: 24, focalLengthMm: 200,
    offsetXDeg: 0, offsetYDeg: 2, toleranceDeg: 0.2, target: "moon", mode: "center",
  });
  const sky = model.sky(new Date("2026-12-20T13:40:00Z"));
  for (const dx of [0, 1, 2]) {
    const point = [-118.39 + dx, -56.52];
    const ll = latLon(point);
    const view = model.inspect(sky, ll);
    assert.equal(Boolean(model.matches(sky, ll)), dx < 2);
    assert.equal(view.matched, dx < 2);
    assert.equal(obstruction(point, 1.65, target, buildings), "표본 건물 통과");
    assert.equal(skyObstruction(point, 1.65, view.skyAzimuth, view.skyAltitude, buildings), "표본 건물 통과");
  }
});

test("델프트의 진북은 RD 북쪽 100 m에서 동쪽 약 1.403 m를 지난다", () => {
  const narrow = { id: "북", ring: [[1.39, 100, 3], [1.42, 100, 3], [1.42, 101, 3], [1.39, 101, 3]] };
  assert.equal(skyObstruction([0, 0], 1, 0, 1, [narrow]), "건물 가림 · 북");
  assert.equal(skyObstruction([0, 0], 1, 0, 2, [narrow]), "표본 건물 통과");
  assert.equal(skyObstruction([0, 0], 1, 180, 0, [narrow]), "표본 건물 통과");
});

test("천체 시선의 높이 누락과 그 뒤의 확실한 가림을 구분한다", () => {
  assert.equal(skyObstruction([0, 0], 1, 90, 0, [outline]), "자료 부족 · 외곽 높이 없음");
  assert.equal(skyObstruction([0, 0], 1, 90, 0, [outline, wall]), "건물 가림 · 경사");
  assert.equal(skyObstruction([0, 0], NaN, 90, 0, [wall]), "자료 부족 · 카메라 높이 없음");
  assert.equal(obstruction([0, 0], 1, [10, 0], [wall]), "자료 부족 · 기준점 높이 없음");
});

test("달 중심이 꼭짓점에 접하면 가림, 모서리를 살짝 벗어나면 통과", () => {
  const corner = { id: "끝", ring: [[4, 0, 5], [5, 1, 5], [3, 1, 5]] };
  const gridEast = 90 - Math.atan2(0.00000020431, 0.00001455944) * 180 / Math.PI;
  assert.equal(skyObstruction([0, 0], 1, gridEast, 45, [corner]), "건물 가림 · 끝");
  assert.equal(skyObstruction([0, 0], 1, gridEast + 0.001, 45, [corner]), "표본 건물 통과");
  assert.equal(skyObstruction([0, 0], 1, gridEast, 45.001, [corner]), "표본 건물 통과");
});
