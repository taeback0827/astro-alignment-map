import test from "node:test";
import assert from "node:assert/strict";
import Astronomy from "../vendor/astronomy-engine/astronomy.browser.min.js";
import { createSearch, framing } from "../alignment.mjs";
import { alignment, pixel, refineRow, sight, sightSections, skyEdge, terrain, terrainDepths, viewpoint } from "../alignment.js";
import { photoDirection, project, skyBetween } from "../silhouette.js";
import { moonWindows, exposureStarts, exposureShots } from "../timeline.js";

test("14:36:56부터 14:37:05까지 접촉할 때 노출 끝과 연사 각 장을 포함한다", () => {
  const first = 14 * 3600 + 36 * 60 + 56;
  const samples = [];
  for (let s = 0; s <= 11; s++) samples[first + s] = s <= 9 ? 0 : null;
  const { windows } = moonWindows(samples);
  assert.deepEqual(exposureStarts(windows, 4, 1, 0), [{ start: first, end: first + 5 }]);
  assert.equal(exposureShots(samples, first + 5, 4, 1, 0)[0].state, "전체 일치");
  assert.equal(exposureShots(samples, first + 7, 4, 1, 0)[0].matched, 2);
  assert.deepEqual(exposureShots(samples, first, 2, 3, 4).map(s => s.state),
    ["전체 일치", "전체 일치", "일부 일치"]);
  assert.deepEqual(exposureStarts(windows, 2, 3, 4), []);
});

test("셔터가 닫힌 사이의 가림은 제외하고 결측과 미검사는 일치로 간주하지 않는다", () => {
  const samples = [0, 0, 0, "전경 가림", 0, 0, 0, undefined, , null];
  const { windows } = moonWindows(samples);
  assert.deepEqual(exposureStarts(windows, 2, 2, 4), [{ start: 0, end: 0 }]);
  assert.deepEqual(exposureShots(samples, 0, 2, 2, 4).map(s => s.state), ["전체 일치", "전체 일치"]);
  assert.deepEqual(exposureShots(samples, 2, 1, 3, 3).map(s => s.state),
    ["전경 가림", "전체 일치", "미검사"]);
  assert.equal(exposureShots(samples, 6, 0.5, 1, 0)[0].state, "자료 부족");
  assert.equal(exposureShots(samples, 0, 1.5, 1, 0)[0].matched, 1.5);
});

globalThis.Astronomy = Astronomy;
Astronomy.DefineStar(Astronomy.Body.Star1, 42 / 60 + 44.330 / 3600, 41 + 16 / 60 + 7.50 / 3600, 2500000);
const metre = 180 / (Math.PI * 6371000);
const plan = {
  latitude: 1000 * metre, longitude: 0, elevationM: 50, radiusKm: 30,
  sensorWidthMm: 36, sensorHeightMm: 24, focalLengthMm: 200,
  offsetXDeg: 0, offsetYDeg: 2, toleranceDeg: 0.2, target: "moon", mode: "center"
};
const sample = new Date("2026-12-19T15:41:00Z");

test("다른 촬영지에서도 삼분할 교점의 역투영은 원래 전경 방향이다", () => {
  const lens = framing({ ...plan, frameX: 100 / 3, frameY: 200 / 3 });
  for (const site of [{ az: 359, alt: 15 }, { az: 20, alt: 60 }]) {
    const ray = photoDirection(site, -6, 4, 200, lens);
    assert.ok(Math.abs(ray.az - site.az) < 1e-10);
    assert.ok(Math.abs(ray.alt - site.alt) < 1e-10);
    const [x, y] = project(site, site, 200, lens);
    assert.ok(Math.abs(x + 6) < 1e-10 && Math.abs(y - 4) < 1e-10);
  }
});

test("정상을 아래 삼분할선에 놓아도 달과의 각거리와 정렬 오차는 그대로다", () => {
  const site = { ...viewpoint(plan, 0, 0, () => 0), alt: 0 };
  const sky = { azimuth: site.az, altitude: 4, dist: 0.00257 };
  const settings = { ...plan, offsetYDeg: 4 };
  const center = alignment(settings, site, sample, sky);
  const shifted = alignment({ ...settings, frameY: 200 / 3 }, site, sample, sky);
  assert.equal(center.frame, "중심 화면 밖");
  assert.equal(center.centerMatch, true);
  assert.equal(shifted.state, "일치");
  assert.equal(shifted.separationDeg, 4);
  assert.equal(shifted.y, center.y);
  assert.ok(Math.abs(shifted.frameYDeg - 2.85424) < 0.00001);
  const partial = { ...settings, frameY: 60 };
  assert.equal(alignment(partial, site, sample, sky).frame, "원반 일부 잘림");
  assert.equal(alignment(partial, site, sample, sky).state, "일치");
  assert.equal(alignment({ ...partial, mode: "outline" }, site, sample, sky).error, undefined);
  assert.equal(alignment({ ...partial, offsetYDeg: 2 }, site, sample, sky).centerMatch, false);
});

