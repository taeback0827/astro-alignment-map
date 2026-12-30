import test from "node:test";
import assert from "node:assert/strict";
import { openAsBlob } from "node:fs";
import { createHash } from "node:crypto";
import { fujiRelease, importFujiPack, restoreFujiPack, deleteFujiPack } from "../fuji-pack.js";

// 브라우저 없이 저장소 경계와 커밋 실패 재현
function storage(t, initial, failCommit = false, onPut) {
  const original = globalThis.indexedDB;
  t.after(() => {
    if (original === undefined) delete globalThis.indexedDB;
    else globalThis.indexedDB = original;
  });
  const records = new Map();
  if (initial) records.set(fujiRelease.name, initial);
  const store = {
    get: key => ({ result: records.get(key) }),
    put(value, key) {
      if (onPut) value = onPut(value, key);
      if (!failCommit) records.set(key, value);
      return { result: key };
    },
    delete: key => ({ result: records.delete(key) }),
  };
  globalThis.indexedDB = {
    open() {
      const request = { result: {
        close() {},
        transaction() {
          const tx = { objectStore: () => store };
          queueMicrotask(() => {
            if (!failCommit) return tx.oncomplete?.();
            tx.error = new DOMException("quota", "QuotaExceededError");
            tx.onabort?.();
          });
          return tx;
        },
      } };
      queueMicrotask(() => request.onsuccess());
      return request;
    },
  };
  return records;
}

test("잘못된 입력과 취소 요청은 기존 자료를 덮어쓰지 않는다", async t => {
  const previous = new Blob(["previous"]);
  const records = storage(t, previous);
  await assert.rejects(importFujiPack(null), /파일 크기/);
  await assert.rejects(importFujiPack(new Blob()), /파일 크기/);
  await assert.rejects(importFujiPack(null, undefined, AbortSignal.abort()), { name: "AbortError" });
  await assert.rejects(restoreFujiPack(), /파일 크기/);
  assert.equal(records.get(fujiRelease.name), previous);
  await deleteFujiPack();
  assert.equal(await restoreFujiPack(), null);
});

test("배포본과 크기가 같은 손상된 ZIP도 색인 해석 전에 거부한다", async t => {
  const records = storage(t);
  const file = new Blob([new Uint8Array(fujiRelease.bytes)]);
  const steps = [];
  await assert.rejects(importFujiPack(file, (text, percent) => steps.push(percent)), /SHA-256이 일치하지/);
  assert.deepEqual(steps, [5, 35]);
  assert.equal(records.size, 0);
});

test("저장소가 차단되면 복원·삭제 성공으로 오인하지 않는다", async t => {
  storage(t);
  globalThis.indexedDB.open = () => { throw new DOMException("denied", "SecurityError"); };
  await assert.rejects(restoreFujiPack(), /확인할 수 없습니다/);
  await assert.rejects(deleteFujiPack(), /삭제하지 못했습니다/);
});

const zip = process.env.FUJI_PACK_ZIP;
test("공식 ZIP의 구역·정상 타일을 불러오고 복원과 삭제를 검증한다", { skip: !zip }, async t => {
  const records = storage(t);
  const steps = [];
  const pack = await importFujiPack(await openAsBlob(zip), (text, percent) => steps.push(percent));
  assert.equal(pack.saved, true);
  assert.equal(pack.warning, "");
  assert.equal(records.get(fujiRelease.name).size, fujiRelease.bytes);
  assert.deepEqual(steps, [5, 35, 65, 85, 100]);
  assert.equal(createHash("sha256").update(new Uint8Array(await records.get(fujiRelease.name).arrayBuffer())).digest("hex"), fujiRelease.sha256);
  assert.equal(pack.manifest.terrain.tiles, 1094);
  assert.deepEqual(pack.zones.map(z => z.id), ["A", "B", "C", "D"]);
  for (const { bbox: [west, south, east, north], center: { lat, lon } } of pack.zones) {
    assert.ok(west < lon && lon < east && south < lat && lat < north);
  }
  const png = await pack.readTerrain(29011, 12939);
  assert.equal(createHash("sha256").update(png).digest("hex"),
    "2701b0ffac688cadec1095f7808432f79c7ee6c572b401b9a76477b95222fe72");
  png.fill(0);
  assert.equal((await pack.readTerrain(29011, 12939))[0], 137);
  assert.equal(await pack.readTerrain(0, 0), null);
  await assert.rejects(pack.readTerrain(29011, 12939, AbortSignal.abort()), { name: "AbortError" });
  const index = await pack.readBuildingIndex();
  assert.equal(index.tiles.length, 692);
  assert.equal(index.tiles.reduce((sum, row) => sum + row[3], 0), 276732);
  const tile = await pack.readBuildings(29000, 12953);
  assert.equal(tile.features.length, index.tiles.find(([x, y]) => x === 29000 && y === 12953)[3]);
  assert.equal(tile.features.find(f => f.id === 50304).properties.h_m, 4.96);
  assert.equal(tile.features.find(f => f.id === 181499).properties.h_m, null);
  assert.equal(await pack.readBuildings(0, 0), null);
  assert.equal(await pack.readBuildings("29000", 12953), null);
  await assert.rejects(pack.readBuildingIndex(AbortSignal.abort()), { name: "AbortError" });
  const controller = new AbortController();
  const pending = pack.readBuildings(29000, 12953, controller.signal);
  controller.abort();
  await assert.rejects(pending, { name: "AbortError" });
  const restored = await restoreFujiPack();
  assert.deepEqual(await restored.readBuildingIndex(), index);
  assert.equal((await restored.readBuildings(29000, 12953)).features.length, tile.features.length);
  assert.deepEqual(restored.zones, pack.zones);
  assert.deepEqual(await restored.readTerrain(29011, 12939), await pack.readTerrain(29011, 12939));
  await deleteFujiPack();
  assert.equal(await restoreFujiPack(), null);
});

