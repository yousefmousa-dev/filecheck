const PLAIN_NUMBER = /^-?\d+(\.\d+)?$/;

/** Neutralize spreadsheet formulas: prefix ' to text starting with = + - @ tab or CR (plain numbers are left alone). */
export function safeCell(v: string | number): string {
  const s = String(v ?? "");
  return /^[=+\-@\t\r]/.test(s) && !PLAIN_NUMBER.test(s) ? `'${s}` : s;
}

export function toCsv(columns: string[], rows: (string | number)[][]): string {
  const esc = (v: string | number) => {
    const s = safeCell(v);
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [columns, ...rows].map((r) => r.map(esc).join(",")).join("\r\n") + "\r\n";
}
