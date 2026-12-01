import Papa from "papaparse";

export const MAX_BYTES = 20 * 1024 * 1024;
export const MAX_ROWS = 200_000;

export interface Parsed {
  headers: string[];
  rows: Record<string, string>[];
  /** problems the user must fix (unclosed quote, ragged rows, too many rows) */
  errors: string[];
}

const blank = (r: Record<string, string>) => Object.values(r).every((v) => (v ?? "").trim() === "");

/** Parses CSV keeping interior blank lines (so row numbers match a spreadsheet); trailing blank lines are dropped. */
export function parseCsv(text: string): Parsed {
  const r = Papa.parse<Record<string, string>>(text.replace(/^\uFEFF/, ""), {
    header: true,
    skipEmptyLines: false,
    dynamicTyping: false,
    transformHeader: (h) => h.trim(),
  });
  const rows = r.data;
  while (rows.length && blank(rows[rows.length - 1])) rows.pop();
  const errors: string[] = [];
  const quote = r.errors.find((e) => e.type === "Quotes");
  if (quote) errors.push(`The file has a quoting problem near row ${(quote.row ?? 0) + 2}: ${quote.message}.`);
  const ragged = r.errors.filter((e) => e.type === "FieldMismatch" && e.row != null && e.row < rows.length && !blank(rows[e.row]));
  if (ragged.length) errors.push(`${ragged.length} row(s) have a different number of columns than the header (first: row ${ragged[0].row! + 2}).`);
  if (rows.length > MAX_ROWS) errors.push(`That file has ${rows.length.toLocaleString()} rows; the demo handles up to ${MAX_ROWS.toLocaleString()}.`);
  return { headers: (r.meta.fields ?? []).filter((h) => h !== ""), rows, errors };
}
