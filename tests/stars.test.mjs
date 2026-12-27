import test from "node:test";
import assert from "node:assert/strict";
import { alignment } from "../alignment.js";
import { targetError } from "../alignment.mjs";
import { fujiVerdict } from "../fuji-data.js";

// 합성 하늘에서 적경(도)을 방위로 사용한다. 시간마다 별 위치를 독립적으로 바꾼다.
const star = (targetName, ra, role = "required") =>
  ({ targetName, role, frameEpoch: "J2000", raUnit: "degrees", ra: String(ra), dec: "0" });
const plan = {
  ...star("중앙", 10), target: "custom", mode: "center", offsetXDeg: 0, offsetYDeg: 0, toleranceDeg: 0.01,
  sensorWidthMm: 36, sensorHeightMm: 18, focalLengthMm: 18 / Math.tan(2 * Math.PI / 180),
  stars: [star("왼쪽", 8.5), star("오른쪽", 11.5)],
};
function evaluate(options = {}, { building = 90, hill = 90, missing = 90, time = 0 } = {}) {
  let angle;
  const observer = {};
  globalThis.Astronomy = {
    Body: { Star1: "star" },
    DefineStar(_, ra) { angle = ra * 15; },
    Equator(_, date, at) {
      assert.equal(at, observer);
      assert.equal(date, time);
      return { ra: angle };
    },
    Horizon(date, at, ra) {
      assert.equal(at, observer);
      assert.equal(date, time);
      return { azimuth: ra + (time === Math.sign(ra - 10) ? time * 2 : 0), altitude: 0 };
    },
  };
  const near = (a, b) => Math.abs(a - b) < 0.05;
  const height = (lat, lon) => near(Math.atan2(lon, lat) * 180 / Math.PI, hill) ? 100 : 0;
  height.fujiRay = (_, az) => near(az, building) ? { state:"가림", hit:{distance: 10} }
    : { state: near(az, missing) ? "자료 부족" : "통과" };
  const site = { lat:0, lon:0, distance:100, az:10, alt:0, eye:10, height, observer, foreground:"통과" };
  return alignment({ ...plan, ...options }, site, time);
}

test("가로 반화각 1°와 2° 및 카메라 회전", () => {
  const narrow = evaluate({ focalLengthMm: 18 / Math.tan(Math.PI / 180) });
  assert.equal(narrow.error, undefined);
  assert.deepEqual(narrow.group.rows.map(r => r.frame), ["화면 안", "중심 화면 밖", "중심 화면 밖"]);
  assert.equal(evaluate().error, 0);
  assert.equal(evaluate({ rollDeg: 90 }).state, "별 잘림");
  assert.equal(evaluate({ frameX: 75 }).group.reason, "오른쪽 · 화면 밖");
});

test("별 사이의 가림과 필수 별의 지형·건물 가림 구분", () => {
  assert.equal(evaluate({}, { building: 10.75, hill: 10.75 }).error, 0);
  const building = evaluate({}, { building: 11.5 });
  assert.equal(building.error, undefined);
  assert.equal(fujiVerdict({}, building)[1], "building");
  assert.equal(building.group.reason, "오른쪽 · 건물 가림");
  const terrain = evaluate({}, { hill: 11.5 });
  assert.equal(terrain.group.reason, "오른쪽 · 지형 가림");
  assert.equal(terrain.group.rows[2].building, "통과");
  assert.equal(evaluate({}, { hill: 10 }).group.reason, "중앙 · 지형 가림");
});

test("자료 부족과 참고 별, 다른 시각의 성공을 합산하지 않음", () => {
  const pending = evaluate({}, { missing: 11.5 });
  assert.equal(pending.state, "자료 부족");
  assert.equal(pending.error, undefined);
  const options = { stars: [plan.stars[0], star("오른쪽", 11.5, "optional")] };
  for (const blockers of [{ missing: 11.5 }, { hill: 11.5 }, { building: 11.5 }, { time: 1 }])
    assert.equal(evaluate(options, blockers).error, 0);
  assert.equal(evaluate({}, { time: -1 }).group.reason, "왼쪽 · 화면 밖");
  assert.equal(evaluate({}, { time: 1 }).group.reason, "오른쪽 · 화면 밖");
  assert.equal(evaluate({}, { time: 1 }).error, undefined);
});

test("좌표·기준·이름과 타원 혼용 검증", () => {
  assert.equal(targetError(plan), "");
  for (const change of [{ frameEpoch:"B1950" }, { ra:"360" }, { dec:"-91" }, { role:"other" }, { targetName:"중앙" }])
    assert.ok(targetError({ ...plan, stars: [{ ...plan.stars[0], ...change }] }));
  assert.ok(targetError({ ...plan, majorArcmin:1, minorArcmin:1, paDeg:0 }));
});
