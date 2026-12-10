import { useMemo, useState } from 'react';
import { FileSpreadsheet, Plus, X } from 'lucide-react';
import {
  cleanGroups,
  formatAddressLines,
  guessImportMapping,
  mapImportRows,
  parseCsv,
  RECIPIENT_FIELDS,
  type AddressScope,
  type CsvDelimiter,
  type ImportMapping,
  type RecipientField,
  type RecipientImportResult,
} from '@homecard/shared';
import { Dropzone, Modal, Spinner, Toggle } from '@/components/ui';
import { api } from '@/lib/api';
import { useUi } from '@/store/ui';

const MAX_FILE = 10 * 1024 * 1024;
const MAX_COLUMNS_PER_FIELD = 4;

/** Decode a CSV file: UTF-8 (with or without BOM), UTF-16 from Excel's "Unicode text", else Windows-1252. */
function decode(buf: ArrayBuffer): string {
  const b = new Uint8Array(buf);
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b);
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(b);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(b);
  } catch {
    // Excel on Windows saves "CSV" in the system code page.
    return new TextDecoder('windows-1252').decode(b);
  }
}

interface Loaded {
  fileName: string;
  text: string;
}

/**
 * Import addresses from a CSV file. The file is read and matched up in the browser; only the
 * matched fields are sent to the server, which skips entries the address book already has.
 */
