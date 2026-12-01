import type { Confidence, Mapping, Suggestion, VendorSpec } from "./types.ts";

const EXPAND: Record<string, string> = {
  nbr: "number", num: "number", no: "number", nm: "name", cd: "code", dt: "date",
  amt: "amount", bal: "balance", st: "state", addr: "address", prod: "product",
  cust: "customer", acct: "account", br: "branch", zipcode: "zip", postal: "zip",
};
const GENERIC = new Set(["name", "code", "number", "date", "amount", "id", "line", "customer", "account"]);

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
function tokens(s: string): Set<string> {
  return new Set(norm(s).split(" ").filter(Boolean).map((t) => EXPAND[t] ?? t));
}
const squash = (s: string) => norm(s).replace(/ /g, "");

function score(variant: string, col: string): { s: number; why: string } {
  if (squash(variant) === squash(col)) return { s: 1, why: `name matches "${variant}"` };
  const a = tokens(variant), b = tokens(col);
  const inter = [...a].filter((t) => b.has(t));
  if (!inter.length) return { s: 0, why: "" };
  const overlap = inter.length / Math.min(a.size, b.size);
  const jac = inter.length / new Set([...a, ...b]).size;
  let s = 0.85 * overlap + 0.15 * jac;
  if (inter.every((t) => GENERIC.has(t))) s *= 0.4; // only generic words in common
  return { s, why: `shares ${inter.map((t) => `"${t}"`).join(", ")} with "${variant}"` };
}

const level = (s: number): Confidence | null => (s >= 0.9 ? "high" : s >= 0.6 ? "medium" : s >= 0.35 ? "low" : null);

/** Local fallback mapper: normalized names, spec aliases, token overlap. Each source column used once. */
export function heuristicMap(spec: VendorSpec, headers: string[]): Suggestion[] {
  const cands: { target: string; source: string; s: number; why: string }[] = [];
  for (const f of spec.fields) {
    const variants = [f.name, f.label, ...(f.aliases ?? [])].filter((v): v is string => !!v);
    for (const h of headers) {
      let best = { s: 0, why: "" };
      for (const v of variants) {
        const r = score(v, h);
        if (r.s > best.s) best = r;
      }
      if (best.s > 0) cands.push({ target: f.name, source: h, ...best });
    }
  }
  cands.sort((x, y) => y.s - x.s);
  const usedT = new Set<string>(), usedS = new Set<string>();
  const out = new Map<string, Suggestion>();
  for (const c of cands) {
    const conf = level(c.s);
    if (!conf || usedT.has(c.target) || usedS.has(c.source)) continue;
    usedT.add(c.target);
    usedS.add(c.source);
    out.set(c.target, { target: c.target, source: c.source, confidence: conf, reason: c.why });
  }
  return spec.fields.map(
    (f) => out.get(f.name) ?? { target: f.name, source: null, confidence: "low" as const, reason: "No close match found; pick a column." }
  );
}

export function suggestionsToMapping(s: Suggestion[]): Mapping {
  return Object.fromEntries(s.map((x) => [x.target, x.source]));
}