test("Blob 저장을 거부하면 이미 검증한 바이트로 한 번만 저장하고 복원 때도 검사한다", { skip: !zip }, async t => {
  const file = await openAsBlob(zip);
  const writes = [];
  const records = storage(t, undefined, false, value => {
    writes.push(value);
    if (value instanceof Blob) throw new DOMException("blob", "UnknownError");
    return value;
  });
  const pack = await importFujiPack(file);
  assert.equal(pack.saved, true);
  assert.equal(writes.length, 2);
  assert.equal(writes[0], file);
  const buffer = records.get(fujiRelease.name);
  assert.ok(buffer instanceof ArrayBuffer);
  assert.equal(buffer.byteLength, fujiRelease.bytes);
  const restored = await restoreFujiPack();
  assert.deepEqual(await restored.readTerrain(29011, 12939), await pack.readTerrain(29011, 12939));
  assert.equal(writes.length, 2);
  new Uint8Array(buffer)[5000] ^= 1;
  await assert.rejects(restoreFujiPack(), /SHA-256이 일치하지 않습니다/);
  await deleteFujiPack();
  assert.equal(await restoreFujiPack(), null);
});

test("바이트 저장도 실패하면 이전 자료를 남기고 현재 화면에서만 새 자료를 사용한다", { skip: !zip }, async t => {
  const previous = new Blob(["previous"]);
  let attempts = 0;
  const records = storage(t, previous, false, value => {
    attempts++;
    throw new DOMException("denied", value instanceof Blob ? "DataCloneError" : "QuotaExceededError");
  });
  const pack = await importFujiPack(await openAsBlob(zip));
  assert.equal(attempts, 2);
  assert.equal(records.get(fujiRelease.name), previous);
  assert.equal(pack.saved, false);
  assert.match(pack.warning, /현재 화면/);
  assert.ok(await pack.readTerrain(29011, 12939));
});

test("Blob 저장이 중단되면 바이트로 재시도하지 않는다", { skip: !zip }, async t => {
  const controller = new AbortController();
  let attempts = 0;
  const records = storage(t, undefined, false, () => {
    attempts++;
    controller.abort();
    throw new DOMException("blob", "UnknownError");
  });
  await assert.rejects(importFujiPack(await openAsBlob(zip), undefined, controller.signal), { name: "AbortError" });
  assert.equal(attempts, 1);
  assert.equal(records.size, 0);
});

test("저장 용량이 부족해도 검증된 ZIP은 현재 화면에서 유지한다", { skip: !zip }, async t => {
  let attempts = 0;
  const records = storage(t, undefined, true, () => { attempts++; });
  const pack = await importFujiPack(await openAsBlob(zip));
  assert.equal(attempts, 1);
  assert.equal(records.size, 0);
  assert.equal(pack.saved, false);
  assert.match(pack.warning, /현재 화면/);
  assert.ok(await pack.readTerrain(29011, 12939));
});

test("가져오는 동안 원본 파일이 바뀌면 복원 해시가 거부한다", { skip: !zip }, async t => {
  const file = await openAsBlob(zip);
  const changed = new Uint8Array(await file.arrayBuffer());
  changed[5000] ^= 1;
  const records = storage(t, undefined, false, value => value === file ? new Blob([changed]) : value);
  const pack = await importFujiPack(file);
  assert.equal(pack.saved, true);
  await assert.rejects(restoreFujiPack(), /SHA-256이 일치하지 않습니다/);
  assert.equal(records.size, 1);
});

test("가져오는 동안 원본 파일이 사라지면 저장 경고를 보여준다", { skip: !zip }, async t => {
  const file = await openAsBlob(zip);
  const records = storage(t, undefined, false, value => {
    if (value === file) throw new DOMException("not found", "NotFoundError");
    return value;
  });
  const pack = await importFujiPack(file);
  assert.equal(pack.saved, false);
  assert.match(pack.warning, /현재 화면/);
  assert.equal(records.size, 0);
  assert.ok(await pack.readTerrain(29011, 12939));
});
