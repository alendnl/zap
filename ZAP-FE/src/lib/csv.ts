const FORMULA_PREFIX = /^[=+\-@]/;

/** Escape a CSV cell and prefix spreadsheet formula characters so Excel does not execute them. */
export function escapeCsvCell(value: string): string {
  const safe = FORMULA_PREFIX.test(value) ? `'${value}` : value;
  return `"${safe.replace(/"/g, '""')}"`;
}
