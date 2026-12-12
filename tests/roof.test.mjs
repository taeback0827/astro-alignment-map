import test from "node:test";
import assert from "node:assert/strict";
import { obstruction } from "../roof.js";

const wall = { id: "경사", ring: [[4, -1, 3], [5, -1, 3], [5, 1, 7], [4, 1, 7]] };
const outline = { id: "외곽", ring: [[1, -1], [2, -1], [2, 1], [1, 1]] };

test("4 m 앞 벽 중앙의 보간 높이 5 m에 닿거나 그 위로 지나는 시선", () => {
  assert.equal(obstruction([0, 0], 1, [10, 0, 11], [wall]), "건물 가림 · 경사");
  assert.equal(obstruction([0, 0], 1, [10, 0, 11.1], [wall]), "표본 건물 통과");
});

test("외곽의 높이 누락은 통과가 아니며 뒤의 확실한 가림이 우선한다", () => {
  assert.equal(obstruction([0, 0], 1, [10, 0, 11], [outline]), "자료 부족 · 외곽 높이 없음");
  assert.equal(obstruction([0, 0], 1, [10, 0, 11], [outline, wall]), "건물 가림 · 경사");
});

test("목표점 자체와 그 뒤는 제외하고 같은 지붕의 앞쪽 벽은 검사한다", () => {
  assert.equal(obstruction([0, 0], 1, [4, 0, 5], [wall]), "표본 건물 통과");
  assert.equal(obstruction([0, 0], 1, [5, 0, 5], [wall]), "건물 가림 · 경사");
  assert.equal(obstruction([0, 2], 1, [10, 2, 2], [wall]), "표본 건물 통과");
});
