import test from "node:test";
import assert from "node:assert/strict";
import Astronomy from "../vendor/astronomy-engine/astronomy.browser.min.js";
import { chordPoint, createSearch, displacement, localMinutes } from "../alignment.mjs";
import { alignment, pixel, viewpoint } from "../alignment.js";
import {
  CENTER_M, EDGE_M, MAX_RING_RADIUS_M, fieldProbes, nearby, radiusSites, ringPoints, summarizeField,
} from "../field.mjs";

globalThis.Astronomy = Astronomy;

const RAD = Math.PI / 180;
const R = 6371000;
const FIELD = [35.335462, 138.896367];
const PIN = [35.335462, 138.896235];
const ACCURACY = 20;
const plan = {
  latitude: 35.36, longitude: 138.73, elevationM: 3776, cameraM: 901.6, radiusKm: 30,
  sensorWidthMm: 36, sensorHeightMm: 24, focalLengthMm: 200,
  offsetXDeg: 0, offsetYDeg: 0, toleranceDeg: 0.2, target: "moon", mode: "center",
  date: "2026-12-20", timeZone: "Asia/Tokyo",
};
const terrainPlan = { ...plan, moonCriterion: "center", contactToleranceDeg: 0.02 };
const model = createSearch(plan);
const time = localMinutes("2026-12-20", "Asia/Tokyo")[72].time;
const sky = model.sky(time);
const cellAt = (lat, lon) => pixel(lat, lon, 11).join("/");

// 예보 화면과 같은 비 Fuji(온라인 표고) 판정 규칙.
function sampleVerdict(site, result) {
  if (result.far && result.error != null) return ["◐", "partial", "기본 범위 통과 · 원거리 지형 미확인"];
  if (result.error != null) return ["✓", "passed", "통과"];
  if (result.state.includes("가림")) return ["×", "blocked", result.state];
  if (result.state === "반경 밖") return ["○", "unchecked", "미검사 · 반경 밖"];
  if (site.ground === undefined) return ["○", "unchecked", "미검사 · 표고 요청 실패"];
  if (result.state === "자료 부족") return ["?", "missing", result.state];
  if (result.state === "방향 불일치") return ["−", "outside", `${result.state} · ${site.az.toFixed(3)}°`];
  return ["−", "outside", "구도 밖"];
}

function flatHeight(value = 858.99) {
  const height = () => value;
  height.zoom = 11;
  height.cellAt = cellAt;
  return height;
}

// 선택한 셀의 실제 시선(구면 rayPosition)을 따라 좁고 긴 합성 장애물을 세운다.
function rayObstacle(site, bearing, width = 0.25) {
  const distance = 5000, halfLength = 1000;
  const phi = site[0] * RAD, lam = site[1] * RAD, br = bearing * RAD;
  const angle = distance / R;
  const lat = Math.asin(Math.sin(phi) * Math.cos(angle) +
    Math.cos(phi) * Math.sin(angle) * Math.cos(br));
  const lon = lam + Math.atan2(Math.sin(br) * Math.sin(angle) * Math.cos(phi),
    Math.cos(angle) - Math.sin(phi) * Math.sin(lat));
  const centerLat = lat / RAD, centerLon = lon / RAD;
  const metresPerLon = 111195 * Math.cos(centerLat * RAD);
  const height = (qlat, qlon) => {
    const dx = (qlon - centerLon) * metresPerLon;
    const dy = (qlat - centerLat) * 111195;
    const along = dx * Math.sin(br) + dy * Math.cos(br);
    const cross = dx * Math.cos(br) - dy * Math.sin(br);
    return Math.abs(along) <= halfLength && Math.abs(cross) <= width ? 5000 : 858.99;
  };
  height.zoom = 11;
  height.cellAt = cellAt;
  return height;
}

