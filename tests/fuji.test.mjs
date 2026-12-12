import test from "node:test";
import assert from "node:assert/strict";
import Astronomy from "../vendor/astronomy-engine/astronomy.browser.min.js";
import { alignment, viewpoint } from "../alignment.js";

globalThis.Astronomy = Astronomy;
const metre = 180 / (Math.PI * 6371000);
const plan = {
  latitude: 1000 * metre, longitude: 0, elevationM: 50, radiusKm: 30,
  sensorWidthMm: 36, sensorHeightMm: 24, focalLengthMm: 200,
  offsetXDeg: 0, offsetYDeg: 2, toleranceDeg: 0.2, target: "moon", mode: "center"
};
const sample = new Date("2026-12-19T15:41:00Z");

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