test("분지 ③은 가려져도 두 봉우리 사이의 사진 비율과 윤곽 간격은 촬영지마다 다시 구한다", () => {
  const floor = Object.freeze({ ...plan, latitude: 750 * metre, elevationM: 0 });
  const height = lat => Math.abs(lat / metre - 300) < 16 ? 20 : 0;
  const directions = [];
  for (const east of [0, 60]) {
    const view = p => viewpoint(p, 0, east * metre, height);
    const site = view(floor);
    const left = view({ ...plan, longitude: -200 * metre, elevationM: 120 });
    const right = view({ ...plan, longitude: 350 * metre, elevationM: 150 });
    assert.equal(site.foreground, "가림");
    for (const ratio of [0.5, 0.25]) {
      const sky = skyBetween(site, left, right, ratio, 0.5);
      const x = p => project(site, p, 1)[0];
      assert.ok(Math.abs(x(sky) - (x(left) * (1 - ratio) + x(right) * ratio)) < 1e-7);
      // 300 m 앞 20 m 둔덕과 눈높이 1.6 m의 고도 차. 곡률 보정은 0.002° 이내다.
      assert.ok(Math.abs(sky.alt - 0.5 - Math.atan(18.4 / 300) * 180 / Math.PI) < 0.002);
      assert.deepEqual(Object.keys(sky).sort(), ["alt", "az"]);
      directions.push(sky.az);
    }
    assert.match(skyBetween(site, site, right, 0.5, 0).reason, /왼쪽.*가림/);
    assert.match(skyBetween(site, left, left, 0.5, 0).reason, /겹/);
    assert.match(skyBetween(site, right, left, 0.5, 0).reason, /순서/);
    assert.match(skyBetween({ ...site, height: () => NaN }, left, right, 0.5, 0).reason, /미확인/);
  }
  assert.notEqual(directions[0], directions[2]);
});

function gridHeight(value) {
  const cellAt = (lat, lon) => pixel(lat, lon).join("/");
  const height = (lat, lon) => value(cellAt(lat, lon));
  height.cellAt = cellAt;
  return height;
}

for (const [h, expected] of [[8, "가림"], [NaN, "자료 부족"], [0, "통과"], [NaN, "가림"]]) {
  const later = !Number.isFinite(h) && expected === "가림";
  test(`후지산 방위 25°에서 90~120 m 사이의 짧은 셀 ${h} m: ${expected}`, () => {
    const height = gridHeight(cell => cell === "464181/207025" ? h
      : later && cell === "464181/207024" ? 8 : 0);
    const site = { lat: 35.360738, lon: 138.727373, ground: 0, eye: 1.6, height,
      az: 25, alt: 0, distance: 600 };
    for (const front of [true, false]) {
      assert.equal(sight(site, 25, 0, 600, front).state, expected);
    }
    for (const section of sightSections(site, { azimuth: 25, altitude: 0 }, false, 600)) {
      assert.equal(section.blocks.length, Number(expected === "가림"));
      assert.equal(section.gaps.length, Number(!Number.isFinite(h)));
      assert.equal(!!section.first, h === 8);
      if (h !== 0) {
        const point = section.gaps[0] ?? section.first;
        assert.ok(point.m > 90 && point.m < 100);
      }
    }
  });
}

test("적도와 본초 자오선의 교점만 닿은 두 셀은 검사하지 않는다", () => {
  const height = gridHeight(cell => ["262143/262143", "262144/262144"].includes(cell) ? 10 : 0);
  const site = viewpoint({ ...plan, latitude: 30 * metre, longitude: 30 * metre, elevationM: 2 },
    -30 * metre, -30 * metre, height);
  assert.equal(site.foreground, "통과");
});