test("정확도 원 안 표본은 WGS84 직선거리 경계와 허용 오차를 따르고 중심·중복·밖을 제외한다", () => {
  const boundary = [0, 45, 90, 135, 180, 225, 270, 315].map(bearing => {
    const point = chordPoint(FIELD, bearing, ACCURACY);
    assert.ok(Math.abs(displacement(FIELD, point).metres - ACCURACY) <= EDGE_M);
    return { lat: point[0], lon: point[1] };
  });
  // 구면 20 m는 동서에서 WGS84 20.04486 m, 남북에서 19.95536 m가 된다.
  const sphericalEast = [FIELD[0], FIELD[1] + (ACCURACY / (R * Math.cos(FIELD[0] * RAD))) / RAD];
  const sphericalWest = [FIELD[0], FIELD[1] - (ACCURACY / (R * Math.cos(FIELD[0] * RAD))) / RAD];
  const sphericalNorth = [FIELD[0] + ACCURACY / R / RAD, FIELD[1]];
  const sphericalSouth = [FIELD[0] - ACCURACY / R / RAD, FIELD[1]];
  assert.ok(displacement(FIELD, sphericalEast).metres > ACCURACY + EDGE_M);
  assert.ok(displacement(FIELD, sphericalWest).metres > ACCURACY + EDGE_M);
  assert.ok(displacement(FIELD, sphericalNorth).metres < ACCURACY);
  assert.ok(displacement(FIELD, sphericalSouth).metres < ACCURACY);
  const edgeInside = chordPoint(FIELD, 270, ACCURACY + EDGE_M / 2);
  const edgeOutside = chordPoint(FIELD, 90, ACCURACY + EDGE_M * 5);
  assert.ok(displacement(FIELD, edgeInside).metres > ACCURACY);
  assert.ok(displacement(FIELD, edgeInside).metres <= ACCURACY + EDGE_M);
  assert.ok(displacement(FIELD, edgeOutside).metres > ACCURACY + EDGE_M);

  const sites = [
    { lat: FIELD[0], lon: FIELD[1] },                        // 0 중심 제외
    ...boundary,                                            // 1..8 경계 포함
    { lat: boundary[0].lat, lon: boundary[0].lon },          // 9 중복 제외
    { lat: sphericalNorth[0], lon: sphericalNorth[1] },      // 10 WGS84 안쪽
    { lat: sphericalEast[0], lon: sphericalEast[1] },        // 11 WGS84 20 m 밖
    { lat: sphericalWest[0], lon: sphericalWest[1] },        // 12 WGS84 20 m 밖
    { lat: edgeInside[0], lon: edgeInside[1] },              // 13 경계 허용 오차 안
    { lat: edgeOutside[0], lon: edgeOutside[1] },            // 14 경계 밖
    { lat: sphericalSouth[0], lon: sphericalSouth[1] },      // 15 WGS84 안쪽
    null,                                                  // 16 무시
    { lat: NaN, lon: 0 },                                  // 17 무시
    { lat: 0, lon: Infinity },                              // 18 무시
  ];
  const inside = radiusSites(FIELD, ACCURACY, sites);
  assert.deepEqual(inside.map(site => site.index),
    [1, 2, 3, 4, 5, 6, 7, 8, 10, 13, 15]);
  assert.ok(inside.every(site => site.metres > CENTER_M && site.metres <= ACCURACY + EDGE_M));

  for (const accuracy of [0, -1, NaN, Infinity]) {
    assert.deepEqual(radiusSites(FIELD, accuracy, sites), []);
  }
  assert.deepEqual(radiusSites(FIELD, ACCURACY, null), []);
});

test("정확도 원주 여덟 방향은 같은 WGS84 거리로 만들고 경도 경계와 반경 상한을 지킨다", () => {
  const ring = ringPoints(FIELD, ACCURACY);
  assert.deepEqual(ring.map(point => point.bearing), [0, 45, 90, 135, 180, 225, 270, 315]);
  for (const point of ring) {
    assert.ok(Math.abs(displacement(FIELD, [point.lat, point.lon]).metres - ACCURACY) <= EDGE_M);
  }

  const antimeridian = [0, 179.99995];
  const wrapped = ringPoints(antimeridian, 100);
  assert.equal(wrapped.length, 8);
  for (const point of wrapped) {
    assert.ok(point.lon >= -180 && point.lon <= 180);
    assert.ok(Math.abs(displacement(antimeridian, [point.lat, point.lon]).metres - 100) < 1e-3);
  }

  assert.deepEqual(ringPoints(FIELD, 0), []);
  assert.deepEqual(ringPoints(FIELD, -10), []);
  assert.deepEqual(ringPoints(FIELD, NaN), []);
  assert.deepEqual(ringPoints(FIELD, Infinity), []);
  assert.deepEqual(ringPoints(FIELD, MAX_RING_RADIUS_M + 1), []);

  const site = { lat: FIELD[0] + 5 / 111195, lon: FIELD[1] };
  const probes = fieldProbes(FIELD, ACCURACY, [site]);
  assert.equal(probes.sites.length, 1);
  assert.equal(probes.total, 9);
  assert.equal(probes.ringSkipped, false);
  assert.deepEqual(probes.probes[0], { lat: site.lat, lon: site.lon, kind: "site", index: 0 });
  assert.deepEqual(probes.probes.slice(1).map(point => point.kind), Array(8).fill("ring"));
  assert.deepEqual(nearby({ ll: FIELD, accuracy: ACCURACY }, [site]),
    probes.probes.map(point => [point.lat, point.lon]));
  assert.deepEqual(nearby({ ll: FIELD, accuracy: 0 }, [site]), []);

  const skipped = fieldProbes(FIELD, MAX_RING_RADIUS_M + 1, [site]);
  assert.deepEqual(skipped.ring, []);
  assert.equal(skipped.ringSkipped, true);
  assert.equal(skipped.total, 1);
  assert.equal(skipped.probes.length, 1);

  for (const accuracy of [0, -1, NaN, Infinity]) {
    const result = fieldProbes(FIELD, accuracy, [site]);
    assert.equal(result.total, 0);
    assert.equal(result.ringSkipped, false);
  }
});

