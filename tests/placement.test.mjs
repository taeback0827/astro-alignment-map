import test from "node:test";
import assert from "node:assert/strict";
import Astronomy from "../vendor/astronomy-engine/astronomy.browser.min.js";
import { alignment, contourContact, moonTarget } from "../alignment.js";

globalThis.Astronomy = Astronomy;
const moon = { azimuth: 0, altitude: 0, radiusDeg: 0.25 };
const column = (az, alt) => ({ top: { az, alt, foreground: "통과" } });

test("45도 사면에서는 아랫끝보다 오른쪽 가장자리가 먼저 닿는다", () => {
  // 접평면 y = x - r√2. 원점에서 직선까지 거리는 r이다.
  const r = Math.tan(Math.PI / 720);
  const slope = [-1, 1].map(k => column(k * 0.25,
    Math.atan((k - Math.SQRT2) * r / Math.hypot(1, r)) * 180 / Math.PI));
  const { gap, edge, point } = contourContact(moon, slope);
  assert.ok(Math.abs(gap) < 1e-9);
  assert.ok(edge.az > 0.17 && edge.alt < -0.17 && edge.alt > -0.18);
  assert.ok(Math.abs(point.az - edge.az) < 1e-9);
});

test("지름의 ¼ 간격과 겹침은 부호가 반대이며 끝점 밖으로 연장하지 않는다", () => {
  for (const gap of [0.125, -0.125]) {
    const line = [column(0, -0.25 - gap), column(1, -0.25 - gap)];
    assert.ok(Math.abs(contourContact(moon, line).gap - gap) < 0.00002);
  }
  assert.ok(contourContact(moon, [column(1, 0), column(2, 0)]).gap > 0.74);
});

test("높이 누락, 가림, 불충분한 해상도를 가로질러 접점을 만들지 않는다", () => {
  for (const top of [{ foreground: "자료 부족" }, { foreground: "가림" }, { uncertain: true }]) {
    assert.equal(contourContact(moon, [column(-1, 0), { top }, column(1, 0)]), undefined);
  }
});

test("지름 단위 목표는 각반지름을 따라 변하고 고정점이 가려져도 다른 능선으로 바꾸지 않는다", () => {
  const plan = { target: "moon", moonCriterion: "lower", toleranceDeg: 0.02, contactToleranceDeg: 0.02,
    placement: { unit: "diameter", x: 0, y: 0.75, gap: 0.25 } };
  assert.equal(moonTarget(plan, 0.25).y, 0.375);
  assert.ok(Math.abs(moonTarget(plan, 0.28).y - 0.42) < 1e-10);
  const site = { az: 0, alt: 0, observer: {}, foreground: "가림" };
  const position = { azimuth: 0, altitude: 0.375, dist: 1737.4 / Math.sin(Math.PI / 720) / Astronomy.KM_PER_AU };
  const result = alignment(plan, site, null, position);
  assert.equal(result.state, "전경 가림");
  assert.equal(result.error, undefined);
  assert.ok(Math.abs(result.lowerErrorDeg - 0.125) < 1e-10);
  assert.ok(result.contactErrorDeg < 1e-10);
});
