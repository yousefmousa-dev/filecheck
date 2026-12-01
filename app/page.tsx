"use client";

import { useMemo, useRef, useState } from "react";
import type { Confidence, Mapping, Suggestion, VendorSpec } from "../lib/types.ts";
import { validate } from "../lib/validate.ts";
import type { Report } from "../lib/validate.ts";
import { heuristicMap, suggestionsToMapping } from "../lib/heuristic.ts";
import { toCsv } from "../lib/csv.ts";
import { MAX_BYTES, parseCsv } from "../lib/parse.ts";
import { parseSpec } from "../lib/spec.ts";
import { sampleBranchesCsv, sampleCodeMapCsv, sampleDataCsv, sampleSpecJson } from "../lib/sample.ts";

interface DataFile { name: string; headers: string[]; rows: Record<string, string>[] }
interface Loaded {
  data: DataFile | null;
  spec: VendorSpec | null;
  codes: { name: string; map: Map<string, string> } | null;
  branches: { name: string; list: string[] } | null;
}

function download(name: string, content: string, type = "text/csv") {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

const CONF_LABEL: Record<Confidence, string> = { high: "High", medium: "Medium", low: "Low" };
const fmtPct = (n: number) => (n === 0 ? "0%" : n < 0.1 ? "<0.1%" : `${n.toFixed(1)}%`);

function FileSlot(props: {
  label: string; hint: string; accept: string; loaded?: string; error?: string;
  onText: (name: string, text: string) => void; onTooBig: () => void; sample?: { name: string; get: () => string; type?: string };
}) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <div className={`slot ${props.loaded ? "ok" : ""}`}>
      <div className="slot-head">
        <strong>{props.label}</strong>
        <span className="muted">{props.hint}</span>
      </div>
      <div className="slot-body">
        <button className="btn" onClick={() => ref.current?.click()}>{props.loaded ? "Replace" : "Choose file"}</button>
        <input ref={ref} type="file" accept={props.accept} hidden onChange={async (e) => {
          const f = e.target.files?.[0];
          if (f && f.size > MAX_BYTES) props.onTooBig();
          else if (f) props.onText(f.name, await f.text());
          e.target.value = "";
        }} />
        {props.loaded && <span className="file-name">{props.loaded}</span>}
        {props.sample && props.loaded && (
          <button className="link" onClick={() => download(props.sample!.name, props.sample!.get(), props.sample!.type)}>
            Download sample
          </button>
        )}
      </div>
      {props.error && <p className="err" role="alert">{props.error}{props.loaded ? " The previous file is still loaded." : ""}</p>}
    </div>
  );
}