test("1 m 미만의 측위 반경도 원주 여덟 곳의 거리와 방위를 유지한다", () => {
  for (const origin of [FIELD, [-45, -180], [90, 0]]) {
    for (const radius of [0.001, 0.01, 0.1, 0.15]) {
      const { probes, ringSkipped } = fieldProbes(origin, radius);
      assert.equal(ringSkipped, false);
      assert.equal(probes.length, 8);
      for (const [index, {lat, lon}] of probes.entries()) {
        const {metres, bearing} = displacement(origin, [lat, lon]);
        assert.ok(Math.abs(metres - radius) < 1e-6);
        assert.ok(Math.abs((bearing - index*45 + 540) % 360 - 180) < 0.001);
      }
    }
  }
});

test("기존 표본과 원주 검사지가 겹쳐도 한 자리로만 센다", () => {
  const [lat, lon] = chordPoint(FIELD, 180, ACCURACY);
  const { probes } = fieldProbes(FIELD, ACCURACY, [{ lat, lon }]);
  assert.equal(probes.length, 8);
  const overlap = probes.filter(p => displacement([lat, lon], [p.lat, p.lon]).metres < 1e-6);
  assert.equal(overlap.length, 1);
  assert.equal(overlap[0].kind, "site");
});

test("실제 정렬과 합성 지형에서 12 m 동쪽 현장의 중심 일치를 내부 가림 표본과 함께 보고한다", () => {
  assert.equal(time.toISOString(), "2026-12-19T16:12:00.000Z");
  const local = localMinutes("2026-12-20", "Asia/Tokyo")[72];
  assert.equal(local.label, "01:12");
  const offset = displacement(PIN, FIELD);
  assert.ok(Math.abs(offset.metres - 12) < 0.01);
  assert.ok(offset.bearing > 89.9 && offset.bearing < 90.1);
  const match = model.matches(sky, FIELD);
  assert.ok(match);
  assert.ok(match.error < plan.toleranceDeg);

  const interior = [FIELD[0] + 10 / 111195, FIELD[1]];
  const boundary = chordPoint(FIELD, 157.5, ACCURACY);
  const flat = flatHeight();
  const interiorBearing = viewpoint(terrainPlan, ...interior, flat, 1.6).terrainAz;
  const height = rayObstacle(interior, interiorBearing, 0.25);
  const probes = fieldProbes(FIELD, ACCURACY, [
    { lat: interior[0], lon: interior[1] },
    { lat: boundary[0], lon: boundary[1] },
  ]);
  assert.equal(probes.sites.length, 2);
  assert.equal(probes.ring.length, 8);
  assert.equal(probes.total, 10);

  const context = { model, row: { sky }, terrainPlan, sampleVerdict };
  const summary = summarizeField(context, {
    ll: FIELD, time, height, tripod: 1.6, probes: probes.probes,
  });
  assert.equal(summary.center.failed, false);
  assert.equal(summary.center.geometry.matched, true);
  assert.equal(summary.center.geometry.state, "일치");
  assert.equal(summary.center.terrain.style, "passed");
  assert.equal(summary.center.terrain.state, "통과");
  assert.equal(summary.total, 10);
  assert.deepEqual(summary.geometry, { matched: 10, outside: 0, failed: 0 });
  assert.deepEqual(summary.terrain, {
    passed: 9, partial: 0, blocked: 1, building: 0, missing: 0, unchecked: 0, outside: 0, failed: 0,
  });
  assert.equal(summary.terrainClasses["통과"], 9);
  assert.equal(summary.terrainClasses["전경 가림"], 1);
  assert.deepEqual(summary.terrainLabels, ["통과", "전경 가림"]);

  // 가림 표본 하나만 따로 세어도 중심 통과와 분리되어야 한다.
  const isolated = summarizeField(context, {
    ll: FIELD, time, height, tripod: 1.6, probes: [[interior[0], interior[1]]],
  });
  assert.equal(isolated.center.terrain.style, "passed");
  assert.equal(isolated.terrain.blocked, 1);
  assert.equal(isolated.terrainClasses["전경 가림"], 1);
  assert.equal(isolated.geometry.matched, 1);
});