test("하향 시선이 셀 내부에서 가장 낮아지는 지점도 검사한다", () => {
  const minimum = (6371000 + 1.6) * Math.cos(105 / 6371000) - 6371000;
  const height = gridHeight(cell => cell === "262144/262142" ? minimum + 0.00001 : 0);
  const trace = sight({ lat: 0, lon: 0, eye: 1.6, height }, 0, -105 * metre, 200, false);
  assert.equal(trace.state, "가림");
  assert.ok(Math.abs(trace.lastM - 105) < 1e-6);
});

test("표고를 읽은 셀 안쪽이 아니라 단면 검사 거리에 지도 좌표를 표시한다", () => {
  const site = viewpoint(plan, 0, 0, gridHeight(() => 0));
  const depth = terrainDepths(site, { az: 0, alt: 0 });
  const [front] = sightSections(site, { azimuth: 0, altitude: 0 });
  for (const point of [...depth.samples, ...front.samples.slice(1)]) {
    assert.ok(Math.abs(point.lat / metre - point.m) < 1e-6);
  }
});

test("구역 밖 전경과 천체 시선이 지나는 타일만 더 읽고 짧은 대각선 결측을 구별한다", async t => {
  const keys = [];
  const tile = Array(256).fill(Array(256).fill("0").join(",")).join("\n");
  t.mock.method(globalThis, "fetch", async url => {
    const key = url.split("/11/")[1];
    keys.push(key);
    return key === "1811/807.txt" ? new Response(null, { status: 404 }) : new Response(tile);
  });
  const lat = 35.360738, lon = 138.727373;
  const west = { ...plan, latitude: lat, longitude: 138.427373, elevationM: 3776 };
  const height = await terrain(lat, lon, { sourceId: "gsi-dem-z11" });
  keys.length = 0;
  const camera = viewpoint(west, lat, lon, height);
  // 방위 324.6959°에서 33120 m는 1812/807, 33126~33131 m는
  // 1811/807, 33150 m는 1811/806이다. 양 끝 표본으로는 결측을 놓친다.
  const diagonal = { azimuth: 324.6959, altitude: 4 };
  sightSections(camera, diagonal, false, 34000);
  await height.load();
  assert.deepEqual(keys.sort(), ["1811/806.txt", "1811/807.txt", "1811/808.txt"]);
  assert.equal(height(lat, west.longitude), 0);
  const site = viewpoint(west, lat, lon, height);
  assert.equal(site.foreground, "통과");
  const [front, sky] = sightSections(site, diagonal, false, 34000);
  assert.equal(front.gaps.length, 0);
  assert.equal(sky.trace.state, "자료 부족");
  assert.equal(sky.trace.partial.checkedM, 33120);
  assert.ok(sky.gaps[0].m > 33125 && sky.gaps[0].m < 33132);
  assert.equal(sky.samples.at(-1).height, 0);
  assert.equal(height.load(), undefined);
});

test("기울어진 사진의 시선과 두 둔덕의 진입·이탈을 거리순으로 복원한다", () => {
  const height = lat => [300, 900].includes(Math.round(lat / metre)) ? 20 : 0;
  const site = viewpoint(plan, 0, 0, height);
  const direction = photoDirection(site, ...project(site, { az: 0, alt: 0 }, 200), 200);
  const { hits } = terrainDepths(site, direction);
  // 930 m에서 곡률로 시선이 약 6.8 cm 높아져 마지막 이탈은 927.49 m 부근이다.
  assert.deepEqual(hits.map(p => Math.round(p.m)), [272, 328, 872, 927]);
  assert.deepEqual(hits.map(p => p.state), ["보임", "가림", "가림", "가림"]);
  assert.ok(Math.abs(hits[2].lat / metre - 872.5) < 0.1);
  assert.ok(Math.abs(hits[2].height - 1.66) < 0.01);
  const edge = photoDirection({ az: 10, alt: 0 }, 18, 0, 18);
  assert.ok(Math.abs(edge.az - 55) < 1e-8);
});

test("결측을 가로질러 교차점을 만들지 않고 지도에서 찍은 거리를 유지한다", () => {
  const height = lat => lat / metre < 200 ? 0 : lat / metre < 600 ? NaN : 100;
  const site = viewpoint(plan, 0, 0, height);
  const ray = { az: 0, alt: 0 };
  assert.equal(terrainDepths(site, ray).hits.length, 0);
  const point = { m: 567, lat: 567 * metre, lon: 0, height: 1.625 };
  const { hits } = terrainDepths(site, ray, point);
  assert.deepEqual(hits[0], { ...point, missing: true, state: "가림 미확인" });
});