export function ImportCsv({
  count,
  max,
  scope = 'personal',
  groups,
  onClose,
  onImported,
}: {
  count: number;
  max: number;
  scope?: AddressScope;
  groups: string[];
  onClose: () => void;
  onImported: (r: RecipientImportResult) => void;
}) {
  const [file, setFile] = useState<Loaded | null>(null);
  const [delimiter, setDelimiter] = useState<CsvDelimiter | 'auto'>('auto');
  const [hasHeader, setHasHeader] = useState(true);
  const [mapping, setMapping] = useState<ImportMapping>({});
  const [extraGroup, setExtraGroup] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<RecipientImportResult | null>(null);

  const rows = useMemo(() => (file ? parseCsv(file.text, { delimiter: delimiter === 'auto' ? undefined : delimiter, maxRows: max + 2 }) : []), [file, delimiter, max]);
  const width = rows.reduce((w, r) => Math.max(w, r.length), 0);
  const headers = useMemo(() => Array.from({ length: width }, (_, i) => (hasHeader ? (rows[0]?.[i] ?? '').trim() : '') || `Column ${i + 1}`), [rows, width, hasHeader]);
  const body = useMemo(() => (hasHeader ? rows.slice(1) : rows).slice(0, max), [rows, hasHeader, max]);
  const tooMany = (hasHeader ? rows.length - 1 : rows.length) > max;
  const samples = useMemo(() => headers.map((_, i) => body.find((r) => (r[i] ?? '').trim())?.[i]?.trim().slice(0, 24) ?? ''), [headers, body]);

  const mapped = useMemo(() => {
    const m = mapImportRows(body, mapping);
    const add = cleanGroups(extraGroup)[0];
    if (add) for (const r of m.recipients) if (!r.groups.some((g) => g.toLowerCase() === add.toLowerCase())) r.groups = [...r.groups, add].slice(0, 20);
    return m;
  }, [body, mapping, extraGroup]);

  const open = async (files: File[]) => {
    const f = files[0];
    if (!f) return;
    if (f.size > MAX_FILE) return useUi.getState().toast('That file is over 10 MB. Is it really a CSV of addresses?', 'error');
    const text = decode(await f.arrayBuffer());
    const parsed = parseCsv(text, { maxRows: 2 });
    if (!parsed.length) return useUi.getState().toast('That file has no rows', 'error');
    setFile({ fileName: f.name, text });
    setDelimiter('auto');
    setHasHeader(true);
    setMapping(guessImportMapping(parsed[0]));
  };

  const setColumns = (k: RecipientField, cols: number[]) => setMapping((m) => ({ ...m, [k]: cols }));

  const run = async () => {
    setBusy(true);
    try {
      const r = await api.post<RecipientImportResult>('/api/addresses/import', { recipients: mapped.recipients, scope });
      setResult(r);
      onImported(r);
    } catch (e: any) {
      useUi.getState().toast(e.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const room = Math.max(0, max - count);

  return (
    <Modal
      open
      onClose={onClose}
      title="Import addresses"
      subtitle={file && !result ? file.fileName : 'From Google Contacts, Outlook or any spreadsheet saved as CSV'}
      width={file && !result ? 'max-w-5xl' : 'max-w-xl'}
      footer={
        result ? (
          <button className="btn btn-primary" onClick={onClose}>
            Done
          </button>
        ) : file ? (
          <>
            <button className="btn mr-auto" onClick={() => setFile(null)}>
              Choose another file
            </button>
            <button className="btn" onClick={onClose}>
              Cancel
            </button>
            <button className="btn btn-primary" disabled={!mapped.recipients.length || !mapping.name?.length || busy} onClick={() => void run()}>
              {busy && <Spinner size={14} className="text-white" />}
              Import {mapped.recipients.length} {mapped.recipients.length === 1 ? 'address' : 'addresses'}
            </button>
          </>
        ) : undefined
      }
    >
      {result ? (
        <div className="space-y-2 text-[14px]">
          <p className="font-medium text-ink">
            Added {result.added} {result.added === 1 ? 'address' : 'addresses'}.
          </p>
          <ul className="list-disc space-y-1 pl-5 text-[13px] text-ink-2">
            {result.duplicates > 0 && (
              <li>
                Skipped {result.duplicates} already in your address book or listed twice in the file (same name, first address line and postal code).
              </li>
            )}
            {result.invalid > 0 && <li>Skipped {result.invalid} without a name.</li>}
            {result.overLimit > 0 && <li>{result.overLimit} didn’t fit: an address book holds up to {max} entries.</li>}
            <li>Your address book now has {result.total} {result.total === 1 ? 'entry' : 'entries'}.</li>
          </ul>
        </div>
      ) : !file ? (
        <div className="space-y-4">
          <Dropzone accept=".csv,.tsv,.txt,text/csv,text/plain" onFiles={(f) => void open(f)}>
            <FileSpreadsheet size={30} className="mx-auto text-ink-3" />
            <div className="mt-2 font-medium text-ink-2">Drop a CSV file here, or click to choose one</div>
            <div className="mt-1 text-[12px] text-ink-3">Comma, semicolon or tab separated</div>
          </Dropzone>
          <div className="space-y-1.5 text-[13px] text-ink-2">
            <p>
              <b>Google Contacts:</b> select contacts → <i>Export</i> → <i>Google CSV</i>.
            </p>
            <p>
              <b>Outlook:</b> <i>File → Open &amp; Export → Import/Export → Export to a file → Comma Separated Values</i>.
            </p>
            <p>
              <b>Excel, Numbers or Google Sheets:</b> one row per household with a header row, saved as CSV.
            </p>
          </div>
          <p className="text-[12px] text-ink-3">
            The file is read here in your browser. Only the columns you match are sent to HomeCard, and entries already in your address book are skipped.
          </p>
        </div>
      ) : (
        <div className="grid gap-6 md:grid-cols-[1fr_300px]">
          <div>
            <div className="mb-3 flex flex-wrap items-center gap-x-5 gap-y-2">
              <Toggle checked={hasHeader} onChange={setHasHeader} label="The first row is column names" />
              <label className="flex items-center gap-2 text-[13px] text-ink-2">
                Separator
                <select className="input w-auto py-1" value={delimiter} onChange={(e) => setDelimiter(e.target.value as CsvDelimiter | 'auto')}>
                  <option value="auto">Detect</option>
                  <option value=",">Comma</option>
                  <option value=";">Semicolon</option>
                  <option value={'\t'}>Tab</option>
                </select>
              </label>
            </div>
            <p className="mb-2 text-[12px] text-ink-3">
              Match each field to a column. Use <b>+</b> to join columns, such as first and last name.
            </p>
            <div className="divide-y divide-line rounded-xl border border-line bg-white">
              {RECIPIENT_FIELDS.map((f) => {
                const cols = mapping[f.key] ?? [];
                return (
                  <div key={f.key} className="flex items-start gap-3 px-3 py-2">
                    <div className="w-36 shrink-0 pt-1.5 text-[13px] font-medium text-ink-2">
                      {f.label}
                      {f.key === 'name' && <span className="text-bad"> *</span>}
                    </div>
                    <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
                      {(cols.length ? cols : [-1]).map((c, i) => (
                        <div key={i} className="flex min-w-0 items-center gap-1">
                          {i > 0 && <span className="text-ink-3">+</span>}
                          <select
                            className="input max-w-[220px] py-1"
                            value={c}
                            onChange={(e) => {
                              const v = Number(e.target.value);
                              const next = cols.length ? [...cols] : [];
                              if (v < 0) next.splice(i, 1);
                              else next[i] = v;
                              setColumns(f.key, next);
                            }}
                          >
                            <option value={-1}>{i === 0 ? 'Don’t import' : 'Remove'}</option>
                            {headers.map((h, idx) => (
                              <option key={idx} value={idx}>
                                {h}
                                {samples[idx] ? ` (${samples[idx]})` : ''}
                              </option>
                            ))}
                          </select>
                          {i > 0 && (
                            <button className="icon-btn h-6 w-6" onClick={() => setColumns(f.key, cols.filter((_, j) => j !== i))} aria-label="Remove column">
                              <X size={13} />
                            </button>
                          )}
                        </div>
                      ))}
                      {cols.length > 0 && cols.length < MAX_COLUMNS_PER_FIELD && (
                        <button className="icon-btn h-7 w-7" title="Join another column" aria-label={`Join another column to ${f.label}`} onClick={() => setColumns(f.key, [...cols, cols[cols.length - 1] + 1 < width ? cols[cols.length - 1] + 1 : 0])}>
                          <Plus size={14} />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
            <label className="mt-3 flex items-center gap-2 text-[13px] text-ink-2">
              Also put everyone in the group
              <input className="input w-48 py-1" list="hc-import-groups" value={extraGroup} placeholder="Christmas list" maxLength={40} onChange={(e) => setExtraGroup(e.target.value)} />
              <datalist id="hc-import-groups">
                {groups.map((g) => (
                  <option key={g} value={g} />
                ))}
              </datalist>
            </label>
          </div>

          <div>
            <div className="panel-title mb-2">Preview</div>
            <div className="space-y-2">
              {mapped.recipients.slice(0, 4).map((r, i) => (
                <div key={i} className="rounded-lg border border-line bg-white px-3 py-2 text-[13px] leading-snug">
                  {formatAddressLines(r).map((l, j) => (
                    <div key={j} className={j === 0 ? 'font-medium text-ink' : 'text-ink-2'}>
                      {l}
                    </div>
                  ))}
                  {(r.salutation || r.groups.length > 0) && (
                    <div className="mt-1 text-[12px] text-ink-3">
                      {r.salutation && `Dear ${r.salutation}`}
                      {r.salutation && r.groups.length > 0 && ' · '}
                      {r.groups.join(', ')}
                    </div>
                  )}
                </div>
              ))}
              {!mapped.recipients.length && <div className="rounded-lg border border-dashed border-line-2 px-3 py-6 text-center text-[13px] text-ink-3">Match a column to “Name on envelope” to see addresses here.</div>}
            </div>
            <div className="mt-3 space-y-1 text-[12px] text-ink-3">
              <p>
                {mapped.recipients.length} {mapped.recipients.length === 1 ? 'row' : 'rows'} ready
                {mapped.noName > 0 && `, ${mapped.noName} without a name will be skipped`}.
              </p>
              {tooMany && <p className="text-warn">Only the first {max} rows of this file are read.</p>}
              {mapped.recipients.length > room && <p className="text-warn">Your address book has room for {room} more, so some won’t fit.</p>}
            </div>
          </div>
        </div>
      )}
    </Modal>
  );
}