test("원거리만 미확인인 주변 표본은 검사 실패나 전체 통과로 세지 않는다", () => {
  const low = { ...terrainPlan, focalLengthMm: 20, offsetXDeg: 2.5836, offsetYDeg: -3.7701 };
  const when = localMinutes(low.date, low.timeZone)[91].time;
  const search = createSearch(low);
  const context = { model: search, row: { sky: search.sky(when) }, terrainPlan: low, sampleVerdict };
  const height = flatHeight();
  height.far = () => NaN;
  const probes = ringPoints(FIELD, 1);
  const summary = summarizeField(context, { ll: FIELD, time: when, height, probes });
  assert.equal(summary.center.terrain.style, "partial");
  assert.equal(summary.total, 8);
  assert.equal(summary.terrain.failed, 0);
  assert.equal(summary.terrain.passed, 0);
  assert.equal(summary.terrain.partial, 8);
  assert.deepEqual(summary.terrainLabels, ["기본 범위 통과 · 원거리 지형 미확인"]);
  assert.equal(summary.terrainClasses[summary.terrainLabels[0]], 8);
});

test("중심이 맞아도 구도 밖·자료 부족·미검사·표본 예외를 각각 세고 중심 판정을 잃지 않는다", () => {
  const north = chordPoint(FIELD, 0, 5);
  const east = chordPoint(FIELD, 90, 5);
  const south = chordPoint(FIELD, 180, 5);
  const west = chordPoint(FIELD, 270, 5);
  const uncheckedPoint = chordPoint(FIELD, 45, 5);
  const far = [35.35, 138.9];
  const same = (lat, lon, point) => lat === point[0] && lon === point[1];
  const height = (lat, lon) => {
    if (same(lat, lon, east)) return NaN;
    if (same(lat, lon, south)) throw new Error("표본 표고 실패");
    if (same(lat, lon, uncheckedPoint)) return undefined;
    return 858.99;
  };
  height.zoom = 11;
  height.cellAt = cellAt;

  const wrapped = {
    matches(targetSky, ll) {
      if (same(ll[0], ll[1], west)) throw new Error("표본 구도 실패");
      return model.matches(targetSky, ll);
    },
  };
  const context = { model: wrapped, row: { sky }, terrainPlan, sampleVerdict };
  const summary = summarizeField(context, {
    ll: FIELD, time, height, tripod: 1.6,
    probes: [
      [far[0], far[1]], [east[0], east[1]], [south[0], south[1]],
      [west[0], west[1]], [north[0], north[1]], [uncheckedPoint[0], uncheckedPoint[1]],
    ],
  });
  assert.equal(summary.center.failed, false);
  assert.equal(summary.center.geometry.matched, true);
  assert.equal(summary.center.terrain.style, "passed");
  assert.equal(summary.total, 6);
  assert.deepEqual(summary.geometry, { matched: 4, outside: 1, failed: 1 });
  assert.deepEqual(summary.terrain, {
    passed: 2, partial: 0, blocked: 0, building: 0, missing: 1, unchecked: 1, outside: 1, failed: 1,
  });
  assert.equal(summary.terrainClasses["통과"], 2);
  assert.equal(summary.terrainClasses["자료 부족"], 1);
  assert.equal(summary.terrainClasses["미검사"], 1);
  assert.equal(summary.terrainClasses["구도 밖"], 1);
  assert.equal(summary.terrainClasses["검사 실패"], 1);
  assert.deepEqual(summary.terrainLabels,
    ["통과", "자료 부족", "미검사", "구도 밖", "검사 실패"]);

  // 구역 검사 전에는 같은 현장 좌표의 기하 판정만 하고 가시성은 미검사로 남긴다.
  const geometryOnly = summarizeField(
    { model, row: { sky }, terrainPlan, sampleVerdict },
    { ll: FIELD, time, height: null, tripod: 1.6,
      probes: [[far[0], far[1]], [north[0], north[1]]] },
  );
  assert.equal(geometryOnly.center.geometry.matched, true);
  assert.equal(geometryOnly.center.terrain, null);
  assert.equal(geometryOnly.center.failed, false);
  assert.equal(geometryOnly.terrain, null);
  assert.equal(geometryOnly.terrainClasses, null);
  assert.deepEqual(geometryOnly.terrainLabels, []);
  assert.deepEqual(geometryOnly.geometry, { matched: 1, outside: 1, failed: 0 });
  assert.equal(geometryOnly.total, 2);
});