test("분지의 앞턱과 먼 능선이 서로 다른 시선을 가린다", () => {
  const height = lat => ({ 300: 20, 900: 80 }[Math.round(lat / metre)] ?? 0);
  const site = viewpoint({ ...plan, latitude: 1200 * metre, elevationM: 61.6 }, 0, 0, height);
  const [front, sky] = sightSections(site, { azimuth: 0, altitude: 4 });
  assert.deepEqual(front.blocks.map(b => [b.entry.m, b.entry.height, b.exitM]),
    [[300, 20, 330], [900, 80, 930]]);
  assert.equal(front.first.m, 300);
  assert.equal(sky.first.m, 900);
  assert.equal(sky.first.height, 80);
  assert.equal(sky.basicM, 15000);
  assert.ok(Math.abs(front.samples.at(-1).m - 1199.99) < 1e-6);
  const near = viewpoint({ ...plan, latitude: 300 * metre, elevationM: 20 }, 0, 0,
    lat => Math.abs(lat / metre - 300) < 0.001 ? 20 : 0);
  assert.equal(sightSections(near, { azimuth: 0, altitude: 4 })[0].blocks.length, 0);
});

test("공백 전후의 가림을 잇지 않고 방향별로 최초 여부를 판정한다", () => {
  const site = viewpoint(plan, 0, 0, (lat, lon) => {
    const m = Math.round((lat + lon) / metre);
    if (m === 330 || (lon > 0 && m === 150)) return NaN;
    return m >= 300 && m <= 390 ? 50 : 0;
  });
  const [front, sky] = sightSections(site, { azimuth: 90, altitude: 4 });
  assert.equal(front.first.m, 300);
  assert.equal(sky.first, undefined);
  assert.deepEqual(sky.blocks.map(b => [b.entry.m, b.exitM]), [[300, undefined], [360, 420]]);
  assert.deepEqual(sky.gaps.map(g => g.m), [150, 330]);
});

test("250 m 양끝이 놓친 112~138 m 구간에서 확인한 위치와 경계 오차를 나눈다", () => {
  const section = east => east >= 112 && east <= 138 ? { state: "일치", error: 0 } : { state: "불일치" };
  assert.deepEqual([0, 250].map(x => section(x).state), ["불일치", "불일치"]);
  const row = refineRow(section);
  assert.equal(row.points.length, 26);
  assert.deepEqual(row.matches, [120, 130]);
  assert.deepEqual(row.boundaries, [[110, 120], [130, 140]]);
});

test("결측과 반경 밖은 불일치 경계가 아니며 양쪽 일치점을 연결하지 않는다", () => {
  const row = refineRow(east => {
    if (east === 120) return { state: "자료 부족" };
    if (east > 130) return { state: "반경 밖" };
    return east >= 110 ? { state: "전경 겹침", error: 0.1 } : { state: "전경 가림" };
  });
  assert.deepEqual(row.matches, [110, 130]);
  assert.deepEqual(row.boundaries, [[100, 110]]);
  assert.deepEqual(row.unchecked, [120, 140, 150, 160, 170, 180, 190, 200, 210, 220, 230, 240, 250]);
});

test("300 m 앞 1.6 m 능선: 지상 높이와 장애물 표고 오차를 분리한다", () => {
  const profile = lat => Math.abs(lat / metre - 300) < 1 ? 1.6 : 0;
  for (const [height, state] of [[1.2, "가림"], [2, "통과"], [1.6, "통과"]]) {
    const site = viewpoint({ ...plan, cameraM: 900 }, 0, 0, profile, height);
    assert.equal(site.eye, height);
    const trace = sight(site, 0, 0, 600, false);
    assert.equal(trace.state, state);
    // 구면과 수평선의 차이는 300 m에서 약 7 mm다.
    assert.ok(Math.abs(trace.clearanceM - (height - 1.6 + 0.007)) < 0.001);
    assert.equal(trace.range, undefined);
    if (height === 1.6) {
      assert.equal(sight(site, 0, 0, 600, false, 0.5).range, "경계");
      assert.equal(sight(site, 0, 0, 600, false, 0).range, "통과");
    }
  }
});

test("표고 누락 뒤에도 시선을 확실히 막는 능선은 가림으로 남긴다", () => {
  const site = viewpoint(plan, 0, 0, lat => {
    const distance = Math.round(lat / metre);
    return distance === 300 ? NaN : distance === 450 ? 3 : 0;
  });
  const trace = sight(site, 0, 0, 600, false, 0.5);
  assert.equal(trace.state, "가림");
  assert.equal(trace.range, "가림");
  assert.equal(trace.lastM, 450);
  assert.equal(trace.missing, true);
});

