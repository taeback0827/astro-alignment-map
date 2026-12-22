import test from "node:test";
import assert from "node:assert/strict";
import { openAsBlob } from "node:fs";
import Astronomy from "../vendor/astronomy-engine/astronomy.browser.min.js";
import { alignment, buildingText, terrain, viewpoint } from "../alignment.js";
import { fujiBuildings } from "../fuji-buildings.js";
import { importFujiPack } from "../fuji-pack.js";

globalThis.Astronomy = Astronomy;
const lat = 35.36, lon = 138.7;
const degree = 180 / (Math.PI * 6371000);
const point = (x, y) => [lon + x * degree / Math.cos(lat * Math.PI / 180), lat + y * degree];
const box = (w, s, e, n) => [...point(w, s), ...point(e, n)];
const ring = (w, s, e, n) => [point(w, s), point(e, s), point(e, n), point(w, n), point(w, s)];
const feature = (id, h_m, coordinates, type = "Polygon") => ({
  type: "Feature", id, properties: { h_m }, geometry: { type, coordinates },
});
const wide = box(-20000, -20000, 20000, 20000);
const site = { lat, lon, eye: 101.6 };

async function setup(groups, zones = [wide], ground = 100) {
  const calls = [];
  const pack = {
    zones: zones.map(bbox => ({ bbox })),
    manifest: { buildings: { tiles: groups.length } },
    async readBuildingIndex() {
      return { fields: ["x","y","zone_mask","features","west","south","east","north"],
        tiles: groups.map(([bbox, list], i) => [i, 1, 1, list?.length ?? 1, ...bbox]) };
    },
    async readBuildings(x) {
      calls.push(x);
      const features = groups[x][1];
      if (features === null) throw new Error("손상");
      return { type: "FeatureCollection", features };
    },
  };
  const model = await fujiBuildings(pack, undefined, () => {}, (s, az, limit, visit) => {
    visit(0, 25, ground);
    visit(25, limit, ground + 2);
  });
  const height = () => ground;
  height.fujiRay = model.ray;
  return { ...model, height, calls };
}

test("대표점 타일과 다른 범위·복합 외곽·중정·셀별 해발·지상 높이", async () => {
  const inside = [ring(-20, -40, 20, 40), ring(-10, -30, 10, 30)];
  const { ray, worker, calls } = await setup([
    [box(100, 0, 120, 60), null],
    [box(-20, -40, 80, 40), [feature(17, 2, [[ring(60, 10, 80, 30)], inside], "MultiPolygon")]],
  ]);
  assert.equal(ray(site, 0, 0, 60).state, "자료 부족");
  await worker();
  assert.equal(ray(site, 0, 0, 20).state, "통과");
  const { hit } = ray(site, 0, 0, 60);
  assert.ok(Math.abs(hit.distance - 30) < 0.001);
  assert.equal(hit.height, 104);
  assert.equal(hit.id, 17);
  assert.equal(ray({ ...site, eye: 105 }, 0, 0, 60).state, "통과");
  assert.deepEqual(calls, [1]);
});

test("높이·표고·타일 누락은 미확인, 뒤의 확실한 가림 우선", async () => {
  const missing = [wide, [feature(1, null, [ring(-1, 5, 1, 6)])]];
  const block = [wide, [feature(2, 4, [ring(-1, 15, 1, 16)])]];
  for (const [groups, ground] of [[[missing], 100], [[[wide, null]], 100], [[block], NaN]]) {
    const { ray, worker } = await setup(groups, [wide], ground);
    ray(site, 0, 0, 20);
    await worker();
    assert.equal(ray(site, 0, 0, 20).state, "자료 부족");
  }
  const { ray, worker } = await setup([missing, block, [wide, null]]);
  ray(site, 0, 0, 20);
  await worker();
  assert.equal(ray(site, 0, 0, 20).hit.id, 2);
});

