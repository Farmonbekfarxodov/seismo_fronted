import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { en, ru } from "../src/i18n/translations.js";

// t("...") ichidagi har bir matn ikkala lug'atda ham bo'lishi kerak
const files = readdirSync("src", { recursive: true }).filter((f) => f.endsWith(".jsx"));
const used = new Set();
for (const file of files) {
  const code = readFileSync(`src/${file}`, "utf8");
  for (const m of code.matchAll(/\btt?\(\s*("(?:[^"\\]|\\.)*")/g)) used.add(JSON.parse(m[1]));
}

test("barcha matnlar ruscha va inglizchaga tarjima qilingan", () => {
  assert.ok(used.size > 100);
  for (const [name, dict] of Object.entries({ ru, en })) {
    assert.deepEqual([...used].filter((text) => !(text in dict)), [], name);
  }
});
