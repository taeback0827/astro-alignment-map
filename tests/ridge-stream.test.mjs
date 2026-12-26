import test from "node:test";
import assert from "node:assert/strict";
import { ridge } from "../alignment.js";

test("온라인 능선은 단면과 같은 순서로 셀을 읽고 최고점·결측을 그대로 보존한다", () => {
  for (const zoom of [11, 15]) {
    for (const az of [0, 0.001, 45, 89.99, 90, 180, 270, 281.37, 359.99]) {
      for (const mode of ["flat", "ridge", "gap", "missing"]) {
        function inspect(online) {
          const calls = [];
          const height = (lat, lon, alongRay) => {
            calls.push([lat, lon, alongRay]);
            if (mode === "missing" || (mode === "gap" && calls.length % 23 === 0)) return NaN;
            return mode === "ridge" && calls.length % 79 === 0 ? 1100 : 900;
          };
          height.zoom = zoom;
          height.cellAt = () => 1;
          if (online) height.selection = {};
          const result = ridge({ height, lat: 35.345, lon: 138.85, eye: 901.6, distance: 15500 }, az);
          return { result, calls };
        }
        assert.deepEqual(inspect(true), inspect(false), `${zoom} ${az} ${mode}`);
      }
    }
  }
});