test("구역이 이어진 경우와 양 끝만 포함하는 경우 구별, 지구 곡률 적용", async () => {
  for (const [gap, expected] of [[0, "통과"], [0.1, "자료 부족"]]) {
    const { ray } = await setup([], [box(-100, -1, 100, 10), box(-100, 10 + gap, 100, 30)]);
    assert.equal(ray(site, 0, 1, 25).state, expected);
  }
  const { ray, worker } = await setup([[wide, [feature(1, 6, [ring(-1, 9999, 1, 10001)])]]]);
  ray(site, 0, 0, 12000);
  await worker();
  assert.equal(ray(site, 0, 0, 12000).state, "통과");
  assert.ok(Math.abs(ray(site, 0, -0.01, 12000).hit.line - 107.7) < 0.02);
});

test("동서 방향 대권의 정점에서 구역을 벗어나면 양 끝이 안에 있어도 미확인", async () => {
  // 동쪽 약 8 km 지점에서 북쪽으로 약 3.5 m 올라간 뒤 다시 내려온다.
  const { ray } = await setup([], [box(-18000, -5, 18000, 2)]);
  for (const az of [89.95, 270.05]) {
    assert.equal(ray(site, az, 2, 16000).state, "자료 부족");
    assert.equal(ray(site, az, 2, 1000).state, "통과");
  }
});

test("색인 실패와 중단 신호를 구별", async () => {
  const aborted = new AbortController();
  const bad = { async readBuildingIndex() { throw new Error("색인 오류"); } };
  let issues = 0;
  const model = await fujiBuildings(bad, undefined, () => issues++);
  assert.equal(model.ray(site, 0, 0, 50).state, "자료 부족");
  aborted.abort();
  await assert.rejects(fujiBuildings(bad, aborted.signal, () => issues++), { name: "AbortError" });
  assert.equal(issues, 1);
});

test("구도가 맞아도 전경·천체 건물 가림 또는 높이 누락이면 일치에서 제외", async () => {
  const plan = { latitude: lat + degree * 1000, longitude: lon, elevationM: 150, radiusKm: 30,
    sensorWidthMm: 36, sensorHeightMm: 24, focalLengthMm: 50, target: "custom",
    offsetXDeg: 1, offsetYDeg: 0, toleranceDeg: 0.2 };
  for (const [x, h, state] of [[0, 18, "전경 가림"], [1.75, 18, "천체 가림"], [1.75, null, "자료 부족"], [1.75, 1, "일치"]]) {
    const { height, worker } = await setup([[wide, [feature(27, h, [ring(x - 0.3, 99, x + 0.3, 101)])]]]);
    viewpoint(plan, lat, lon, height);
    await worker();
    const camera = viewpoint(plan, lat, lon, height);
    const result = alignment(plan, camera, null, { azimuth: camera.az + 1, altitude: camera.alt });
    assert.equal(result.state, state);
    assert.equal(result.error !== undefined, state === "일치");
    if (state !== "일치") assert.match(buildingText(null, camera, result), /#27/);
  }
});

const zip = process.env.FUJI_PACK_ZIP;
test("실제 ZIP의 시선별 지연 읽기·재사용과 높이 누락", { skip: !zip }, async () => {
  const pack = await importFujiPack(await openAsBlob(zip));
  const calls = [], read = pack.readBuildings;
  pack.readBuildings = (x, y, signal) => { calls.push([x, y].join()); return read(x, y, signal); };
  const height = await terrain(lat, lon, { pack });
  const plan = { latitude: 35.360738, longitude: 138.727373, elevationM: 3776, radiusKm: 30 };
  let camera;
  do camera = viewpoint(plan, 35.51, 138.77, height);
  while (await height.load());
  assert.equal(camera.fujiBuilding.state, "자료 부족");
  assert.match(camera.fujiBuilding.reason, /높이 누락/);
  assert.ok(calls.length > 0 && calls.length < pack.manifest.buildings.tiles / 10);
  assert.equal(calls.length, new Set(calls).size);
});
