import test from "node:test";
import assert from "node:assert/strict";
import Astronomy from "../vendor/astronomy-engine/astronomy.browser.min.js";
import { alignment, farLimit, pixel, ridge, sightSections, terrain, viewpoint } from "../alignment.js";
import { centerSight } from "../silhouette.js";
import { visibility } from "../tripod.js";

globalThis.Astronomy = Astronomy;
const metre = 180 / (Math.PI * 6371000);
const plan = {
  latitude: 1000 * metre, longitude: 0, elevationM: 1.6, radiusKm: 30,
  sensorWidthMm: 36, sensorHeightMm: 24, focalLengthMm: 200,
  offsetXDeg: 0, offsetYDeg: 0.5, toleranceDeg: 0.2, target: "moon", mode: "center",
};
const date = new Date("2026-12-19T15:41:00Z");
const low = { azimuth: 0, altitude: 0.5, dist: 0.00257 };
const camera = height => viewpoint(plan, 0, 0, height);
// 북쪽 20,000~20,100 m만 h, 나머지는 해발 0 m
const ridgeAt = h => lat => {
  const m = lat / metre;
  return m >= 20000 && m <= 20100 ? h : 0;
};

test("15 km 밖의 300 m 능선은 전경 판정을 바꾸지 않고 낮은 천체만 가린다", () => {
  const site = camera(ridgeAt(300));
  assert.equal(site.foreground, "통과");
  const [front, sky] = sightSections(site, low);
  assert.equal(front.blocks.length, 0);
  assert.equal(front.limit, site.distance);
  assert.equal(sky.first.m, 20010);
  assert.ok(Math.abs(sky.first.line - 207.65) < 0.01);
  const result = alignment(plan, site, date, low);
  assert.equal(result.state, "천체 가림");
  assert.equal(result.error, undefined);
  assert.match(centerSight(site, result, false), /전경 뒤 지형 가림 · 20010 m/);
  assert.ok(ridge(site, 0, farLimit(site, low.altitude)).edges[0] > 0.5);
});

test("늘린 구간의 표고가 없으면 기본 범위 통과와 원거리 미확인을 함께 남긴다", () => {
  const clear = camera(() => 0);
  const checked = alignment(plan, clear, date, low);
  assert.equal(checked.state, "일치");
  assert.equal(checked.far, undefined);
  assert.ok(checked.skyTrace.lastM > 100000);

  const site = camera(ridgeAt(NaN));
  assert.equal(site.foreground, "통과");
  const result = alignment(plan, site, date, low);
  assert.equal(result.state, "일치 · 원거리 미확인");
  assert.equal(result.skyTrace.state, "통과");
  assert.equal(result.far.state, "자료 부족");
  assert.ok(result.far.partial.start >= 20000 && result.far.partial.start < 20100);
  assert.match(centerSight(site, result, false), /원거리 미확인/);
  assert.match(visibility(plan, site, result), /천체 통과 \(원거리 미확인\)/);
  const line = ridge(site, 0, farLimit(site, low.altitude));
  assert.equal(line.missing, false);
  assert.equal(line.far, true);
});

test("기본 범위 안의 결측은 원거리 미확인으로 낮추지 않는다", () => {
  const site = camera(lat => Math.round(lat / metre) === 9000 ? NaN : 0);
  const result = alignment(plan, site, date, low);
  assert.equal(result.state, "자료 부족");
  assert.equal(result.far, undefined);
});

test("늘린 구간은 같은 공급처의 성긴 자료만 읽고 빈 타일은 원거리 미확인으로만 남긴다", async () => {
  const lat = 35.345, lon = 138.85;
  const reads = { fine: [], coarse: [] };
  let far = "ridge";
  const source = (id, zoom, spacingM) => ({
    id, provider: "gsi", name: id, zoom, spacingM, kind: "ground", datum: "시험", updated: "시험", terms: "시험",
    coverage: { bounds: [138, 34, 140, 37] },
    readTile: async (x, y) => {
      reads[id].push(y);
      const [, top] = pixel(lat + 20200 * metre, lon, zoom), [, bottom] = pixel(lat + 20000 * metre, lon, zoom);
      if (far === "empty" && y * 256 <= bottom && id === "coarse") return { status: "missing" };
      return { status: "ok", cells: Float64Array.from({ length: 65536 }, (_, i) =>
        y * 256 + (i >> 8) >= top && y * 256 + (i >> 8) <= bottom ? 300 : 0) };
    },
  });
  const providers = [{ id: "gsi", sources: [source("fine", 15, 5), source("coarse", 11, 60)] }];
  async function check() {
    reads.fine.length = reads.coarse.length = 0;
    const height = await terrain(lat, lon, { providers });
    const near = { ...plan, latitude: lat + 1000 * metre, longitude: lon };
    let site, result, line;
    do {
      site = viewpoint(near, lat, lon, height);
      result = alignment(near, site, date, low);
      line = ridge(site, 0, farLimit(site, low.altitude));
    } while (await height.load());
    assert.equal(site.foreground, "통과");
    assert.equal(height.status, "selected");
    // 5 m 자료는 기본 범위 15 km까지만 요청
    const [, north] = pixel(lat + 15000 * metre, lon, 15);
    assert.equal(Math.min(...reads.fine), north >> 8);
    assert.ok(reads.coarse.length > 5 && reads.coarse.length < 20);
    return { result, line };
  }
  const blocked = await check();
  assert.equal(blocked.result.state, "천체 가림");
  assert.ok(Math.abs(blocked.result.trace.lastM - 20000) < 100);
  assert.equal(blocked.line.point[2], 300);
  far = "empty";
  const unknown = await check();
  assert.equal(unknown.result.state, "일치 · 원거리 미확인");
  assert.equal(unknown.line.far, true);
});

test("시선이 최고봉보다 높아지는 거리에서 끝내고 높은 천체는 기본 범위만 검사한다", () => {
  const site = camera(() => 0);
  const limit = altitude => sightSections(site, { azimuth: 0, altitude })[1].limit;
  // 구면에서 0.5° 시선이 해발 3,776 m에 닿는 거리
  assert.ok(Math.abs(limit(0.5) - 170700) < 200);
  assert.equal(limit(20), 15000);
  // 해수면 아래로 내려가는 시선은 지평선 너머까지 늘리지 않는다.
  assert.equal(limit(-40), 15000);
});
