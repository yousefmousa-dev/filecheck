import assert from "node:assert/strict";
import type { Mapping, SpecField, VendorSpec } from "./types.ts";
import { matchesFormat, validate, isRealDate } from "./validate.ts";
import type { Row } from "./validate.ts";
import { INJECTED, SAMPLE_BRANCHES, SAMPLE_CODE_MAP, SAMPLE_HEADERS, SAMPLE_SPEC, generateSampleRows } from "./sample.ts";
import { toCsv } from "./csv.ts";
import { parseCsv } from "./parse.ts";
import { parseSpec } from "./spec.ts";
import { heuristicMap, suggestionsToMapping } from "./heuristic.ts";

let n = 0;
const test = (name: string, fn: () => void) => {
  fn();
  n++;
  console.log(`ok  ${name}`);
};

const spec: VendorSpec = {
  vendor: "T",
  keyField: "id",
  codeMapping: { sourceField: "product code", targetField: "type" },
  referenceCheck: { field: "branch", label: "branches" },
  fields: [
    { name: "id", required: true, type: "string" },
    { name: "zip", required: false, type: "zip5" },
    { name: "type", required: true, type: "enum", values: ["A", "B"] },
    { name: "branch", required: true, type: "string" },
    { name: "note", required: false, type: "string", maxLength: 3 },
  ],
};
const map: Mapping = { id: "ID", zip: "ZIP", type: "T", branch: "BR", note: "NOTE" };
const codeMap = new Map([["x", "A"], ["y", "B"]]);
const run = (rows: Row[], mapping = map) =>
  validate({ rows, spec, mapping, codeMap, branches: ["B1", "B2"] });
const good: Row = { ID: "1", ZIP: "08817", T: "x", BR: "B1", NOTE: "ok" };
const check = (r: ReturnType<typeof run>, id: string) => r.checks.find((c) => c.id === id)!;

test("clean row passes", () => {
  const r = run([good]);
  assert.equal(r.blocked, false);
  assert.equal(r.cleanRows, 1);
  assert.deepEqual(r.vendorRows[0], ["1", "08817", "A", "B1", "ok"]);
});
test("required columns unmapped blocks", () => {
  const r = run([good], { ...map, branch: null });
  assert.equal(check(r, "required_columns").failed, 1);
  assert.deepEqual(r.missingRequiredColumns, ["branch"]);
  assert.equal(r.blocked, true);
});
test("required values blank", () => {
  const r = run([{ ...good, ID: "" }, { ...good, ID: "2", BR: " " }]);
  assert.equal(check(r, "required_values").failed, 2);
  assert.equal(r.rowsWithIssues, 2);
});
test("format: zip5 leading zero loss, state, date, decimal, integer, enum, maxLength", () => {
  const f = (type: SpecField["type"], extra: Partial<SpecField> = {}): SpecField => ({ name: "x", required: false, type, ...extra });
  assert.equal(matchesFormat(f("zip5"), "8817"), false);
  assert.equal(matchesFormat(f("zip5"), "08817"), true);
  assert.equal(matchesFormat(f("state"), "NJ"), true);
  assert.equal(matchesFormat(f("state"), "ZZ"), false);
  assert.equal(matchesFormat(f("date"), "2024-02-29"), true);
  assert.equal(matchesFormat(f("date"), "2023-02-29"), false);
  assert.equal(matchesFormat(f("date"), "01/02/2024"), false);
  assert.equal(isRealDate("2024-13-01"), false);
  assert.equal(matchesFormat(f("decimal"), "12.50"), true);
  assert.equal(matchesFormat(f("decimal"), "12,50"), false);
  assert.equal(matchesFormat(f("integer"), "12"), true);
  assert.equal(matchesFormat(f("integer"), "1.2"), false);
  assert.equal(matchesFormat(f("enum", { values: ["A"] }), "B"), false);
  assert.equal(matchesFormat(f("string", { maxLength: 2 }), "abc"), false);
  const r = run([{ ...good, ZIP: "8817" }, { ...good, ID: "2", NOTE: "toolong" }]);
  assert.equal(check(r, "format").failed, 2);
  assert.deepEqual(check(r, "format").byField, { zip: 1, note: 1 });
});
test("duplicates report every occurrence after the first", () => {
  const r = run([good, { ...good }, { ...good }, { ...good, ID: "2" }]);
  const d = check(r, "duplicates");
  assert.equal(d.failed, 2);
  assert.deepEqual(d.examples.map((e) => e.row), [3, 4]);
});
test("unmapped product codes", () => {
  const r = run([{ ...good, T: "zzz" }, { ...good, ID: "2", T: "y" }]);
  assert.equal(check(r, "code_mapping").failed, 1);
  assert.equal(check(r, "code_mapping").examples[0].value, "zzz");
  assert.equal(r.vendorRows.length, 1);
  assert.equal(r.vendorRows[0][2], "B");
});
test("reference integrity", () => {
  const r = run([{ ...good, BR: "B9" }]);
  assert.equal(check(r, "reference").failed, 1);
});
test("optional blank warns only", () => {
  const r = run([{ ...good, ZIP: "", NOTE: "" }]);
  assert.equal(check(r, "optional_blank").failed, 2);
  assert.equal(check(r, "optional_blank").severity, "warn");
  assert.equal(r.blocked, false);
  assert.equal(r.cleanRows, 1);
});

