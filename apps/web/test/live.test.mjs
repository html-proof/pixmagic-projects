import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import ts from "typescript";

/** Live updates in the browser (lib/live.ts): which answers a change concerns. */
const source = await readFile(new URL("../src/lib/live.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } });
const exports = {};
new Function("require", "exports", outputText)((id) => {
  if (id === "./apiClient") return { apiHref: (p) => `/api${p}`, writesInFlight: () => 0 };
  assert.fail(`unexpected import ${id}`);
}, exports);
const { pathScope, concerns } = exports;

test("an API path's workspace and store", () => {
  assert.deepEqual(pathScope("/workspaces/w1/stores/s1/overview?preset=7d"), { workspaceId: "w1", storeId: "s1" });
  assert.deepEqual(pathScope("/workspaces/w1/alerts"), { workspaceId: "w1", storeId: null });
  assert.deepEqual(pathScope("/workspaces/w1?x=1"), { workspaceId: "w1", storeId: null });
  assert.equal(pathScope("/me"), null);
  assert.equal(pathScope("/auth/whoami"), null);
});

test("a change concerns its store's answers and the workspace's own; a full re-check concerns all", () => {
  const batch = { stores: ["s1"], workspace: false, topics: ["orders"] };
  assert.equal(concerns(batch, "s1"), true);
  assert.equal(concerns(batch, "s2"), false);
  assert.equal(concerns(batch, null), true);
  assert.equal(concerns({ stores: [], workspace: true, topics: ["team"] }, "s2"), true);
  assert.equal(concerns(null, "s2"), true);
});
