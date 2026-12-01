import type { VendorSpec } from "./types.ts";
import type { Row } from "./validate.ts";
import { toCsv } from "./csv.ts";

export const SAMPLE_HEADERS = [
  "ACCT_NBR", "CUST_FIRST_NM", "CUST_LAST_NM", "ADDR_LINE_1", "CITY_NM", "ST_CD",
  "ZIP_CD", "OPEN_DT", "PROD_CD", "BRANCH_ID", "BAL_AMT",
];

export const SAMPLE_SPEC: VendorSpec = {
  vendor: "Acme Direct Mail — Monthly Account File",
  keyField: "account_id",
  codeMapping: { sourceField: "product code", targetField: "account_type" },
  referenceCheck: { field: "branch_code", label: "branch list" },
  fields: [
    { name: "account_id", label: "Account ID", required: true, type: "string", maxLength: 12, aliases: ["acct_nbr", "account number", "acct no"], description: "Unique account identifier (key)" },
    { name: "first_name", label: "First name", required: false, type: "string", maxLength: 30, aliases: ["cust_first_nm", "given name"] },
    { name: "last_name", label: "Last name", required: false, type: "string", maxLength: 30, aliases: ["cust_last_nm", "surname"] },
    { name: "address_1", label: "Address line 1", required: false, type: "string", maxLength: 40, aliases: ["addr_line_1", "street"] },
    { name: "city", label: "City", required: false, type: "string", maxLength: 30, aliases: ["city_nm", "town"] },
    { name: "state", label: "State", required: false, type: "state", aliases: ["st_cd", "state code"] },
    { name: "zip", label: "ZIP code", required: false, type: "zip5", aliases: ["zip_cd", "postal code"], description: "Exactly 5 digits" },
    { name: "open_date", label: "Open date", required: false, type: "date", aliases: ["open_dt", "opened"], description: "YYYY-MM-DD" },
    { name: "account_type", label: "Account type", required: true, type: "enum", values: ["CHECKING", "SAVINGS", "MONEY_MARKET", "CD", "HELOC", "HELOAN", "CREDIT_CARD"], aliases: ["prod_cd", "product code"], description: "Translated from the source product code" },
    { name: "branch_code", label: "Branch code", required: true, type: "string", maxLength: 4, aliases: ["branch_id", "branch"], description: "Must exist in the branch list" },
    { name: "current_balance", label: "Current balance", required: false, type: "decimal", aliases: ["bal_amt", "balance"] },
  ],
};

// HLN is deliberately missing so it shows up as an unmapped product code.
export const SAMPLE_CODE_MAP: [string, string][] = [
  ["CHK", "CHECKING"], ["SAV", "SAVINGS"], ["MMA", "MONEY_MARKET"],
  ["CD", "CD"], ["HLC", "HELOC"], ["CC", "CREDIT_CARD"],
];
export const SAMPLE_BRANCHES: string[] = Array.from({ length: 40 }, (_, i) => `B${String(i + 1).padStart(3, "0")}`);

/** Exact numbers injected into the sample; all on disjoint rows. */
export const INJECTED = {
  rows: 2000,
  blankBranch: 120, // ~6%
  retiredBranch: 15,
  duplicateIds: 10,
  shortZip: 25,
  badDate: 8,
  unmappedProduct: 30,
  blankBalance: 12, // warning only
};

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const FIRST = ["Alex", "Jordan", "Taylor", "Morgan", "Casey", "Riley", "Jamie", "Avery", "Quinn", "Drew", "Cameron", "Parker", "Reese", "Skyler", "Emerson", "Rowan", "Sage", "Harper", "Dakota", "Logan"];
const LAST = ["Smith", "Johnson", "Brown", "Miller", "Davis", "Wilson", "Moore", "Clark", "Lewis", "Walker", "Hall", "Young", "King", "Wright", "Scott", "Green", "Baker", "Adams", "Nelson", "Carter"];
const STREETS = ["Maple", "Oak", "Cedar", "Pine", "Elm", "Lake", "Hill", "Park", "River", "Church", "Spring", "Mill"];
const SUFFIX = ["St", "Ave", "Rd", "Ln", "Dr", "Ct"];
// [city, state, zip5]; NJ zips start with 0 (the classic leading-zero casualty)
const TOWNS: [string, string, string][] = [
  ["Edison", "NJ", "08817"], ["New Brunswick", "NJ", "08901"], ["Princeton", "NJ", "08540"],
  ["Woodbridge", "NJ", "07095"], ["Newark", "NJ", "07102"], ["Hoboken", "NJ", "07030"],
  ["Trenton", "NJ", "08608"], ["Metuchen", "NJ", "08840"],
  ["Brooklyn", "NY", "11201"], ["Albany", "NY", "12207"], ["Yonkers", "NY", "10701"],
  ["Philadelphia", "PA", "19103"], ["Allentown", "PA", "18101"], ["Scranton", "PA", "18503"],
];
const NJ_TOWNS = TOWNS.filter((t) => t[2].startsWith("0"));
const PRODUCTS = SAMPLE_CODE_MAP.map((m) => m[0]);

