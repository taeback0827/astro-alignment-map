import test from "node:test";
import assert from "node:assert/strict";
import Astronomy from "../vendor/astronomy-engine/astronomy.browser.min.js";
import { createSearch, targetError } from "../alignment.mjs";
import { alignment, skyPosition, viewpoint } from "../alignment.js";

globalThis.Astronomy = Astronomy;
const plan = {
  target: "jupiter", date: "2026-12-20", timeZone: "Asia/Tokyo",
  latitude: 35.36, longitude: 138.73, elevationM: 3776, cameraM: 901.6, radiusKm: 30,
  sensorWidthMm: 36, sensorHeightMm: 24, focalLengthMm: 200, mode: "center",
  offsetXDeg: 0, offsetYDeg: 0, toleranceDeg: 0.25,
};
const anchor = { observer: new Astronomy.Observer(plan.latitude, plan.longitude, plan.elevationM) };

// JPL Horizons OBSERVER, GEODETIC coord@399, 138.73,35.36,3.776, AIRLESS, 4, EXTRA_PREC.
for (const [target, samples] of [
  ["jupiter", [[38.960417889, -32.000568803], [64.097739507, -10.435153826]]],
  ["venus", [[293.685214696, -48.685871177], [283.774558185, -51.632729155]]],
]) {
  test(`${target} · JPL 무굴절 방향과 날짜 복귀, 지평선 아래`, () => {
    const settings = { ...plan, target };
    const model = createSearch(settings);
    const dates = [plan.date, "2027-01-20"].map(d => new Date(d + "T18:00:00+09:00"));
    const first = model.sky(dates[0]);
    for (const i of [0, 1, 0]) {
      const sky = model.sky(dates[i]);
      const detail = skyPosition(settings, anchor, dates[i]);
      for (const position of [sky, detail]) {
        assert.ok(Math.abs(position.azimuth - samples[i][0]) < 0.005);
        assert.ok(Math.abs(position.altitude - samples[i][1]) < 0.005);
      }
      assert.equal(model.candidate(sky), null);
      if (!i) assert.deepEqual(sky, first);
    }
  });

  test(`${target} · 고정 핀의 실제 눈높이, 화각, 지형 가림과 결측`, () => {
    const settings = { ...plan, target };
    const model = createSearch(settings);
    const time = new Date(plan.date + (target === "jupiter" ? "T09:00:00+09:00" : "T04:00:00+09:00"));
    const sky = model.sky(time);
    const { ll } = model.candidate(sky);
    assert.ok(model.matches(sky, ll));
    const site = viewpoint(settings, ...ll, () => 900);
    const detail = alignment(settings, site, time);
    assert.equal(detail.state, "일치");
    assert.equal(detail.ellipse, null);
    assert.ok(Math.abs(detail.altitude - sky.altitude) > 0.01);
    assert.ok(Math.abs(detail.altitude - model.inspect(sky, ll).skyAltitude) < 0.00001);
    assert.equal(alignment(settings, site, new Date(plan.date + "T18:00:00+09:00")).state, "지평선 이하");
    const shifted = { ...detail, altitude: detail.altitude + 0.2 };
    assert.equal(alignment({ ...settings, focalLengthMm: 5000 }, site, time, shifted).frame, "중심 화면 밖");
    for (const [height, state] of [[5000, "전경 가림"], [undefined, "자료 부족"]]) {
      const blocked = viewpoint(settings, ...ll, (lat, lon) => lat === ll[0] && lon === ll[1] ? 900 : height);
      assert.equal(alignment(settings, blocked, time).state, state);
      // 전경에서 약 200 m 뒤의 능선만 변경
      const sign = Math.sign(plan.longitude - ll[1]);
      const ridge = viewpoint(settings, ...ll, (lat, lon) => sign * (lon - plan.longitude) > 0.002 ? height : 900);
      assert.equal(ridge.foreground, "통과");
      assert.equal(alignment(settings, ridge, time).state, height ? "천체 가림" : "자료 부족");
    }
  });
}

test("목성 · 지평선 위 JPL 무굴절 방향과 계산 기간", () => {
  const model = createSearch(plan);
  const sky = model.sky(new Date("2026-12-21T00:41:00+09:00"));
  assert.ok(Math.abs(sky.azimuth - 105.959425942) < 0.005);
  assert.ok(Math.abs(sky.altitude - 43.047689106) < 0.005);
  assert.throws(() => createSearch({ ...plan, mode: "outline" }), /중심 정렬만/);
  for (const date of ["1900-01-01", "2100-12-31"]) assert.equal(targetError({ ...plan, date }), "");
  for (const date of ["1899-12-31", "2101-01-01"])
    assert.throws(() => createSearch({ ...plan, date }), /계산 범위 밖/);
});