test("첫 가림 뒤 더 높은 능선이나 결측이 있으면 경계로 단정하지 않는다", () => {
  for (const [next, expected] of [[3, "가림"], [NaN, "미확인"]]) {
    const site = viewpoint(plan, 0, 0, lat => {
      const m = Math.round(lat / metre);
      return m === 300 ? 1.8 : m === 450 ? next : 0;
    });
    const trace = sight(site, 0, 0, 600, false, 0.5);
    assert.equal(trace.lastM, 300);
    assert.equal(trace.range, expected);
  }
});

test("정오를 걸친 접촉과 양쪽 정각 표본이 놓친 접촉을 초 단위로 찾는다", () => {
  const noon = 12 * 3600;
  const samples = [];
  for (const start of [noon, noon - 7200]) {
    for (let s = start; s < start + 7200; s++) {
      const t = s - noon;
      samples[s] = t >= -18 && t <= 13 ? Math.abs(t + 4)
        : t >= 192 && t <= 216 ? Math.abs(t - 201) : null;
    }
  }
  const { windows, checked } = moonWindows(samples);
  assert.deepEqual(windows.map(r => [r.start - noon, r.best - noon, r.end - noon]),
    [[-18, -4, 13], [192, 201, 216]]);
  assert.deepEqual(checked.map(r => [r.start, r.end]), [[noon - 7200, noon + 7199]]);
});

test("자료 누락과 미계산 초는 검사 범위도 끊고 불일치는 접촉만 끊는다", () => {
  const { windows, checked, missing } = moonWindows([0, undefined, 1, , 2, null, 0]);
  assert.deepEqual(missing.map(r => [r.start, r.end]), [[1, 1]]);
  assert.deepEqual(windows.map(r => [r.startKnown, r.endKnown]),
    [[false, false], [false, false], [false, true], [true, false]]);
  assert.deepEqual(windows.map(r => [r.start, r.end]), [[0, 0], [2, 2], [4, 4], [6, 6]]);
  assert.deepEqual(checked.map(r => [r.start, r.end]), [[0, 0], [2, 2], [4, 6]]);
});

const m31 = { ...plan, target: "M31", latitude: 35.36, longitude: 138.73, elevationM: 3776,
  focalLengthMm: 150, toleranceDeg: 0.25 };
const time = new Date("2026-12-18T16:17:00Z");

const custom = { ...m31, target: "custom", targetName: "안드로메다", frameEpoch: "J2000",
  raUnit: "hours", ra: "00:42:44.330", dec: "+41:16:07.50", mode: "outline" };
const ellipse = { ...custom, majorArcmin: 190, minorArcmin: 60, paDeg: 38 };

test("직접 입력한 점과 작은 타원은 M31 크기로 잘리지 않는다", () => {
  const site = viewpoint(m31, 35.2958, 138.8255, () => 858.99);
  const state = target => alignment({ ...target, focalLengthMm: 330 }, site, time).state;
  assert.equal(state(custom), "일치");
  assert.equal(state(ellipse), "윤곽 잘림");
  assert.equal(state({ ...ellipse, majorArcmin: 10, minorArcmin: 5 }), "일치");
});

test("기울기는 M31과 수평선을 함께 돌리며 방위·고도와 지형 가림은 유지한다", () => {
  const site = viewpoint(m31, 35.2958, 138.8255, () => 858.99);
  const check = rollDeg => alignment({ ...m31, rollDeg, mode: "outline", focalLengthMm: 250 }, site, time);
  const body = check(0);
  assert.equal(body.state, "윤곽 잘림");
  for (const roll of [-90, 90]) {
    const portrait = check(roll);
    assert.equal(portrait.state, "일치");
    assert.equal(portrait.azimuth, body.azimuth);
    assert.equal(portrait.altitude, body.altitude);
  }
  const horizon = [{ az: site.az - 1, alt: 0 }, { az: site.az + 1, alt: 0 }];
  const major = [skyEdge(site, body, 0), skyEdge(site, body, Math.PI)];
  for (const pair of [horizon, major]) {
    const angle = roll => {
      const lens = framing({ ...m31, focalLengthMm: 250, rollDeg: roll });
      const [[x, y], [u, v]] = pair.map(p => project(site, p, 250, lens));
      return Math.atan2(v - y, u - x);
    };
    assert.ok(Math.abs(Math.cos(angle(30) - angle(0) + Math.PI / 6) - 1) < 1e-12);
  }
  const clear = rollDeg => alignment({ ...m31, mode: "outline", rollDeg }, site, time).skyTrace;
  assert.deepEqual(clear(30), clear(0));
});

