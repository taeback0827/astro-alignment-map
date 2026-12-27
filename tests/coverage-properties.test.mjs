import test from "node:test";
import assert from "node:assert/strict";
import { terrain } from "../alignment.js";

test("#84 지원 구역 밖에서는 표고를 요청하지 않는다", async t => {
  const fetch = t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 404 }));
  for (let seed = 84; seed < 112; seed++) {
    const lat = seed * 31 % 120 - 60;
    const lon = seed * 19 % 240 - 120;
    const height = await terrain(lat, lon);
    assert.equal(fetch.mock.callCount(), 0, `${lat},${lon}`);
    assert.equal(height(lat, lon), undefined);
  }
});

test("#84 제공하지 않는 표고와 일시적인 서버 오류를 구분한다", async t => {
  let status;
  t.mock.method(globalThis, "fetch", async () => new Response(null, { status }));
  for (let seed = 84; seed < 92; seed++) {
    const lat = 35 + seed % 10 / 10;
    const lon = 137 + seed % 7 / 5;
    for (status of [404, 503]) {
      const height = await terrain(lat, lon, { edition: `${seed}-${status}` });
      assert.equal(Boolean(height.retry), status === 503, `${lat},${lon} HTTP ${status}`);
      assert.equal(height(lat, lon), undefined);
    }
  }
});
