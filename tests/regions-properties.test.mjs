import test from "node:test";
import assert from "node:assert/strict";
import Astronomy from "../vendor/astronomy-engine/astronomy.browser.min.js";
import { contourContact } from "../alignment.js";
import { profile, segmentPoint } from "../foreground.js";
import { interiorFractions } from "../ridge.js";

globalThis.Astronomy = Astronomy;
const m = 1 / 111195;
const camera = { lat: 0, lon: 0, eye: 1.6 };
const plan = { latitude: 1000 * m, longitude: 0, radiusKm: 30, target: "moon" };

function draw(seed) {
  let state = seed;
  return limit => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return Math.floor(state / 2 ** 32 * limit);
  };
}

for (const rule of ["fixed", "segment"]) {
  test(`분리 능선의 ${rule === "fixed" ? "자유점" : "고정 선분"}은 순서를 바꿔도 달과 닿지 않는다`, () => {
    const seed = 7802;
    const pick = draw(seed);
    for (let i = 0; i < 6; i++) {
      const depth = 800 + pick(500), peak = 60 + pick(70);
      const ratio = (2 + pick(7)) / 10;
      const near = depth - 200 * ratio;
      const west = [[depth, -0.319 * depth], [depth, -0.011 * depth]];
      const east = [[near, 0], [near + 200, 0], [near + 200, 0.321 * (near + 200)]];
      const height = lat => Math.abs(lat / m - depth) < 0.001 ? peak : 0;
      const context = `seed=${seed} i=${i} depth=${depth} peak=${peak} ratio=${ratio}`;
      function gap(first, second, start) {
        const shape = { type: "line", source: "dem", rule, percent: 50,
          vertices: [...first, ...second].map(([y, x]) => [y * m, x * m, height(y * m)]),
          paths: [{ start: 0, role: "outer" }, { start: first.length, role: "part" }] };
        const segment = segmentPoint(shape, start, start + 1, ratio, height);
        const selection = rule === "segment" ? { segment } : { index: -1, pin: segment.point };
        const { columns, anchors } = profile({ ...plan, shape: { ...shape, ...selection } }, camera, height);
        const pin = anchors[0];
        assert.equal(pin.point.z, peak, context);
        // 두 끝점은 약 0.63° 떨어져 있다. 반지름 0.25°인 달을 그 사이에 둔다.
        const moon = { azimuth: pin.az + 360 - 0.31, altitude: pin.alt, radiusDeg: 0.25 };
        return contourContact(moon, columns).gap;
      }
      const reference = gap(east, west, 0);
      assert.ok(reference > 0.04 && reference < 0.08, `${context} gap=${reference}`);
      assert.equal(gap(west, east, west.length), reference, context);
    }
  });
}

for (const zoom of [11, 15]) for (const rule of ["highest", "any"]) {
  test(`제외 변의 DEM 봉우리는 가림 표본에만 남는다 (Z${zoom}, ${rule})`, () => {
    const seed = 7801;
    const pick = draw(seed);
    for (let i = 0; i < 4; i++) {
      const near = 600 + pick(500), width = 50 + pick(100);
      const peak = 150 + pick(250);
      const vertices = [[near, 0], [near, width], [near + 120, width], [near + 120, 0]]
        .map(([y, x]) => [y * m, x * m, 10]);
      const shape = { type: "area", source: "dem", percent: 50, rule, vertices };
      const fractions = zoom === 15 ? interiorFractions([near * m, 0], [(near + 120) * m, 0], zoom)
        : [0.25, 0.5, 0.75];
      const summit = near + 120 * fractions[pick(fractions.length)];
      const height = (lat, lon) => lon === 0 && Math.abs(lat / m - summit) < 0.001 ? peak : 10;
      height.zoom = zoom;
      const context = `seed=${seed} i=${i} near=${near} summit=${summit} peak=${peak}`;
      const allowed = profile({ ...plan, shape }, camera, height);
      assert.ok(allowed.anchors.some(a => a.point.z === peak), context);
      const { columns, anchors } = profile({ ...plan, shape: { ...shape, excludedEdges: [3] } }, camera, height);
      assert.equal(Math.max(...anchors.map(a => a.point.z)), 10, context);
      const peaks = columns.flatMap(c => c.sites).filter(s => s.point.z === peak);
      assert.ok(peaks.length && peaks.every(s => s.eligible === false && s.physicalOnly), context);
    }
  });
}