test("M31 중심이 들어와도 세로 반화각 2.08°에서는 윤곽이 잘린다", () => {
  const site = viewpoint(m31, 35.2958, 138.8255, () => 858.99);
  for (const focalLengthMm of [150, 330]) {
    const camera = { ...m31, focalLengthMm };
    assert.equal(alignment(camera, site, time).state, "일치");
    const full = alignment({ ...camera, mode: "outline" }, site, time);
    assert.equal(full.state, focalLengthMm === 150 ? "일치" : "윤곽 잘림");
  }
  for (let minute = -5; minute <= 5; minute++) {
    const date = new Date(+time + minute * 60000);
    const full = alignment({ ...m31, mode: "outline" }, site, date);
    assert.equal(full.error, alignment(m31, site, date).error);
  }
});

test("M31 화각 잘림은 이후 지형 자료가 비어 있어도 확인 가능", () => {
  const site = viewpoint(m31, 35.2958, 138.8255, () => 858.99);
  site.height = () => NaN;
  const full = { ...m31, mode: "outline" };
  assert.equal(alignment(full, site, time).state, "자료 부족");
  assert.equal(alignment({ ...full, focalLengthMm: 330 }, site, time).state, "윤곽 잘림");
});

test("M31 중심선 밖 능선과 표고 결측은 전체 윤곽 후보에서 제외", () => {
  for (const [height, state] of [[6000, "천체 가림"], [NaN, "자료 부족"]]) {
    const site = viewpoint(m31, 35.2958, 138.8255, (lat, lon) => {
      const north = lat - 35.2958;
      const west = (138.8255 - lon) * Math.cos(35.2958 * Math.PI / 180);
      return north > 0.04 && west < north * Math.tan(50 * Math.PI / 180) ? height : 858.99;
    });
    assert.equal(alignment(m31, site, time).state, "일치");
    assert.equal(alignment(custom, site, time).state, "일치");
    assert.equal(alignment(ellipse, site, time).state, state);
    const full = alignment({ ...m31, mode: "outline" }, site, time);
    assert.equal(full.state, state);
    assert.equal(full.error, undefined);
  }
});

test("전경 직전 40 m의 높은 앞턱과 표고 누락, 평지 구분", () => {
  for (const [height, expected] of [[100, "가림"], [NaN, "자료 부족"], [0, "통과"]]) {
    const site = viewpoint(plan, 0, 0, lat => {
      const m = lat / metre;
      return m >= 950 && m <= 980 ? height : 0;
    });
    assert.equal(site.foreground, expected);
    assert.equal(Math.round(site.trace.lastM), height === 0 ? 1000 : 960);
    if (height !== 0) assert.equal(alignment(plan, site, sample).error, undefined);
  }
});

test("30 m 미만 잔여 구간도 검사하고 전경점 자체는 제외", () => {
  const gap = viewpoint(plan, 0, 0, lat => lat / metre > 995 ? NaN : 0);
  assert.equal(gap.foreground, "자료 부족");
  const peak = viewpoint(plan, 0, 0, lat => lat / metre >= 1000 ? 50 : 0);
  assert.equal(peak.foreground, "통과");
  assert.ok(peak.trace.lastM > 995 && peak.trace.lastM < peak.distance);
});

test("전경과 같은 셀의 차폐는 미확인, 독립된 앞 셀은 가림", () => {
  const height = lat => lat / metre > 950 ? 50 : 0;
  height.cellAt = lat => lat / metre > 950 ? 1 : 0;
  const same = viewpoint(plan, 0, 0, height);
  assert.equal(same.foreground, "자료 부족");
  assert.match(same.trace.reason, /같은 표고 셀/);
  assert.equal(viewpoint(plan, 975 * metre, 0, height).foreground, "자료 부족");
  height.cellAt = lat => Math.floor(lat / metre / 10);
  assert.equal(viewpoint(plan, 0, 0, height).foreground, "가림");
});

