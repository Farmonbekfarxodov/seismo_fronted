import assert from "node:assert/strict";
import { test } from "node:test";
import { runParts, splitDates } from "../src/utils/uploadParts.js";

test("splitDates har kunni bir marta qamraydi", () => {
  assert.deepEqual(splitDates("2026-01-30", "2026-03-02", 28), [
    { start: "2026-01-30", end: "2026-02-26" },
    { start: "2026-02-27", end: "2026-03-02" },
  ]);
  assert.deepEqual(splitDates("2026-01-01", "2026-01-01", 28), [
    { start: "2026-01-01", end: "2026-01-01" },
  ]);
});

test("bitta xato qolgan bo'laklarni to'xtatmaydi", async () => {
  const progress = [];
  const { done, failed } = await runParts(
    [1, 2, 3],
    async (p) => { if (p === 2) throw new Error("x"); return p * 10; },
    (i, total) => progress.push(`${i}/${total}`),
  );
  assert.deepEqual(done.map((d) => d.data), [10, 30]);
  assert.deepEqual(failed.map((f) => f.part), [2]);
  assert.deepEqual(progress, ["1/3", "2/3", "3/3"]);
});

test("ketma-ket 2 ta xatodan keyin to'xtaydi", async () => {
  let calls = 0;
  const { failed } = await runParts([1, 2, 3, 4], async () => { calls++; throw new Error("x"); });
  assert.equal(calls, 2);
  assert.deepEqual(failed.map((f) => f.part), [1, 2, 3, 4]);
});
