import type { Mapping, SpecField, VendorSpec } from "./types.ts";

export type Row = Record<string, string>;
export type CheckId =
  | "required_columns"
  | "required_values"
  | "format"
  | "duplicates"
  | "code_mapping"
  | "reference"
  | "optional_blank";

export interface Example {
  row: number;
  field: string;
  value: string;
}
export interface Exception extends Example {
  check: CheckId;
}
export interface CheckResult {
  id: CheckId;
  label: string;
  severity: "block" | "warn";
  failed: number;
  /** distinct rows with at least one failure of this check */
  rowsAffected: number;
  pctRows: number;
  byField: Record<string, number>;
  examples: Example[];
}
export interface Report {
  totalRows: number;
  cleanRows: number;
  rowsWithIssues: number;
  blockingIssues: number;
  blocked: boolean;
  missingRequiredColumns: string[];
  checks: CheckResult[];
  exceptions: Exception[];
  /** true when more than MAX_EXCEPTIONS were found; counts stay exact, the list is cut */
  exceptionsTruncated: boolean;
  vendorColumns: string[];
  vendorRows: string[][];
}

const LABELS: Record<CheckId, [string, "block" | "warn"]> = {
  required_columns: ["Required columns are mapped", "block"],
  required_values: ["Required values are present", "block"],
  format: ["Values match the vendor format", "block"],
  duplicates: ["No duplicate key values", "block"],
  code_mapping: ["Every product code has a vendor mapping", "block"],
  reference: ["Reference values exist in the reference list", "block"],
  optional_blank: ["Optional fields filled in", "warn"],
};

export const US_STATES = new Set(
  (
    "AL AK AZ AR CA CO CT DE FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY DC PR GU VI AS MP AA AE AP"
  ).split(" ")
);

export function isRealDate(v: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  if (!m) return false;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const dt = new Date(Date.UTC(y, mo - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d;
}

/** true when the (non-blank) value is valid for the field */
export function matchesFormat(f: SpecField, v: string): boolean {
  switch (f.type) {
    case "integer":
      return /^-?\d+$/.test(v);
    case "decimal":
      return /^-?\d+(\.\d+)?$/.test(v);
    case "date":
      return isRealDate(v);
    case "zip5":
      return /^\d{5}$/.test(v);
    case "state":
      return US_STATES.has(v);
    case "enum":
      return (f.values ?? []).includes(v);
    case "string":
      return f.maxLength == null || v.length <= f.maxLength;
  }
}

export interface ValidateInput {
  rows: Row[];
  spec: VendorSpec;
  mapping: Mapping;
  /** source_code -> vendor_value (empty vendor values must be left out: they count as unmapped) */
  codeMap: ReadonlyMap<string, string>;
  branches: Iterable<string>;
}

export const MAX_EXCEPTIONS = 50_000;
const EXAMPLES = 5;
const isBlankRow = (r: Row) => Object.values(r).every((v) => (v ?? "").trim() === "");

export function validate({ rows, spec, mapping, codeMap, branches }: ValidateInput): Report {
  const branchSet = new Set(Array.from(branches, (b) => b.trim()));
  // Fully blank lines are skipped but still occupy a row number, so numbers match a spreadsheet.
  const total = rows.reduce((n, r) => n + (isBlankRow(r) ? 0 : 1), 0);
  const affected = {} as Record<CheckId, Set<number>>;
  let truncated = false;
  const results = {} as Record<CheckId, CheckResult>;
  (Object.keys(LABELS) as CheckId[]).forEach((id) => {
    affected[id] = new Set();
    results[id] = {
      id,
      label: LABELS[id][0],
      severity: LABELS[id][1],
      failed: 0,
      rowsAffected: 0,
      pctRows: 0,
      byField: {},
      examples: [],
    };
  });
  const exceptions: Exception[] = [];
  const badRows = new Set<number>();
  const cm = spec.codeMapping;

  const add = (check: CheckId, row: number, field: string, value: string) => {
    const r = results[check];
    r.failed++;
    r.byField[field] = (r.byField[field] ?? 0) + 1;
    if (r.examples.length < EXAMPLES) r.examples.push({ row, field, value });
    if (exceptions.length < MAX_EXCEPTIONS) exceptions.push({ row, field, check, value });
    else truncated = true;
    if (row > 0) affected[check].add(row);
    if (r.severity === "block" && row > 0) badRows.add(row);
  };

  const col = (f: string) => mapping[f] ?? null;
  const missing = spec.fields.filter((f) => f.required && !col(f.name)).map((f) => f.name);
  for (const f of missing) add("required_columns", 0, f, "(not mapped)");
  const reqColsMissing = missing.length > 0;

  // Translated vendor value for a field in a row (code mapping applies to its target field).
  const valueOf = (row: Row, f: SpecField): { raw: string; value: string; unmapped: boolean } => {
    const c = col(f.name);
    const raw = c ? (row[c] ?? "").trim() : "";
    if (cm && cm.targetField === f.name && raw !== "") {
      const t = codeMap.get(raw);
      return t == null || t === "" ? { raw, value: "", unmapped: true } : { raw, value: t, unmapped: false };
    }
    return { raw, value: raw, unmapped: false };
  };

  const seenKeys = new Map<string, number>();
  const keyCol = col(spec.keyField);

  rows.forEach((row, i) => {
    if (isBlankRow(row)) return;
    const n = i + 2; // row number as seen in a spreadsheet (header = row 1)
    for (const f of spec.fields) {
      if (!col(f.name)) continue;
      const { raw, value, unmapped } = valueOf(row, f);
      if (raw === "") {
        if (f.required) add("required_values", n, f.name, "");
        else add("optional_blank", n, f.name, "");
        continue;
      }
      if (unmapped) {
        add("code_mapping", n, f.name, raw);
        continue;
      }
      if (!matchesFormat(f, value)) add("format", n, f.name, value);
    }
    if (keyCol) {
      const k = (row[keyCol] ?? "").trim();
      if (k !== "") {
        if (seenKeys.has(k)) add("duplicates", n, spec.keyField, k);
        else seenKeys.set(k, n);
      }
    }
    const rc = spec.referenceCheck;
    if (rc && col(rc.field)) {
      const rf = spec.fields.find((f) => f.name === rc.field);
      // check the value as it will be sent (translated when that field is code-mapped)
      const v = rf ? valueOf(row, rf).value : (row[col(rc.field)!] ?? "").trim();
      if (v !== "" && !branchSet.has(v)) add("reference", n, rc.field, v);
    }
  });

  const checks = (Object.keys(LABELS) as CheckId[]).map((id) => {
    const r = results[id];
    r.rowsAffected = affected[id].size;
    r.pctRows = total ? (r.rowsAffected / total) * 100 : 0;
    return r;
  });

  const vendorColumns = spec.fields.map((f) => f.name);
  const vendorRows: string[][] = [];
  rows.forEach((row, i) => {
    if (isBlankRow(row) || badRows.has(i + 2)) return;
    vendorRows.push(spec.fields.map((f) => valueOf(row, f).value));
  });

  const blockingIssues = checks.filter((c) => c.severity === "block").reduce((s, c) => s + c.failed, 0);
  return {
    totalRows: total,
    cleanRows: total - badRows.size,
    rowsWithIssues: badRows.size,
    blockingIssues,
    blocked: blockingIssues > 0,
    missingRequiredColumns: reqColsMissing ? missing : [],
    checks,
    exceptions,
    exceptionsTruncated: truncated,
    vendorColumns,
    vendorRows,
  };
}