test("같은 눈높이의 후지산 달 중심 후보는 지도와 지형 검사에서 모두 일치한다", () => {
  const fuji = { ...plan, latitude: 35.36, longitude: 138.73, elevationM: 3776,
    cameraM: 901.6, offsetYDeg: 0, toleranceDeg: 0.02, moonCriterion: "center" };
  const time = new Date("2026-12-19T16:12:00Z");
  const map = createSearch(fuji);
  const sky = map.sky(time);
  const { ll } = map.candidate(sky);
  assert.ok(map.matches(sky, ll).error < 1e-8);
  const expected = map.inspect(sky, ll);
  assert.ok(Math.abs(expected.bearing - 280.261144) < 1e-6);
  const site = viewpoint(fuji, ...ll, () => 900, 1.6);
  const result = alignment(fuji, site, time);
  assert.equal(result.state, "전경 겹침", JSON.stringify({ az: site.az, alt: site.alt, x: result.x, y: result.y }));
  assert.equal(site.az, expected.bearing);
  assert.equal(site.alt, expected.altitude);
  assert.ok(Math.abs(result.x) <= fuji.toleranceDeg && Math.abs(result.y) <= fuji.toleranceDeg);

  const raised = viewpoint(fuji, ...ll, () => 920);
  assert.equal(alignment(fuji, raised, time).state, "불일치");
  const ridge = viewpoint(fuji, ...ll, (lat, lon) => lon < 138.85 ? 4000 : 900);
  assert.equal(alignment(fuji, ridge, time).state, "전경 가림");
});

test("후지산 지형 표본에서 달의 방향과 중심 겹침을 구별", () => {
  const fuji = { ...plan, latitude: 35.36, longitude: 138.73, elevationM: 3776 };
  const site = viewpoint(fuji, 35.349496605, 138.852756342, () => 858.99);
  const above = alignment(fuji, site, sample);
  assert.equal(above.state, "일치");
  assert.ok(Math.abs(above.azimuth - 276.018034) < 0.02);
  assert.ok(Math.abs(above.altitude - 16.573428) < 0.02);
  const centered = alignment({ ...fuji, offsetYDeg: 0, toleranceDeg: 4 }, site, sample);
  assert.equal(centered.state, "불일치");
  assert.equal(centered.error, undefined);
});

const wide = { ...plan, elevationM: 1.68, focalLengthMm: 18, offsetXDeg: 44.72,
  offsetYDeg: 31, toleranceDeg: 0.01, mode: "outline" };
const dist = 0.0024700232794489492;

test("광각 사진 모서리에서 달 중심은 들어와도 오른쪽 끝은 45.012926°로 잘린다", () => {
  const site = viewpoint(wide, 0, 0, () => 0);
  const position = { azimuth: 44.7200261521912, altitude: 23.119823221311183, dist };
  assert.equal(alignment({ ...wide, mode: "center" }, site, sample, position).state, "일치");
  assert.equal(alignment(wide, site, sample, position).state, "불일치");
});

test("광각 사진 네 변에서 달 원반이 접하는 위치 바로 안팎을 구분한다", () => {
  // 아래쪽 경계도 지평선 위에 두고, 원반이 닿는 중심 투영각에서 0.0001°씩 옮긴다.
  const site = { ...viewpoint(wide, 0, 0, () => 0), alt: 50 };
  const rad = Math.PI / 180;
  for (const sign of [-1, 1]) {
    for (const delta of [-0.0001, 0.0001]) {
      for (const [x, y] of [[sign * (44.707064 + delta), 31], [40, sign * (33.361093 + delta)]]) {
        const { az, alt } = photoDirection(site, Math.tan(x * rad), -Math.tan(y * rad), 1);
        const frame = { ...wide, offsetXDeg: x, offsetYDeg: y };
        const result = alignment(frame, site, sample, { azimuth: az, altitude: alt, dist });
        assert.equal(result.state, delta < 0 ? "일치" : "불일치", `(${x}°, ${y}°)`);
      }
    }
  }
});

const moon = { ...m31, target: "moon", focalLengthMm: 200, offsetYDeg: 0, toleranceDeg: 4 };
const point = viewpoint(moon, 35.349496605, 138.852756342, () => 860.59);

test("눈높이 사진은 목표 간격을 뺀 뒤 각 축의 경계를 포함한다", () => {
  for (const target of ["moon", "M31"]) {
    const options = { ...moon, target, moonCriterion: "center", toleranceXDeg: 0.2, toleranceYDeg: 0.02 };
    const position = { azimuth: point.az, altitude: point.alt + 1, dist: 0.0026 };
    const at = (x, y, toleranceXDeg = 0.2) => alignment({
      ...options, offsetXDeg: -x, offsetYDeg: 1 - y, toleranceXDeg,
    }, point, sample, position);
    assert.ok(at(0.18, 0.01).error > 0);
    assert.ok(at(-0.2, 0.02).error > 0);
    assert.equal(at(0.01, 0.03).state, "불일치");
    assert.ok(at(0, 0.01, 0).error > 0);
    assert.equal(at(0.001, 0.01, 0).state, "불일치");
  }
});

