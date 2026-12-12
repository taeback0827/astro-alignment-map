import test from "node:test";
import assert from "node:assert/strict";
import Astronomy from "../vendor/astronomy-engine/astronomy.browser.min.js";
import { alignment, moonLight, skyEdge, viewpoint } from "../alignment.js";
import { project } from "../silhouette.js";

globalThis.Astronomy = Astronomy;
const plan = {
  target: "moon", latitude: 35.36, longitude: 138.73, elevationM: 3776, radiusKm: 30,
  sensorWidthMm: 36, sensorHeightMm: 24, focalLengthMm: 200, mode: "outline",
  offsetXDeg: 0, offsetYDeg: 0, toleranceDeg: 1, moonCriterion: "lower", contactToleranceDeg: 0,
};
const site = viewpoint(plan, 35.349496605, 138.852756342, () => 860.59);
const time = new Date("2026-12-19T15:41:00Z");
const moon = {
  azimuth: site.az, altitude: site.alt + 0.25,
  dist: 1737.4 / Math.sin(Math.PI / 720) / Astronomy.KM_PER_AU,
};
const half = (sign, phase = 90) => moonLight(moon, {
  azimuth: moon.azimuth, altitude: moon.altitude + sign * Math.acos(moon.dist) * 180 / Math.PI, dist: 1,
}, phase);
const check = (light, options = {}) => alignment({ ...plan, ...options }, site, time, { ...moon, light });

test("원반 아래에 닿은 반달은 아래쪽이 밝을 때만 밝은 호에 접촉한다", () => {
  for (const sign of [-1, 1]) {
    const light = half(sign);
    assert.ok(Math.abs(light.fraction - 0.5) < 1e-12);
    assert.equal(check(light).state, "아래 접촉");
    assert.equal(check(light, { brightOnly: true }).state, sign < 0 ? "아래 접촉" : "불일치");
  }
});

test("위쪽의 어두운 반쪽만 잘려도 원반 전체는 화각 밖이다", () => {
  const crop = { sensorHeightMm: 2 * 200 * Math.tan(0.3 * Math.PI / 180), brightOnly: true };
  assert.equal(check(half(-1), crop).state, "불일치");
  assert.equal(check(half(-1), { ...crop, mode: "center" }).state, "아래 접촉");
});

test("같은 밝기라도 상현과 하현을 구분하고 조건을 끄면 둘 다 복원한다", () => {
  const phaseFilter = { min: 49, max: 51, trend: "waxing" };
  for (const phase of [90, 270]) {
    const light = half(1, phase);
    assert.equal(check(light, { phaseFilter }).state, phase === 90 ? "아래 접촉" : "불일치");
    assert.equal(check(light, { phaseFilter: { min: 51, max: 100 } }).state, "불일치");
    assert.equal(check(light).state, "아래 접촉");
  }
});

test("태양과 일직선인 삭과 망에는 밝은 쪽 방향을 정하지 않는다", () => {
  for (const phase of [0, 180]) {
    const sun = { azimuth: moon.azimuth + phase, altitude: phase ? -moon.altitude : moon.altitude, dist: 1 };
    const light = moonLight(moon, sun, phase);
    assert.equal(light.angle, null);
    assert.equal(light.fraction, phase / 180);
    assert.equal(check(light, { brightOnly: true }).state, phase ? "아래 접촉" : "불일치");
  }
});

test("광축을 옮겨도 전경과 맞닿은 밝은 호 끝은 같은 사진 좌표다", () => {
  const result = check(half(-1));
  const limb = skyEdge(site, result, result.light.angle);
  for (const az of [site.az, site.az + 4]) {
    const camera = { az, alt: site.alt + 2 };
    const [x, y] = project(camera, limb, 200);
    const [u, v] = project(camera, site, 200);
    assert.ok(Math.hypot(x - u, y - v) < 1e-9);
  }
});

test("천정을 향한 카메라를 90° 돌리면 전경과 밝은 호가 함께 돈다", () => {
  // 천정에서는 광축을 고정한 채 기준 방위만 바꿔 사진 축을 회전할 수 있다.
  const body = { azimuth: 0, altitude: 88, radiusDeg: 0.25, dist: moon.dist };
  const sun = { azimuth: 90, altitude: 0, dist: 1 };
  const { angle } = moonLight(body, sun, 90);
  const limb = skyEdge(site, body, angle);
  for (const direction of [limb, { az: 45, alt: 89 }]) {
    const [x, y] = project({ az: 0, alt: 90 }, direction, 200);
    const [u, v] = project({ az: 90, alt: 90 }, direction, 200);
    assert.ok(Math.hypot(u + y, v - x) < 1e-9);
  }
});