test("full sample: injected counts are exact", () => {
  const rows = generateSampleRows();
  assert.equal(rows.length, INJECTED.rows);
  const sugg = heuristicMap(SAMPLE_SPEC, SAMPLE_HEADERS);
  const mapping = suggestionsToMapping(sugg);
  assert.deepEqual(mapping, {
    account_id: "ACCT_NBR", first_name: "CUST_FIRST_NM", last_name: "CUST_LAST_NM", address_1: "ADDR_LINE_1",
    city: "CITY_NM", state: "ST_CD", zip: "ZIP_CD", open_date: "OPEN_DT", account_type: "PROD_CD",
    branch_code: "BRANCH_ID", current_balance: "BAL_AMT",
  });
  const r = validate({ rows, spec: SAMPLE_SPEC, mapping, codeMap: new Map(SAMPLE_CODE_MAP), branches: SAMPLE_BRANCHES });
  const c = (id: string) => check(r, id);
  assert.equal(c("required_columns").failed, 0);
  assert.equal(c("required_values").failed, INJECTED.blankBranch);
  assert.equal(c("format").failed, INJECTED.shortZip + INJECTED.badDate);
  assert.deepEqual(c("format").byField, { zip: INJECTED.shortZip, open_date: INJECTED.badDate });
  assert.equal(c("duplicates").failed, INJECTED.duplicateIds);
  assert.equal(c("code_mapping").failed, INJECTED.unmappedProduct);
  assert.equal(c("reference").failed, INJECTED.retiredBranch);
  assert.equal(c("optional_blank").failed, INJECTED.blankBalance);
  const bad = INJECTED.blankBranch + INJECTED.retiredBranch + INJECTED.duplicateIds + INJECTED.shortZip + INJECTED.badDate + INJECTED.unmappedProduct;
  assert.equal(r.rowsWithIssues, bad);
  assert.equal(r.cleanRows, INJECTED.rows - bad);
  assert.equal(r.vendorRows.length, r.cleanRows);
  assert.equal(r.blocked, true);
  assert.equal(r.blockingIssues, bad);
  assert.deepEqual(generateSampleRows(), rows, "deterministic");
});

