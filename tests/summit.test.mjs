import test from "node:test";
import assert from "node:assert/strict";
import { openAsBlob } from "node:fs";
import { pixel } from "../alignment.js";
import { importFujiPack } from "../fuji-pack.js";
import { summitGrid, summitPoint } from "../summit.js";

test("정상부 지도는 Z15 셀 중앙을 고르고 범위를 벗어난 입력을 거부한다", () => {
  for (const pair of [[-1, 0], [320, 0], [0, 320], [1.5, 2], [NaN, 0]]) {
    assert.equal(summitPoint(...pair), null);
  }
  const peak = [35.360738, 138.727373];
  const [x, y] = pixel(...peak, 15);
  for (const [i, j] of [[0, 0], [78, 219], [79, 219], [78, 218], [319, 319]]) {
    const { latitude, longitude } = summitPoint(i, j);
    assert.deepEqual(pixel(latitude, longitude, 15), [x + i - 78, y + j - 219]);
    assert.notDeepEqual([latitude, longitude], peak);
  }
});

test("ZIP 또는 정상부 표고가 없으면 대체 좌표나 온라인 지형을 쓰지 않는다", async () => {
  await assert.rejects(summitGrid(null), /ZIP/);
  const pack = {
    manifest: { terrain: { zoom: 15, tile_size: 256 } },
    readTerrain: async () => null,
  };
  await assert.rejects(summitGrid(pack), /정상부 표고/);
  await assert.rejects(summitGrid(pack, AbortSignal.abort()), { name: "AbortError" });
});

const zip = process.env.FUJI_PACK_ZIP;
test("배포본 정상부의 검봉·분화구 표고는 관측 지점이나 기준 해발로 보정하지 않는다", { skip: !zip }, async () => {
  const pack = await importFujiPack(await openAsBlob(zip));
  const { cells, height } = await summitGrid(pack);
  assert.equal(height(35.360738, 138.727373), 3767.8);
  assert.equal(height.sourceAt(35.360738, 138.727373), "DEM5A");
  assert.equal(cells[219][78], 3767.8);
  assert.equal(cells[160][160], 3537.8);
  assert.equal(cells[160][161], 3539.4);
  assert.equal(cells[70][87], 3716.6);
  assert.equal(cells.flat().filter(Number.isFinite).length, 320 * 320);
});
