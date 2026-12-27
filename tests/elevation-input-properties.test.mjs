import test from "node:test";
import assert from "node:assert/strict";
import { sight, terrain } from "../alignment.js";
import { loadDelftGrid } from "../roof.js";

const lat = 35.360738, lon = 138.727373;
const z11 = { sourceId: "gsi-dem-z11" };
const row = Array(256).fill("0").join(",");
const flat = Array(256).fill(row).join("\n");

for (const damage of ["행 경계", "숫자 형식"]) {
  test(`#79 셀 개수가 같아도 타일 전체를 보류한다: ${damage} 오류`, async t => {
    let body;
    t.mock.method(globalThis, "fetch", async url => url.endsWith("/1813/808.txt")
      ? new Response(body) : new Response(null, { status: 404 }));
    const tokens = ["", " ", "1e2", "0x10", "Infinity", "1m"];
    for (const [i, token] of tokens.entries()) {
      const seed = 79 + i;
      const rows = flat.split("\n");
      const y = seed * 37 % 255;
      if (damage === "행 경계") {
        rows[y] = rows[y].slice(2);
        rows[y + 1] += ",0";
      } else {
        rows[y] = rows[y].split(",").with(seed * 53 % 256, token).join(",");
      }
      body = rows.join(i % 2 ? "\r\n" : "\n");
      const height = await terrain(lat, lon, { ...z11, edition: `${damage}-${seed}` });
      assert.equal(height(lat, lon), undefined, `seed=${seed} 행 ${y}`);
    }
  });
}

test("#77 초기 아홉 타일 밖에서도 표고를 제공하면 평지 시선을 끝까지 확인한다", async t => {
  t.mock.method(globalThis, "fetch", async () => new Response(flat));
  const height = await terrain(lat, lon, z11);
  const site = { lat, lon, height, eye: 1.6 };
  for (let seed = 77; seed < 85; seed++) {
    const az = seed * 45 % 360;
    const limit = 41000 + seed * 10;
    const inspect = () => sight(site, az, 1, limit, false);
    inspect();
    await height.load?.();
    const trace = inspect();
    assert.equal(trace.state, "통과", `seed=${seed} 방위 ${az}°`);
    assert.ok(Math.abs(trace.lastM - limit) < 0.02);
  }
});

test("#43 같은 NAP1 지면도 오래된 응답이라는 경고가 있으면 사용하지 않는다", async t => {
  const tile = new Uint8Array(4 + 460 * 420 * 2);
  tile.set(new TextEncoder().encode("NAP1"));
  const cells = new DataView(tile.buffer, 4);
  const headers = new Headers();
  t.mock.method(globalThis, "fetch", async () => new Response(tile, { headers }));
  for (let seed = 43; seed < 51; seed++) {
    const col = seed * 19 % 460, row = seed * 31 % 420;
    cells.setInt16(2 * (row * 460 + col), seed, true);
    headers.delete("Warning");
    const valid = await loadDelftGrid();
    assert.equal(valid.at(col / 2 - 129.75, 109.75 - row / 2), seed / 10000);
    headers.set("Warning", `${110 + seed % 2} cache "stale"`);
    assert.equal(await loadDelftGrid(), null, `seed=${seed}`);
  }
});