test("toCsv escapes quotes/commas and neutralizes formulas", () => {
  assert.equal(toCsv(["a"], [['x,"y"']]), 'a\r\n"x,""y"""\r\n');
  const out = toCsv(["v"], [["=SUM(A1)"], ["+1+1"], ["@cmd"], ["-5"], ["-12.50"], ["-x"], ["\tTab"], ["safe"]]);
  assert.deepEqual(out.trim().split("\r\n").slice(1), ["'=SUM(A1)", "'+1+1", "'@cmd", "-5", "-12.50", "'-x", "'\tTab", "safe"]);
});
test("parseCsv trims headers, keeps blank-line numbering, reports quote errors", () => {
  const p = parseCsv(" A , B \n1,2\n\n3,4\n\n");
  assert.deepEqual(p.headers, ["A", "B"]);
  assert.equal(p.rows.length, 3); // interior blank kept, trailing dropped
  assert.equal(p.errors.length, 0);
  assert.ok(parseCsv('A,B\n"unclosed,2\n').errors.length > 0);
  const r = validate({ rows: p.rows, spec: { vendor: "v", keyField: "A", fields: [{ name: "A", required: true, type: "integer" }, { name: "B", required: false, type: "integer" }] }, mapping: { A: "A", B: "B" }, codeMap: new Map(), branches: [] });
  assert.equal(r.totalRows, 2);
  const r2 = validate({ rows: [{ A: "1" }, { A: "" }, { A: "x" }], spec: { vendor: "v", keyField: "A", fields: [{ name: "A", required: true, type: "integer" }] }, mapping: { A: "A" }, codeMap: new Map(), branches: [] });
  assert.equal(r2.totalRows, 2);
  assert.equal(r2.exceptions[0].row, 4); // blank line 3 is skipped but counted
});
test("prototype-key codes and empty vendor values are unmapped", () => {
  const r = run([{ ...good, T: "constructor" }, { ...good, ID: "2", T: "toString" }, { ...good, ID: "3", T: "e" }]);
  assert.equal(check(r, "code_mapping").failed, 3);
  const r2 = validate({ rows: [{ ...good, T: "e" }], spec, mapping: map, codeMap: new Map([["e", ""]]), branches: ["B1"] });
  assert.equal(check(r2, "code_mapping").failed, 1);
});
test("percentages count distinct rows (never above 100%)", () => {
  const r = run([{ ID: "", ZIP: "1", T: "x", BR: "", NOTE: "toolong" }]);
  const c = check(r, "required_values");
  assert.equal(c.failed, 2);
  assert.equal(c.rowsAffected, 1);
  assert.equal(c.pctRows, 100);
});
test("reference check uses the value as sent", () => {
  const s2 = { ...spec, referenceCheck: { field: "type", label: "types" } };
  const ok = validate({ rows: [good], spec: s2, mapping: map, codeMap, branches: ["A"] });
  assert.equal(check(ok, "reference").failed, 0); // x -> A is in the list
  const bad = validate({ rows: [good], spec: s2, mapping: map, codeMap, branches: ["x"] });
  assert.equal(check(bad, "reference").failed, 1);
});
test("heuristic mapper: aliases, no column reuse, unknown stays unmapped", () => {
  const s = heuristicMap(SAMPLE_SPEC, ["ZIP_CD", "WEIRD_COL"]);
  assert.equal(s.find((x) => x.target === "zip")!.source, "ZIP_CD");
  assert.equal(s.find((x) => x.target === "zip")!.confidence, "high");
  const used = s.map((x) => x.source).filter(Boolean);
  assert.equal(new Set(used).size, used.length);
  assert.equal(s.find((x) => x.target === "city")!.source, null);
});
test("spec cross-validation", () => {
  const base = JSON.parse(JSON.stringify(SAMPLE_SPEC));
  assert.ok(parseSpec(JSON.stringify(base)).spec);
  for (const [k, patch] of [["keyField", { keyField: "nope" }], ["target", { codeMapping: { sourceField: "p", targetField: "nope" } }], ["ref", { referenceCheck: { field: "nope", label: "l" } }]] as const) {
    const r = parseSpec(JSON.stringify({ ...base, ...patch }));
    assert.ok(r.error?.includes("nope"), k);
  }
  assert.ok(parseSpec("{bad").error);
});

console.log(`\n${n} tests passed`);