export function generateSampleRows(): Row[] {
  const rnd = mulberry32(20261201);
  const pick = <T,>(a: T[]) => a[Math.floor(rnd() * a.length)];
  const rows: Row[] = [];
  for (let i = 0; i < INJECTED.rows; i++) {
    const [city, state, zip] = pick(TOWNS);
    const y = 2005 + Math.floor(rnd() * 20);
    const m = 1 + Math.floor(rnd() * 12);
    const d = 1 + Math.floor(rnd() * 28);
    rows.push({
      ACCT_NBR: `A${String(1000001 + i)}`,
      CUST_FIRST_NM: pick(FIRST),
      CUST_LAST_NM: pick(LAST),
      ADDR_LINE_1: `${10 + Math.floor(rnd() * 990)} ${pick(STREETS)} ${pick(SUFFIX)}`,
      CITY_NM: city,
      ST_CD: state,
      ZIP_CD: zip,
      OPEN_DT: `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`,
      PROD_CD: pick(PRODUCTS),
      BRANCH_ID: pick(SAMPLE_BRANCHES),
      BAL_AMT: (rnd() * 25000).toFixed(2),
    });
  }
  // Seeded shuffle of row indexes, then hand out disjoint slices to each injected issue.
  const idx = Array.from({ length: rows.length }, (_, i) => i);
  for (let i = idx.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [idx[i], idx[j]] = [idx[j], idx[i]];
  }
  let p = 0;
  const take = (n: number) => idx.slice(p, (p += n));
  for (const i of take(INJECTED.blankBranch)) rows[i].BRANCH_ID = "";
  take(INJECTED.retiredBranch).forEach((i, k) => (rows[i].BRANCH_ID = k % 2 ? "B098" : "B097"));
  for (const i of take(INJECTED.duplicateIds)) {
    const src = i === 0 ? 1 : Math.floor(rnd() * i); // an earlier row, so this one is the later occurrence
    rows[i].ACCT_NBR = rows[src].ACCT_NBR;
  }
  for (const i of take(INJECTED.shortZip)) {
    const [city, state, zip] = pick(NJ_TOWNS);
    Object.assign(rows[i], { CITY_NM: city, ST_CD: state, ZIP_CD: zip.slice(1) });
  }
  for (const i of take(INJECTED.badDate)) {
    const [y, m, d] = rows[i].OPEN_DT.split("-");
    rows[i].OPEN_DT = `${m}/${d}/${y}`;
  }
  for (const i of take(INJECTED.unmappedProduct)) rows[i].PROD_CD = "HLN";
  for (const i of take(INJECTED.blankBalance)) rows[i].BAL_AMT = "";
  return rows;
}

export const sampleDataCsv = () => toCsv(SAMPLE_HEADERS, generateSampleRows().map((r) => SAMPLE_HEADERS.map((h) => r[h])));
export const sampleSpecJson = () => JSON.stringify(SAMPLE_SPEC, null, 2) + "\n";
export const sampleCodeMapCsv = () => toCsv(["source_code", "vendor_value"], SAMPLE_CODE_MAP);
export const sampleBranchesCsv = () => toCsv(["branch_code"], SAMPLE_BRANCHES.map((b) => [b]));
