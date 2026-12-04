import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import ts from "typescript";

/**
 * The cost groups behind the Profit & Loss Overview (components/profit/profitUi.ts): the product
 * costs a store has recorded are shown "so far" while some products sold have no cost per item,
 * so the ring, the calculation and the insights count the same known costs as the Expenses card.
 */
const load = async (path, deps = {}) => {
  const source = await readFile(new URL(path, import.meta.url), "utf8");
  const { outputText } = ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } });
  const exports = {};
  new Function("require", "exports", outputText)((id) => {
    assert.ok(id in deps, `unexpected import ${id}`);
    return deps[id];
  }, exports);
  return exports;
};

const ui = await load("../src/components/profit/profitUi.ts", { "@app/shared/profit": { outcomeOf: () => null } });
const totals = (over) => ({ productCosts: 120, grossGaps: [], yours: { bySection: { variable: 0 } }, fixedCosts: 0, advertising: 0, belowOperating: 0, ...over });
const products = (t) => ui.costGroups(t).find((g) => g.key === "products");

test("every product sold has its cost: the whole product costs", () => {
  assert.deepEqual(ui.productCostsKnown(totals()), { amount: 120, partial: false });
  assert.equal(products(totals()).partial, false);
});

test("some products sold have no cost: the recorded part, marked partial", () => {
  const t = totals({ grossGaps: ["uncosted_sales"] });
  assert.deepEqual(ui.productCostsKnown(t), { amount: 120, partial: true });
  assert.equal(products(t).amount, 120);
  assert.equal(products(t).partial, true);
});

test("no product cost can be given: not known, never 0", () => {
  for (const grossGaps of [["no_cost_recorded"], ["product_costs"], ["product_costs_hidden"], ["sales_not_imported", "uncosted_sales"]]) {
    assert.deepEqual(ui.productCostsKnown(totals({ grossGaps, productCosts: grossGaps[0] === "no_cost_recorded" ? 0 : null })), { amount: null, partial: false }, grossGaps.join());
  }
  // Recorded costs of 0 with products missing theirs are nothing known.
  assert.deepEqual(ui.productCostsKnown(totals({ grossGaps: ["uncosted_sales"], productCosts: 0 })), { amount: null, partial: false });
});

test("revenue periods: best of all, quietest and average of the finished ones only", () => {
  const cols = [
    { from: "2026-12-01", to: "2026-12-01", revenue: 100 },
    { from: "2026-12-02", to: "2026-12-02", revenue: 40 },
    { from: "2026-12-03", to: "2026-12-03", revenue: null },
    { from: "2026-12-04", to: "2026-12-04", revenue: 10 },
  ];
  const p = ui.revenuePeriods(cols, "2026-12-04");
  assert.equal(p.best.from, "2026-12-01");
  // Today's 10 isn't over, so it is never the quietest; the day not known is left out.
  assert.equal(p.quietest.from, "2026-12-02");
  assert.equal(p.average, 70);
});

test("revenue periods: one finished period has no quietest; none known gives nothing", () => {
  assert.equal(ui.revenuePeriods([{ to: "2026-12-01", revenue: 5 }, { to: "2026-12-04", revenue: 9 }], "2026-12-04").quietest, null);
  assert.deepEqual(ui.revenuePeriods([{ to: "2026-12-01", revenue: null }], "2026-12-04"), { best: null, quietest: null, average: null });
});
