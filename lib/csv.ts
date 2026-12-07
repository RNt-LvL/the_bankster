export function buildCsv(rows: Array<Array<string | number>>): string {
  const escapeCell = (value: string | number) => {
    let cell = String(value);
    // Prevent spreadsheet formula execution when exported values are opened in Excel/Sheets.
    // Remove leading BOM markers before checking for spreadsheet formula prefixes.
    cell = cell.replace(/^(\s*)\uFEFF+/, "$1");
    if (/^[\s]*[=+@-]/.test(cell)) cell = `'${cell}`;
    return /[",\r\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell;
  };

  return "\uFEFF" + rows.map((row) => row.map(escapeCell).join(",")).join("\r\n");
}
