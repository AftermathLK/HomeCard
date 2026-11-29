/**
 * A small CSV reader and writer (RFC 4180) for address book import and export.
 *
 * Reads what spreadsheet and contacts apps write: a UTF-8 byte order mark, quoted fields with ""
 * escapes and line breaks inside them, CRLF / LF / CR line ends, and comma, semicolon or tab
 * separators (Excel in many European locales uses semicolons).
 */

export type CsvDelimiter = ',' | ';' | '\t';

const DELIMITERS: CsvDelimiter[] = [',', ';', '\t'];

/** The separator used on the first line, counting only characters outside quotes. */
export function detectDelimiter(text: string): CsvDelimiter {
  const counts = new Map<CsvDelimiter, number>(DELIMITERS.map((d) => [d, 0]));
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') quoted = !quoted;
    else if (!quoted && (c === '\n' || c === '\r')) break;
    else if (!quoted && counts.has(c as CsvDelimiter)) counts.set(c as CsvDelimiter, counts.get(c as CsvDelimiter)! + 1);
  }
  let best: CsvDelimiter = ',';
  for (const d of DELIMITERS) if (counts.get(d)! > counts.get(best)!) best = d;
  return best;
}

/**
 * Parse CSV text into rows of cells. Rows with only empty cells are dropped. `maxRows` stops
 * early on huge files (the result then has `maxRows` rows).
 */
export function parseCsv(input: string, opts: { delimiter?: CsvDelimiter; maxRows?: number } = {}): string[][] {
  let text = input.charCodeAt(0) === 0xfeff ? input.slice(1) : input;
  // Excel can start a file with a "sep=;" line naming the separator.
  const sep = /^sep=([,;\t])\r?\n/i.exec(text);
  if (sep) text = text.slice(sep[0].length);
  const delim = opts.delimiter ?? (sep ? (sep[1] as CsvDelimiter) : detectDelimiter(text));
  const maxRows = opts.maxRows ?? Infinity;
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  let i = 0;
  const endRow = () => {
    row.push(cell);
    cell = '';
    if (row.some((c) => c.trim() !== '')) rows.push(row);
    row = [];
  };
  while (i < text.length && rows.length < maxRows) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 2;
          continue;
        }
        quoted = false;
      } else cell += c;
      i++;
      continue;
    }
    if (c === '"' && cell.trim() === '') {
      // A quote opens a quoted field only at its start (spaces before it are dropped).
      cell = '';
      quoted = true;
    } else if (c === delim) {
      row.push(cell);
      cell = '';
    } else if (c === '\r' || c === '\n') {
      endRow();
      if (c === '\r' && text[i + 1] === '\n') i++;
    } else cell += c;
    i++;
  }
  if (rows.length < maxRows && (cell !== '' || row.length > 0)) endRow();
  return rows;
}

const NEEDS_QUOTES = /[",;\t\r\n]|^\s|\s$/;

/** Write rows as CSV (comma separated, CRLF line ends, quoting only where needed). */
export function toCsv(rows: string[][]): string {
  return rows
    .map((r) => r.map((v) => (NEEDS_QUOTES.test(v) ? `"${v.replace(/"/g, '""')}"` : v)).join(','))
    .join('\r\n');
}

/**
 * Spreadsheet apps run a cell that starts with = + - @ (or a tab / carriage return) as a formula.
 * Exported cells get a leading apostrophe so they open as plain text; `unguardCell` removes it
 * again on import.
 */
export function guardCell(v: string): string {
  return /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
}

export function unguardCell(v: string): string {
  return /^'[=+\-@\t\r]/.test(v) ? v.slice(1) : v;
}
