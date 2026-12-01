# FileCheck — vendor file validator

Validate a data file against a vendor's spec before you send it. Load a data CSV, the vendor's spec (JSON), a code-mapping table and a branch list; map columns; run the checks; download an exceptions list and a vendor-ready file.

## The real-world problem

Recurring files to a direct-mail vendor get rejected for the same handful of reasons: missing or retired branch codes, product codes with no vendor account type, duplicate account IDs, and ZIP codes that lost their leading zero in a spreadsheet. This app catches those before delivery. It is a public demo of that workflow built from real bank data-file work; the sample data is entirely synthetic.

## Run it

```bash
npm i
npm run dev        # http://localhost:3000
npm test           # unit tests, including the full sample with exact injected-issue counts
npm run typecheck
npm run build
```

Click "Try it with sample files". AI mapping is optional: put `ANTHROPIC_API_KEY=...` in `.env.local`. Without a key the app uses a built-in name matcher.

## How the AI mapping works

"Suggest mapping with AI" posts to `/api/map`, which asks Claude (`claude-opus-5-5`, structured output) to match each spec field to a source column. **Only column names and up to 3 sample values per column (60 characters each) are sent.** The rest of the file is never uploaded; all checks run in the browser. Returned columns are verified against your headers. If there is no key, a rate limit, or any error, the app falls back to a local heuristic (normalized names, spec aliases, token overlap) and says so. The route limits input size and allows 20 requests per IP per hour.

## Checks

1. Required columns are mapped (blocks)
2. Required values are present, per field (blocks)
3. Values match the spec format: integer, decimal, date (real YYYY-MM-DD), zip5 (exactly 5 digits), state (valid US code), enum, string max length (blocks)
4. Duplicate key values; every occurrence after the first (blocks)
5. Product codes with no vendor mapping (blocks)
6. Reference integrity, e.g. branch codes not in the branch list (blocks)
7. Optional fields left blank (warning only)

Row numbers match a spreadsheet view (header is row 1).

## Tech

Next.js 15 (App Router), React 19, TypeScript, Zod 4, PapaParse, `@anthropic-ai/sdk`. Plain CSS with light and dark themes. Checks live in `lib/validate.ts` as pure functions.
