import test from "node:test";
import assert from "node:assert/strict";
import { terrain, pixel } from "../alignment.js";

function source(zoom, value = 12) {
  const cells = new Float32Array(65536).fill(value);
  return {
    id: `dem${zoom}`, name: `Z${zoom}`, zoom, spacingM: 2 ** (20 - zoom),
    kind: "ground", datum: "test", updated: "2026", terms: "fixture",
    coverage: [130, 30, 145, 40],
    async readTile() { return { status: "ok", cells }; },
  };
}

const at = (lat, lon, ...sources) => terrain(lat, lon, { providers: [{ id: "test", sources }] });

function* sites(seed) {
  let state = seed;
  for (let i = 0; i < 6; i++) {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    yield [34 + (state & 255) / 256, 138 + (state >>> 8) / 2 ** 24];
  }
}

test("#231 표본이 지원 경계를 벗어나면 같은 타일 안에서도 높이를 쓰지 않는다", async () => {
  for (const [lat, lon] of sites(231)) {
    const fine = source(11);
    fine.coverage[2] = lon;
    const height = await at(lat, lon, fine);
    assert.equal(height(lat, lon), 12);
    assert.equal(height(lat, lon + 0.00001), undefined);
  }
});

test("#231 중앙 타일 누락 뒤 이웃의 촘촘한 격자가 시선 간격을 결정한다", async () => {
  for (const [lat, lon] of sites(232)) {
    const fine = source(15), coarse = source(11, 60);
    const tx = Math.floor(pixel(lat, lon, 15)[0] / 256);
    const read = fine.readTile;
    fine.readTile = async x => x === tx ? { status: "missing" } : read();
    const height = await at(lat, lon, fine, coarse);
    const east = lon + 360 / 2 ** 15;
    assert.equal(height(lat, lon), 60);
    height(lat, east, true);
    await height.load();
    assert.equal(height(lat, east), 12);
    assert.equal(height.zoom, 15);
  }
});

test("#231 높은 줌에서도 주변 아홉 타일의 행과 열이 복원된다", async () => {
  for (const [lat, lon] of sites(233)) {
    const fine = source(21);
    const seen = new Set();
    const read = fine.readTile;
    fine.readTile = async (x, y) => {
      seen.add(`${x}/${y}`);
      return read();
    };
    await at(lat, lon, fine);
    const [x, y] = pixel(lat, lon, fine.zoom).map(p => Math.floor(p / 256));
    const expected = Array.from({ length: 9 }, (_, i) => `${x + i % 3 - 1}/${y + Math.floor(i / 3) - 1}`);
    assert.deepEqual(seen, new Set(expected));
  }
});

for (const far of [false, true]) {
  test(`#231 ${far ? "원거리" : "기본"} 셀 ID는 높은 줌에서 이웃 화소를 구분한다`, async () => {
    for (const [lat, lon] of sites(234)) {
      const height = await at(lat, lon, source(22));
      const grid = far ? height.far : height;
      const step = 360 / 2 ** 30;
      const ids = Array.from({ length: 16 }, (_, i) => grid.cellAt(lat, lon + i * step));
      assert.equal(new Set(ids).size, ids.length);
    }
  });
}

test("#231 거부된 원거리 요청은 다른 타일을 본 뒤에도 다시 시도한다", async () => {
  for (const [lat, lon] of sites(235)) {
    const dem = source(11);
    const read = dem.readTile;
    let fail = false;
    dem.readTile = async () => {
      if (fail) throw new Error("offline");
      return read();
    };
    const height = await at(lat, lon, dem);
    fail = true;
    height.far(lat, lon + 1);
    await assert.rejects(height.load(), /offline/);
    fail = false;
    assert.equal(height.far(lat, lon), 12);
    height.far(lat, lon + 1);
    await height.load();
    assert.equal(height.far(lat, lon + 1), 12);
  }
});

test("#231 거부 이유가 비어도 표고 요청 실패는 성공이 아니다", async () => {
  for (const [lat, lon] of sites(236)) {
    const dem = source(11);
    const read = dem.readTile;
    let fail = false;
    dem.readTile = async () => fail ? Promise.reject(undefined) : read();
    const height = await at(lat, lon, dem);
    fail = true;
    height(lat, lon + 1, true);
    const [result] = await Promise.allSettled([height.load()]);
    assert.equal(result.status, "rejected");
  }
});

test("#231 완료 알림에서 방금 요청한 원거리 셀을 바로 읽을 수 있다", async () => {
  for (const [lat, lon] of sites(237)) {
    const height = await at(lat, lon, source(11));
    const observed = [];
    height.onLoad = () => observed.push(height.far(lat, lon + 1));
    assert.equal(height.far(lat, lon + 1), undefined);
    await height.load();
    assert.deepEqual(observed, [12]);
  }
});