test("달 중심은 ±4° 안이지만 전경점과 원반 사이에 빈 하늘이 남는다", () => {
  const center = alignment({ ...moon, moonCriterion: "center" }, point, sample);
  assert.equal(center.state, "일치");
  assert.ok(Math.abs(center.y - 2.06917) < 0.00001);
  assert.ok(center.separationDeg > center.y && center.separationDeg < 2.0693);
  assert.ok(center.radiusDeg > 0.24 && center.radiusDeg < 0.29);
  assert.equal(center.overlap, false);
  for (const moonCriterion of ["disk", "lower"]) {
    const r = alignment({ ...moon, moonCriterion, contactToleranceDeg: 0.02 }, point, sample);
    assert.equal(r.state, "불일치");
    assert.equal(r.error, undefined);
  }
});

test("달 아래쪽 접촉은 위쪽 경계와 접촉 오차 밖을 제외하고 다른 능선도 검사한다", () => {
  const eq = Astronomy.Equator(Astronomy.Body.Moon, sample, point.observer, true, true);
  const { azimuth, altitude } = Astronomy.Horizon(sample, point.observer, eq.ra, eq.dec);
  const radius = Math.asin(1737.4 / (eq.dist * Astronomy.KM_PER_AU)) * 180 / Math.PI;
  const contact = { ...moon, moonCriterion: "lower", contactToleranceDeg: 0.01,
    toleranceXDeg: 0, toleranceYDeg: 0 };
  const at = (dy, options = {}) => alignment(contact,
    { ...point, az: azimuth, alt: altitude - dy, ...options }, sample);
  assert.ok(at(radius).error < 1e-9);
  assert.equal(at(-radius).error, undefined);
  assert.equal(at(radius + 0.011).error, undefined);
  assert.ok(at(radius + 0.009).error < 0.01);
  assert.equal(at(radius + 0.009).centerMatch, false);
  assert.equal(at(radius, { az: azimuth + 0.1 }).error, undefined);
  assert.equal(at(radius, { height: () => 5500 }).state, "천체 가림");
  const disk = { ...moon, moonCriterion: "disk" };
  for (const sign of [-1, 1]) {
    const site = { ...point, az: azimuth, alt: altitude + sign * radius };
    assert.equal(alignment(disk, site, sample).state, "전경 겹침");
  }
});

test("달 중심이 보여도 하단을 가리는 먼 능선이 있으면 접촉에서 제외", () => {
  // WGS84에서 달 하단 방향(방위 276.018263°, 고도 16.307162°)에 놓인 전경.
  const contact = { ...moon, latitude: 35.35798041290124, longitude: 138.75405903438167,
    elevationM: 3508.927695, moonCriterion: "lower", contactToleranceDeg: 0.02 };
  const site = viewpoint(contact, point.lat, point.lon, (lat, lon) => {
    const distance = Math.hypot(lat - point.lat, (lon - point.lon) * Math.cos(point.lat * Math.PI / 180)) / metre;
    return Math.abs(distance - 12000) < 20 ? 4416.9661 : 860.59;
  });
  assert.equal(site.foreground, "통과");
  assert.equal(alignment({ ...contact, moonCriterion: "center" }, site, sample).state, "전경 겹침");
  for (const mode of ["center", "outline"]) {
    const result = alignment({ ...contact, mode }, site, sample);
    assert.equal(result.state, "천체 가림");
    assert.equal(result.trace.lastM, 12000);
    assert.equal(result.error, undefined);
  }
});

test("전경과 다른 방향의 장애물은 천체 가림으로 판정", () => {
  const fuji = { ...plan, latitude: 35.36, longitude: 138.73, elevationM: 3776 };
  const site = viewpoint(fuji, 35.349496605, 138.852756342,
    (lat, lon) => lon < 138.72 ? 5500 : 858.99);
  assert.equal(site.foreground, "통과");
  const result = alignment(fuji, site, sample);
  assert.equal(result.state, "천체 가림");
  assert.ok(result.trace.lastM > site.distance);
  assert.equal(result.error, undefined);
});