export default function Home() {
  const [loaded, setLoaded] = useState<Loaded>({ data: null, spec: null, codes: null, branches: null });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [mapping, setMapping] = useState<Mapping>({});
  const [meta, setMeta] = useState<Record<string, { confidence: Confidence; reason: string }>>({});
  const [mapNote, setMapNote] = useState("");
  const [mapBusy, setMapBusy] = useState(false);
  const [report, setReport] = useState<Report | null>(null);
  const [isSample, setIsSample] = useState(false);

  const { data, spec, codes, branches } = loaded;
  const ready = !!(data && spec && codes && branches);
  const fail = (k: string, msg: string) => setErrors((e) => ({ ...e, [k]: msg }));
  const clearErr = (k: string) => setErrors((e) => { const n = { ...e }; delete n[k]; return n; });

  function applySuggestions(s: Suggestion[]) {
    setMapping(suggestionsToMapping(s));
    setMeta(Object.fromEntries(s.map((x) => [x.target, { confidence: x.confidence, reason: x.reason }])));
    setReport(null);
  }
  function autoMap(next: Loaded) {
    if (next.data && next.spec) {
      applySuggestions(heuristicMap(next.spec, next.data.headers));
      setMapNote("Matched by name on load. Use “Suggest mapping with AI” to double-check, and change anything below.");
    }
  }
  function update(patch: Partial<Loaded>) {
    const next = { ...loaded, ...patch };
    setLoaded(next);
    if (patch.data || patch.spec) autoMap(next);
    else setReport(null);
  }

  function onData(name: string, text: string) {
    clearErr("data");
    const p = parseCsv(text);
    if (p.errors.length) return fail("data", p.errors[0]);
    if (!p.headers.length || !p.rows.length) return fail("data", "That file has no header row or no data rows.");
    update({ data: { name, headers: p.headers, rows: p.rows } });
  }
  function onSpec(name: string, text: string) {
    clearErr("spec");
    const r = parseSpec(text);
    if (r.spec) update({ spec: r.spec });
    else fail("spec", r.error ?? "Invalid spec.");
  }
  function onCodes(name: string, text: string) {
    clearErr("codes");
    const p = parseCsv(text);
    if (p.errors.length) return fail("codes", p.errors[0]);
    if (!p.headers.includes("source_code") || !p.headers.includes("vendor_value")) return fail("codes", "Needs columns source_code and vendor_value.");
    update({ codes: { name, map: new Map(p.rows.map((r) => [(r.source_code ?? "").trim(), (r.vendor_value ?? "").trim()] as [string, string]).filter(([k, v]) => k !== "" && v !== "")) } });
  }
  function onBranches(name: string, text: string) {
    clearErr("branches");
    const p = parseCsv(text);
    if (p.errors.length) return fail("branches", p.errors[0]);
    if (!p.headers.includes("branch_code")) return fail("branches", "Needs a column named branch_code.");
    update({ branches: { name, list: p.rows.map((r) => (r.branch_code ?? "").trim()).filter(Boolean) } });
  }

  function loadSample() {
    const d = parseCsv(sampleDataCsv());
    const sp = parseSpec(sampleSpecJson()).spec!;
    const c = parseCsv(sampleCodeMapCsv());
    const b = parseCsv(sampleBranchesCsv());
    const next: Loaded = {
      data: { name: "sample-accounts.csv", headers: d.headers, rows: d.rows },
      spec: sp,
      codes: { name: "sample-code-mapping.csv", map: new Map(c.rows.map((r) => [r.source_code, r.vendor_value] as [string, string])) },
      branches: { name: "sample-branches.csv", list: b.rows.map((r) => r.branch_code) },
    };
    setErrors({});
    setIsSample(true);
    setLoaded(next);
    autoMap(next);
    setTimeout(() => document.getElementById("mapping")?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
  }

  async function suggestAi() {
    if (!data || !spec) return;
    setMapBusy(true);
    const local = () => heuristicMap(spec, data.headers);
    try {
      const body = {
        fields: spec.fields.map((f) => ({ name: f.name, label: f.label, type: f.type, required: f.required, description: f.description, aliases: f.aliases, values: f.values })),
        columns: data.headers.map((h) => {
          const seen: string[] = [];
          for (const r of data.rows) {
            const v = (r[h] ?? "").trim();
            if (v && !seen.includes(v)) seen.push(v.slice(0, 60));
            if (seen.length === 3) break;
          }
          return { name: h, samples: seen };
        }),
      };
      const res = await fetch("/api/map", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      if (!res.ok) throw new Error(String(res.status));
      const json = (await res.json()) as { mappings: Suggestion[] };
      const byTarget = new Map(json.mappings.map((m) => [m.target, m]));
      applySuggestions(spec.fields.map((f) => byTarget.get(f.name) ?? { target: f.name, source: null, confidence: "low", reason: "Claude had no suggestion." }));
      setMapNote("Suggested by Claude. Review each row and change anything that looks off.");
    } catch {
      applySuggestions(local());
      setMapNote("AI suggestions aren’t available right now, so these come from the built-in name matcher.");
    } finally {
      setMapBusy(false);
    }
  }

  function setOne(field: string, source: string) {
    setMapping((m) => ({ ...m, [field]: source || null }));
    setMeta((m) => ({ ...m, [field]: { confidence: "high", reason: "Set by you." } }));
    setReport(null);
  }

  function run() {
    if (!ready) return;
    setReport(validate({ rows: data!.rows, spec: spec!, mapping, codeMap: codes!.map, branches: branches!.list }));
    setTimeout(() => document.getElementById("report")?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
  }

  const dupCols = useMemo(() => {
    const seen = new Map<string, number>();
    Object.values(mapping).forEach((c) => c && seen.set(c, (seen.get(c) ?? 0) + 1));
    return new Set([...seen].filter(([, n]) => n > 1).map(([c]) => c));
  }, [mapping]);

  return (
    <>
      <header className="top">
        <div className="wrap">
          <h1>FileCheck <span className="muted">&mdash; vendor file validator</span></h1>
          <p className="lede">Validate a data file against a vendor&rsquo;s spec before you send it.</p>
          <p className="intro">What this shows: the checks that stop recurring bank-to-vendor mailing files from being rejected (missing or retired branch codes, unmapped product codes, duplicate IDs, lost ZIP leading zeros), with AI-assisted column mapping and all checking done in your browser. Click &ldquo;Try it with sample files&rdquo; to see it in about a minute.</p>
        </div>
      </header>

      <main className="wrap">
        <section className="step">
          <h2><span className="num">1</span> Load files</h2>
          <div className="row-actions">
            <button className="btn primary big" onClick={loadSample}>Try it with sample files</button>
            <span className="muted">Loads a synthetic 2,000-row account file with realistic problems baked in.</span>
          </div>
          <div className="slots">
            <FileSlot label="Data file" hint="CSV" accept=".csv,text/csv" loaded={data ? `${data.name} · ${data.rows.length.toLocaleString()} rows` : undefined} error={errors.data} onTooBig={() => fail("data", "That file is over 20 MB; the demo handles smaller files.")} onText={(n, t) => { setIsSample(false); onData(n, t); }} sample={isSample ? { name: "sample-accounts.csv", get: sampleDataCsv } : undefined} />
            <FileSlot label="Vendor spec" hint="JSON" accept=".json,application/json" loaded={spec ? `${spec.vendor} · ${spec.fields.length} fields` : undefined} error={errors.spec} onTooBig={() => fail("spec", "That file is over 20 MB; the demo handles smaller files.")} onText={(n, t) => { setIsSample(false); onSpec(n, t); }} sample={isSample ? { name: "sample-vendor-spec.json", get: sampleSpecJson, type: "application/json" } : undefined} />
            <FileSlot label="Code mapping" hint="CSV: source_code, vendor_value" accept=".csv,text/csv" loaded={codes ? `${codes.name} · ${codes.map.size} codes` : undefined} error={errors.codes} onTooBig={() => fail("codes", "That file is over 20 MB; the demo handles smaller files.")} onText={(n, t) => { setIsSample(false); onCodes(n, t); }} sample={isSample ? { name: "sample-code-mapping.csv", get: sampleCodeMapCsv } : undefined} />
            <FileSlot label="Branch list" hint="CSV: branch_code" accept=".csv,text/csv" loaded={branches ? `${branches.name} · ${branches.list.length} branches` : undefined} error={errors.branches} onTooBig={() => fail("branches", "That file is over 20 MB; the demo handles smaller files.")} onText={(n, t) => { setIsSample(false); onBranches(n, t); }} sample={isSample ? { name: "sample-branches.csv", get: sampleBranchesCsv } : undefined} />
          </div>
        </section>

        {ready && spec && data && (
          <section className="step" id="mapping">
            <h2><span className="num">2</span> Map columns</h2>
            <p className="muted small">Checks are strict: dates must be ISO (YYYY-MM-DD), state codes uppercase, and key values must match exactly.</p>
            <p className="muted">Each field in <strong>{spec.vendor}</strong> needs a column from your file.</p>
            <div className="row-actions">
              <button className="btn" onClick={suggestAi} disabled={mapBusy}>{mapBusy ? "Asking Claude…" : "Suggest mapping with AI"}</button>
              <span className="muted small">Only column names and up to 3 sample values per column are sent to Claude.</span>
            </div>
            {mapNote && <p className="note" role="status">{mapNote}</p>}
            <div className="scroll map-wrap">
              <table className="map">
                <thead><tr><th>Vendor field</th><th>Your column</th><th>Confidence</th><th>Why</th></tr></thead>
                <tbody>
                  {spec.fields.map((f) => {
                    const m = meta[f.name];
                    const val = mapping[f.name] ?? "";
                    const missing = !val && f.required;
                    return (
                      <tr key={f.name}>
                        <td>
                          <strong>{f.label ?? f.name}</strong> {f.required && <span className="tag">required</span>}
                          <div className="muted small">{f.name} &middot; {f.type}{f.description ? ` · ${f.description}` : ""}</div>
                        </td>
                        <td>
                          <select aria-label={`Source column for ${f.name}`} value={val} onChange={(e) => setOne(f.name, e.target.value)} className={missing || (val && dupCols.has(val)) ? "warn" : ""}>
                            <option value="">Not mapped</option>
                            {data.headers.map((h) => <option key={h} value={h}>{h}</option>)}
                          </select>
                          {missing && <div className="err small">Required</div>}
                          {val && dupCols.has(val) && <div className="err small">Used for more than one field</div>}
                        </td>
                        <td>{val && m ? <span className={`pill ${m.confidence}`}>{CONF_LABEL[m.confidence]}</span> : <span className="muted">&ndash;</span>}</td>
                        <td className="muted small">{m?.reason ?? ""}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        )}

        {ready && (
          <section className="step">
            <h2><span className="num">3</span> Check the file</h2>
            <div className="row-actions">
              <button className="btn primary big" onClick={run} disabled={dupCols.size > 0}>Run checks</button>
              {dupCols.size > 0 && <span className="err">Fix step 2 first: {[...dupCols].join(", ")} is mapped to more than one field.</span>}
            </div>
            {report && spec && <ReportView report={report} spec={spec} />}
          </section>
        )}
      </main>

      <footer className="foot"><div className="wrap muted small">Built by Yousef Mousa &middot; sample data is synthetic</div></footer>
    </>
  );
}

function ReportView({ report, spec }: { report: Report; spec: VendorSpec }) {
  const canExport = report.missingRequiredColumns.length === 0;
  return (
    <div id="report" className="report">
      <div className={`verdict ${report.blocked ? "bad" : "good"}`} role="status">
        {report.blocked
          ? `Blocked: ${report.blockingIssues.toLocaleString()} issue${report.blockingIssues === 1 ? "" : "s"} must be fixed before delivery`
          : "Ready to send"}
      </div>
      <div className="counts">
        <div><span className="big-n">{report.totalRows.toLocaleString()}</span><span className="muted">rows</span></div>
        <div><span className="big-n">{report.cleanRows.toLocaleString()}</span><span className="muted">clean rows</span></div>
        <div><span className="big-n">{report.rowsWithIssues.toLocaleString()}</span><span className="muted">rows with issues</span></div>
      </div>
      <div className="row-actions">
        <button className="btn" disabled={report.exceptions.length === 0} onClick={() => download("exceptions.csv", toCsv(["row", "field", "check", "value"], report.exceptions.map((e) => [e.row, e.field, e.check, e.value])))}>Download exceptions CSV</button>
        <button className="btn" disabled={!canExport} onClick={() => download("vendor-ready.csv", toCsv(report.vendorColumns, report.vendorRows))}>Download vendor-ready CSV ({report.vendorRows.length.toLocaleString()} clean rows)</button>
      </div>
      {report.exceptionsTruncated && <p className="note">The exceptions CSV is limited to the first 50,000 findings; the counts above are complete.</p>}
      <p className="muted small">Row numbers match your file as opened in a spreadsheet (header is row 1).</p>

      <div className="cards">
        {report.checks.map((c) => {
          const state = c.failed === 0 ? "pass" : c.severity === "warn" ? "warn" : "fail";
          return (
            <article key={c.id} className={`card ${state}`}>
              <div className="card-head">
                <h3>{c.label}</h3>
                <span className={`badge ${state}`}>{c.failed === 0 ? "Passed" : c.severity === "warn" ? "Warning" : "Failed"}</span>
              </div>
              {c.failed === 0 ? (
                <p className="muted small">No problems found.</p>
              ) : (
                <>
                  <p>
                    <strong>{c.failed.toLocaleString()}</strong> {c.id === "required_columns" ? "missing" : c.severity === "warn" ? "flagged" : "failed"}
                    {c.id !== "required_columns" && <> &middot; {c.rowsAffected.toLocaleString()} rows ({fmtPct(c.pctRows)})</>}
                  </p>
                  <ul className="by-field">
                    {Object.entries(c.byField).map(([f, n]) => <li key={f}><code>{f}</code> {n.toLocaleString()}</li>)}
                  </ul>
                  <div className="scroll"><table className="ex">
                    <thead><tr><th>Row</th><th>Field</th><th>Value</th></tr></thead>
                    <tbody>{c.examples.map((e, i) => <tr key={i}><td>{e.row || "–"}</td><td>{e.field}</td><td>{e.value === "" ? <span className="muted">(blank)</span> : e.value}</td></tr>)}</tbody>
                  </table></div>
                  {c.failed > c.examples.length && <p className="muted small">Showing {c.examples.length} of {c.failed.toLocaleString()}. All are in the exceptions CSV.</p>}
                </>
              )}
            </article>
          );
        })}
      </div>
      <p className="muted small">{spec.referenceCheck ? `Reference list: ${spec.referenceCheck.label}. ` : ""}Warnings don&rsquo;t block delivery.</p>
    </div>
  );
}
