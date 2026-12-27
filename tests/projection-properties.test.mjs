import test from "node:test";
import assert from "node:assert/strict";
import Astronomy from "../vendor/astronomy-engine/astronomy.browser.min.js";
import { createSearch } from "../alignment.mjs";
import { alignment, viewpoint } from "../alignment.js";

globalThis.Astronomy = Astronomy;
const plan = {
  latitude: 35.36, longitude: 138.73, elevationM: 3776, cameraM: 901.6, radiusKm: 30,
  sensorWidthMm: 36, sensorHeightMm: 24, focalLengthMm: 200, target: "moon",
  offsetXDeg: 0, offsetYDeg: 0, toleranceDeg: 0.02, mode: "center",
};
const midnight = Date.parse("2026-12-20T00:00:00+09:00");
const time = minute => new Date(midnight + minute * 60000);

test("#92 같은 눈높이와 위치에서는 지도와 평지의 전경 방향이 같다", () => {
  for (let seed = 92; seed < 116; seed++) {
    const ground = 820 + seed % 11 * 20;
    const input = { ...plan, cameraM: ground + 1.6, moonCriterion: "center" };
    const model = createSearch(input);
    const date = time(61 + seed % 20);
    const sky = model.sky(date);
    const { ll } = model.candidate(sky);
    const pin = model.inspect(sky, ll);
    const site = viewpoint(input, ...ll, () => ground, 1.6);
    assert.ok(pin.matched);
    assert.ok(Math.abs(site.az - pin.bearing) < 1e-8, `seed=${seed} ${site.az} ≠ ${pin.bearing}`);
    assert.ok(Math.abs(site.alt - pin.altitude) < 1e-8);
    assert.ok(Number.isFinite(alignment(input, site, date).error));
  }
});

test("#41 방향 제한에 탈락해도 핀의 실제 방위와 투영 좌표는 보존한다", () => {
  const model = createSearch(plan);
  for (let seed = 41; seed < 61; seed++) {
    const sky = model.sky(time(seed + 20));
    const { ll } = model.candidate(sky);
    const pin = model.inspect(sky, ll);
    const direction = { az: (pin.bearing + 180) % 360, width: seed % 15 + 1 };
    const restricted = createSearch({ ...plan, direction });
    assert.equal(restricted.matches(sky, ll), null);
    assert.deepEqual(restricted.inspect(sky, ll), { ...pin, matched: false }, `seed=${seed}`);
  }
});

test("#103 고고도 M31의 일치 증인이 있으면 역산한 후보도 같은 하늘에서 일치한다", () => {
  for (let seed = 103; seed < 135; seed++) {
    const input = { ...plan, target: "M31", focalLengthMm: 70,
      offsetXDeg: 0.1 + seed % 8 / 25, offsetYDeg: 8.9 + seed % 6 / 30, toleranceDeg: 0.5 };
    const model = createSearch(input);
    const sky = model.sky(time(1049 + seed % 3));
    assert.ok(model.matches(sky, [35.354425, 138.718569]), `seed=${seed} 고정점`);
    const candidate = model.candidate(sky);
    assert.ok(candidate, `seed=${seed} 후보 없음`);
    assert.ok(model.matches(sky, candidate.ll), `seed=${seed} 후보 재투영`);
  }
});

test("#93 광각 화면의 좌우 경계에서 달 중심과 원반 전체 포함을 구분한다", () => {
  const deg = 180 / Math.PI;
  const base = { ...plan, latitude: 1000 * deg / 6371000, longitude: 0, elevationM: 1.68,
    cameraM: 1.6, focalLengthMm: 18, toleranceDeg: 0.01 };
  const site = { ...viewpoint(base, 0, 0, () => 0), alt: 0 };
  for (let seed = 93; seed < 109; seed++) {
    const km = 360000 + 3000 * (seed % 16);
    const y = 0.4 + (seed % 10) / 50;
    for (const sign of [-1, 1]) {
      for (const delta of [-0.001, 0.001]) {
        // 경계면 위 단위벡터를 안쪽 법선 방향으로 각반지름 ±0.001°만큼 회전한다.
        const angle = Math.asin(1737.4 / km) + delta / deg;
        const along = Math.cos(angle) / Math.hypot(1, y, 1);
        const inward = Math.sin(angle) / Math.SQRT2;
        const right = sign * (along - inward), up = y * along, forward = along + inward;
        const offsetXDeg = Math.atan2(right, forward) * deg;
        const offsetYDeg = Math.atan2(up, forward) * deg;
        const position = { azimuth: offsetXDeg, altitude: Math.atan2(up, Math.hypot(forward, right)) * deg,
          dist: km / Astronomy.KM_PER_AU };
        const input = { ...base, offsetXDeg, offsetYDeg };
        assert.equal(alignment(input, site, time(72), position).state, "일치");
        const result = alignment({ ...input, mode: "outline" }, site, time(72), position);
        assert.equal(result.state, delta > 0 ? "일치" : "불일치", `seed=${seed} ${sign} ${delta}°`);
      }
    }
  }
});
