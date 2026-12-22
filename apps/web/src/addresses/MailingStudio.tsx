import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import clsx from 'clsx';
import { ArrowLeft, ChevronLeft, ChevronRight, Download, Info, Mail } from 'lucide-react';
import {
  CARD_SIZES,
  CUSTOM_ENVELOPE,
  defaultMailingOptions,
  ENVELOPE_SIZES,
  envelopeForCard,
  envelopeSize,
  fitMailingBlocks,
  fromUnit,
  LABEL_SHEETS,
  labelPositions,
  labelSheet,
  layoutMailing,
  MAILING_STYLES,
  mailingCss,
  mailingFonts,
  mailingPageHtml,
  MAX_OFFSET_IN,
  MAX_RETURN_LABELS,
  PAPER_SIZES,
  sanitizeMailingOptions,
  sanitizeSender,
  toUnit,
  type AddressFields,
  type CardProject,
  type LabelSheet,
  type LengthUnit,
  type MailingKind,
  type MailingOptions,
  type ProjectSummary,
  type Recipient,
  type Theme,
} from '@homecard/shared';
import { Segmented, Spinner, Toggle } from '@/components/ui';
import { api, csrfToken } from '@/lib/api';
import { useAssets } from '@/lib/assets';
import { useMeasure } from '@/lib/units';
import { useUi } from '@/store/ui';

const PX_PER_IN = 96;
const ANY = 'all';
const SELECTED = 'selected';
const GROUP = 'group:';

const SENDER_FIELDS: Array<{ key: keyof AddressFields; label: string; hint?: string; wide?: boolean }> = [
  { key: 'name', label: 'Your name', hint: 'The Rivera Family', wide: true },
  { key: 'street1', label: 'Address line 1', wide: true },
  { key: 'street2', label: 'Address line 2', wide: true },
  { key: 'city', label: 'City' },
  { key: 'region', label: 'State / region' },
  { key: 'postcode', label: 'Postal code' },
  { key: 'country', label: 'Country' },
];

const KINDS: Array<{ value: MailingKind; label: string }> = [
  { value: 'envelopes', label: 'Envelopes' },
  { value: 'labels', label: 'Address labels' },
  { value: 'return-labels', label: 'Return labels' },
];

const plural = (n: number, one: string, many = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

/**
 * Envelopes and address labels for the address book: pick who, an envelope size or label sheet
 * and a lettering style, check the live preview, and download a print-ready PDF. The preview
 * draws the same pages (shared layout and HTML) the server turns into the PDF.
 */
export function MailingStudio({
  recipients,
  selectedIds,
  initialGroup,
  projectId,
  trackingYear,
  onMarkedSent,
  onClose,
}: {
  recipients: Recipient[];
  selectedIds: string[];
  initialGroup: string | null;
  /** Opened from a card: match its fonts and colours and pick its envelope. */
  projectId?: string;
  trackingYear?: number;
  onMarkedSent?: () => void;
  onClose: () => void;
}) {
  const ui = useUi();
  const { units, dims } = useMeasure();
  const [options, setOptions] = useState<MailingOptions | null>(null);
  const [sender, setSender] = useState<AddressFields>(sanitizeSender(null));
  const [who, setWho] = useState(() => (selectedIds.length ? SELECTED : initialGroup ? GROUP + initialGroup : ANY));
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [theme, setTheme] = useState<Theme | null>(null);
  const [pageNo, setPageNo] = useState(0);
  const [busy, setBusy] = useState(false);
  const dirty = useRef(false);

  // The saved return address and last settings; a card to match when opened from one.
  useEffect(() => {
    void useAssets.getState().init();
    let alive = true;
    Promise.all([
      api.get<{ sender: AddressFields; options: MailingOptions | null }>('/api/addresses/settings'),
      api.get<ProjectSummary[]>('/api/projects').catch(() => [] as ProjectSummary[]),
    ]).then(
      async ([s, list]) => {
        if (!alive) return;
        let o = sanitizeMailingOptions(s.options ?? defaultMailingOptions(units), units);
        const card = projectId ? list.find((p) => p.id === projectId) : undefined;
        if (card) o = withCard(o, card, units);
        setProjects(list);
        setSender(sanitizeSender(s.sender));
        setOptions(o);
      },
      (e) => ui.toast(e.message, 'error'),
    );
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Keep the return address and settings for next time (encrypted on the server).
  useEffect(() => {
    if (!options || !dirty.current) return;
    const t = setTimeout(() => void api.put('/api/addresses/settings', { sender, options }).catch(() => {}), 700);
    return () => clearTimeout(t);
  }, [options, sender]);

  // The card's fonts and colours, when matching a card.
  const cardId = options?.style === 'card' ? options.projectId : '';
  useEffect(() => {
    setTheme(null);
    if (!cardId) return;
    let alive = true;
    api.get<CardProject>(`/api/projects/${encodeURIComponent(cardId)}`).then(
      (p) => alive && setTheme(p.theme),
      () => {},
    );
    return () => {
      alive = false;
    };
  }, [cardId]);

  const update = (patch: Partial<MailingOptions>) => {
    dirty.current = true;
    setOptions((o) => (o ? sanitizeMailingOptions({ ...o, ...patch }, units) : o));
  };
  const editSender = (key: keyof AddressFields, value: string) => {
    dirty.current = true;
    setSender((s) => ({ ...s, [key]: value }));
  };

  const groups = useMemo(() => {
    const m = new Map<string, { name: string; n: number }>();
    for (const r of recipients)
      for (const g of r.groups) {
        const c = m.get(g.toLowerCase()) ?? { name: g, n: 0 };
        c.n++;
        m.set(g.toLowerCase(), c);
      }
    return [...m.values()].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
  }, [recipients]);

  const chosen = useMemo(() => {
    if (who === SELECTED) {
      const ids = new Set(selectedIds);
      return recipients.filter((r) => ids.has(r.id));
    }
    if (who.startsWith(GROUP)) {
      const g = who.slice(GROUP.length).toLowerCase();
      return recipients.filter((r) => r.groups.some((x) => x.toLowerCase() === g));
    }
    return recipients;
  }, [who, recipients, selectedIds]);

  const layout = useMemo(() => (options ? layoutMailing(options, chosen, sender) : null), [options, chosen, sender]);
  const fonts = useMemo(() => mailingFonts(options?.style ?? 'classic', theme), [options?.style, theme]);
  const css = useMemo(() => mailingCss(fonts), [fonts]);
  const pages = layout?.pages.length ?? 0;
  const page = Math.min(pageNo, Math.max(0, pages - 1));
  useEffect(() => setPageNo(0), [options?.kind, who]);

  const download = async () => {
    if (!options || !layout?.addresses) return;
    setBusy(true);
    try {
      await api.put('/api/addresses/settings', { sender, options }).catch(() => {});
      const res = await fetch('/api/addresses/print', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrfToken() },
        body: JSON.stringify({ options, sender, ids: options.kind === 'return-labels' ? undefined : chosen.map((r) => r.id) }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => null);
        throw new Error(err?.error ?? `${res.status} ${res.statusText}`);
      }
      const n = Number(res.headers.get('X-HomeCard-Pages') ?? 0);
      const over = Number(res.headers.get('X-HomeCard-Overflow') ?? 0);
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement('a');
      a.href = url;
      a.download = layout.fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
      ui.toast(`Downloaded ${layout.fileName} (${plural(n, 'page')}). Print it at 100% (“Actual size”), not “Fit to page”.`, 'ok');
      if (options.kind !== 'return-labels' && chosen.length > 0) {
        const idsToMark = chosen.map((r) => r.id);
        const yr = trackingYear ?? new Date().getFullYear();
        ui.toast(
          `Mark ${idsToMark.length === 1 ? 'this household' : `these ${idsToMark.length} households`} as Sent for ${yr}?`,
          'info',
          {
            label: 'Mark sent',
            run: () => {
              void api
                .put('/api/addresses/tracking/batch', {
                  year: yr,
                  updates: idsToMark.map((recipientId) => ({ recipientId, sent: true })),
                })
                .then(
                  () => {
                    onMarkedSent?.();
                    ui.toast(`Marked ${plural(idsToMark.length, 'household')} as Sent for ${yr}.`, 'ok');
                  },
                  (err: any) => ui.toast(err.message, 'error'),
                );
            },
          },
        );
      }
      if (over) ui.toast(`${plural(over, 'address is', 'addresses are')} too long to fit, even wrapped at half size, and will be cut off. Try a bigger label or shorter lines.`, 'error');
    } catch (e: any) {
      ui.toast(e.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  if (!options || !layout) {
    return (
      <Shell onClose={onClose} title="Envelopes & labels">
        <div className="flex flex-1 items-center justify-center">
          <Spinner size={28} />
        </div>
      </Shell>
    );
  }

  const env = envelopeSize(options);
  const isEnv = options.kind === 'envelopes';
  const isReturn = options.kind === 'return-labels';
  const sheet = labelSheet(isReturn ? options.returnSheet : options.sheet);
  const senderReady = sender.name.trim() !== '' && sender.street1.trim() !== '';
  const summary = isEnv
    ? `${plural(layout.addresses, 'envelope')} · ${env.id === 'custom' ? 'custom size' : env.name}`
    : `${plural(layout.addresses, isReturn ? 'return label' : 'label')} on ${plural(pages, 'sheet')} · ${sheet.name}`;

  return (
    <Shell
      onClose={onClose}
      title="Envelopes & labels"
      subtitle={summary}
      action={
        <button className="btn btn-primary btn-lg" onClick={() => void download()} disabled={busy || !layout.addresses}>
          {busy ? <Spinner size={16} className="text-white" /> : <Download size={17} />} Download PDF
        </button>
      }
    >
      <div className="flex min-h-0 flex-1">
        <aside className="w-[372px] shrink-0 space-y-5 overflow-auto border-r border-line bg-white/60 p-5">
          <Field label="Print">
            <Segmented value={options.kind} options={KINDS} onChange={(kind) => update({ kind, skip: 0 })} />
          </Field>

          {!isReturn && (
            <Field label="Who">
              <select className="input" value={who} onChange={(e) => setWho(e.target.value)}>
                {selectedIds.length > 0 && <option value={SELECTED}>The {plural(selectedIds.length, 'entry', 'entries')} you selected</option>}
                <option value={ANY}>Everyone ({recipients.length.toLocaleString()})</option>
                {groups.map((g) => (
                  <option key={g.name} value={GROUP + g.name}>
                    {g.name} ({g.n.toLocaleString()})
                  </option>
                ))}
              </select>
              {layout.missing > 0 && (
                <p className="mt-1.5 text-[12px] text-warn">
                  {plural(layout.missing, 'entry has', 'entries have')} no street or town yet, so {layout.missing === 1 ? 'it is' : 'they are'} left out.
                </p>
              )}
              {layout.overLimit > 0 && <p className="mt-1.5 text-[12px] text-warn">One PDF holds {layout.addresses.toLocaleString()} envelopes: pick a group to print the other {layout.overLimit.toLocaleString()}.</p>}
            </Field>
          )}

          {isEnv ? (
            <Field label="Envelope">
              <select className="input" value={options.envelope} onChange={(e) => update({ envelope: e.target.value })}>
                <optgroup label="US sizes">
                  {ENVELOPE_SIZES.filter((e) => !e.metric).map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.name} — {e.fits}
                    </option>
                  ))}
                </optgroup>
                <optgroup label="ISO and metric sizes">
                  {ENVELOPE_SIZES.filter((e) => e.metric).map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.name} — {e.fits}
                    </option>
                  ))}
                </optgroup>
                <option value="custom">Custom size…</option>
              </select>
              {options.envelope === 'custom' ? (
                <div className="mt-2 grid grid-cols-2 gap-2">
                  <LengthInput label="Width" units={units} value={options.customW} min={CUSTOM_ENVELOPE.minW} max={CUSTOM_ENVELOPE.maxW} onChange={(customW) => update({ customW })} />
                  <LengthInput label="Height" units={units} value={options.customH} min={CUSTOM_ENVELOPE.minH} max={CUSTOM_ENVELOPE.maxH} onChange={(customH) => update({ customH })} />
                </div>
              ) : (
                <p className="mt-1 text-[12px] text-ink-3">{dims(env.w, env.h)}</p>
              )}
              <div className="mt-2">
                <Toggle
                  checked={options.returnAddress}
                  onChange={(returnAddress) => update({ returnAddress })}
                  label="Print my return address in the corner"
                  hint={options.returnAddress && !senderReady ? 'Fill in your return address below.' : undefined}
                />
              </div>
            </Field>
          ) : (
            <Field label="Label sheet">
              <SheetSelect value={sheet.id} prefer={isReturn ? 'return' : 'address'} onChange={(id) => update(isReturn ? { returnSheet: id, skip: 0 } : { sheet: id, skip: 0 })} />
              <p className="mt-1 text-[12px] text-ink-3">
                Also sold as {sheet.alt}. {PAPER_SIZES[sheet.paper].name} paper.
              </p>
              <div className="mt-3 flex items-start gap-3">
                <SheetPicker sheet={sheet} skip={options.skip} onChange={(skip) => update({ skip })} />
                <div className="text-[12px] leading-snug text-ink-3">
                  <div className="font-medium text-ink-2">Start at label {options.skip + 1}</div>
                  Click the first free label to use up a sheet you've already started.
                  {options.skip > 0 && (
                    <button className="mt-1 block text-brand-2 underline" onClick={() => update({ skip: 0 })}>
                      Start at the first label
                    </button>
                  )}
                </div>
              </div>
              {isReturn && (
                <div className="mt-3">
                  <span className="label">How many</span>
                  <div className="flex items-center gap-2">
                    <Segmented
                      value={options.returnCount ? 'count' : 'fill'}
                      options={[
                        { value: 'fill', label: 'Fill the sheet' },
                        { value: 'count', label: 'Choose' },
                      ]}
                      onChange={(v) => update({ returnCount: v === 'fill' ? 0 : sheet.cols * sheet.rows })}
                    />
                    {options.returnCount > 0 && (
                      <input
                        className="input w-24"
                        type="number"
                        min={1}
                        max={MAX_RETURN_LABELS}
                        value={options.returnCount}
                        onChange={(e) => update({ returnCount: Math.max(1, Number(e.target.value) || 1) })}
                      />
                    )}
                  </div>
                </div>
              )}
            </Field>
          )}

          <Field label="Lettering">
            <select
              className="input"
              value={options.style === 'card' ? `card:${options.projectId}` : options.style}
              onChange={(e) => {
                const v = e.target.value;
                if (v.startsWith('card:')) {
                  const card = projects.find((p) => p.id === v.slice(5));
                  if (card) update(withCard(options, card, units));
                } else update({ style: v, projectId: '' });
              }}
            >
              <optgroup label="Styles">
                {MAILING_STYLES.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </optgroup>
              {projects.length > 0 && (
                <optgroup label="Match one of my cards">
                  {projects.map((p) => (
                    <option key={p.id} value={`card:${p.id}`}>
                      {p.name || 'Untitled card'}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
            {options.style === 'card' && <p className="mt-1 text-[12px] text-ink-3">The card's fonts, with its colours darkened where needed so they read on a white envelope.</p>}
            <div className="mt-3 grid grid-cols-2 gap-3">
              <div>
                <span className="label">Text size</span>
                <Segmented
                  value={options.size}
                  options={[
                    { value: 'small', label: 'S' },
                    { value: 'medium', label: 'M' },
                    { value: 'large', label: 'L' },
                  ]}
                  onChange={(size) => update({ size })}
                />
              </div>
              <div>
                <span className="label">Lines</span>
                <Segmented
                  value={options.align}
                  options={[
                    { value: 'left', label: 'Left' },
                    { value: 'center', label: 'Centred' },
                  ]}
                  onChange={(align) => update({ align })}
                />
              </div>
            </div>
            {!isReturn && (
              <div className="mt-3">
                <span className="label">Order</span>
                <Segmented
                  value={options.sort}
                  options={[
                    { value: 'name', label: 'By name' },
                    { value: 'postcode', label: 'By postal code' },
                  ]}
                  onChange={(sort) => update({ sort })}
                />
              </div>
            )}
          </Field>

          <Field label="Return address">
            <div className="grid grid-cols-2 gap-2">
              {SENDER_FIELDS.map((f) => (
                <label key={f.key} className={clsx('block', f.wide && 'col-span-2')}>
                  <span className="mb-0.5 block text-[12px] text-ink-2">{f.label}</span>
                  <input className="input" value={sender[f.key]} placeholder={f.hint} maxLength={120} onChange={(e) => editSender(f.key, e.target.value)} />
                </label>
              ))}
            </div>
            <p className="mt-1.5 text-[12px] text-ink-3">Addresses in your own country are printed without the country line. Saved for next time, encrypted like your address book.</p>
          </Field>

          <details className="group rounded-lg border border-line bg-white px-3 py-2">
            <summary className="cursor-pointer select-none text-[13px] font-medium text-ink-2">Printer adjustments</summary>
            <div className="mt-3 space-y-3 pb-1">
              {isEnv && (
                <label className="block">
                  <span className="label">Page</span>
                  <select className="input" value={options.turn} onChange={(e) => update({ turn: e.target.value as MailingOptions['turn'] })}>
                    <option value="none">Landscape, like the envelope (most printers)</option>
                    <option value="down">Portrait, address reading down the page</option>
                    <option value="up">Portrait, address reading up the page</option>
                  </select>
                  <span className="mt-1 block text-[12px] text-ink-3">For printers that take envelopes short edge first. Check your printer's guide for which way round to load them.</span>
                </label>
              )}
              <div>
                <span className="label">Move everything</span>
                <div className="grid grid-cols-2 gap-2">
                  <LengthInput label="Right" units={units} value={options.offsetX} min={-MAX_OFFSET_IN} max={MAX_OFFSET_IN} onChange={(offsetX) => update({ offsetX })} />
                  <LengthInput label="Down" units={units} value={options.offsetY} min={-MAX_OFFSET_IN} max={MAX_OFFSET_IN} onChange={(offsetY) => update({ offsetY })} />
                </div>
                <span className="mt-1 block text-[12px] text-ink-3">If your printer prints a little off, nudge it here. Use a minus to move left or up.</span>
              </div>
              {!isEnv && <Toggle checked={options.outlines} onChange={(outlines) => update({ outlines })} label="Draw the label outlines" hint="For a test print on plain paper: hold it against a label sheet to check the alignment." />}
            </div>
          </details>
        </aside>

        <main className="flex min-w-0 flex-1 flex-col bg-paper-2/50">
          <Preview html={mailingPageHtml(layout, page, { preview: true })} css={css} pageW={layout.pageW} pageH={layout.pageH} empty={layout.addresses ? null : emptyText(options.kind, senderReady)} />
          <div className="flex flex-wrap items-center justify-center gap-3 border-t border-line bg-white/70 px-4 py-2.5 text-[13px] text-ink-2">
            {pages > 1 && (
              <div className="flex items-center gap-1">
                <button className="icon-btn" onClick={() => setPageNo(Math.max(0, page - 1))} disabled={page === 0} aria-label="Previous page">
                  <ChevronLeft size={18} />
                </button>
                <span className="min-w-[110px] text-center tabular-nums">
                  {isEnv ? 'Envelope' : 'Sheet'} {page + 1} of {pages.toLocaleString()}
                </span>
                <button className="icon-btn" onClick={() => setPageNo(Math.min(pages - 1, page + 1))} disabled={page >= pages - 1} aria-label="Next page">
                  <ChevronRight size={18} />
                </button>
              </div>
            )}
            <span className="flex items-center gap-1.5 text-[12px] text-ink-3">
              <Info size={13} /> Print the PDF at 100% (“Actual size”), not “Fit to page”.
              {isEnv && options.returnAddress && !senderReady && ' Your return address is still empty.'}
            </span>
          </div>
        </main>
      </div>
    </Shell>
  );
}

/** Matching a card: its fonts and colours, and the envelope its size fits. */
function withCard(o: MailingOptions, card: ProjectSummary, units: LengthUnit): MailingOptions {
  const metric = CARD_SIZES.find((s) => s.id === card.format.sizeId)?.metric ?? units === 'mm';
  const env = envelopeForCard(card.format.widthIn, card.format.heightIn, metric);
  return { ...o, style: 'card', projectId: card.id, ...(env ? { envelope: env.id } : {}) };
}

function emptyText(kind: MailingKind, senderReady: boolean) {
  if (kind === 'return-labels') return senderReady ? 'Nothing to print.' : 'Fill in your return address on the left to print return labels.';
  return 'None of these entries has a street and town yet. Add them in the address book first.';
}

function Shell({ title, subtitle, action, onClose, children }: { title: string; subtitle?: string; action?: ReactNode; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => e.key === 'Escape' && !document.querySelector('[role=dialog]') && onClose();
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-40 flex flex-col bg-paper fade-in">
      <header className="flex items-center gap-3 border-b border-line bg-paper/95 px-6 py-3.5">
        <button className="icon-btn" onClick={onClose} aria-label="Back to the address book" title="Back to the address book" autoFocus>
          <ArrowLeft size={18} />
        </button>
        <Mail size={22} className="text-brand" />
        <div className="min-w-0">
          <h1 className="font-display text-[24px] leading-none text-brand">{title}</h1>
          {subtitle && <p className="mt-1 truncate text-[13px] text-ink-3">{subtitle}</p>}
        </div>
        <div className="flex-1" />
        {action}
      </header>
      {children}
    </div>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <section>
      <h3 className="panel-title mb-2">{label}</h3>
      {children}
    </section>
  );
}

/** One page of the print, scaled to the space available, with its text fitted like the PDF's. */
function Preview({ html, css, pageW, pageH, empty }: { html: string; css: string; pageW: number; pageH: number; empty: string | null }) {
  const boxRef = useRef<HTMLDivElement>(null);
  const pageRef = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ w: 800, h: 600 });
  const [over, setOver] = useState(0);
  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setBox({ w: e.contentRect.width, h: e.contentRect.height }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  useLayoutEffect(() => {
    const el = pageRef.current;
    if (!el) return;
    let alive = true;
    const fit = () => alive && setOver(fitMailingBlocks(el));
    fit();
    void document.fonts?.ready.then(fit);
    document.fonts?.addEventListener?.('loadingdone', fit);
    return () => {
      alive = false;
      document.fonts?.removeEventListener?.('loadingdone', fit);
    };
  }, [html, css]);
  const [w, h] = [pageW * PX_PER_IN, pageH * PX_PER_IN];
  const scale = Math.max(0.1, Math.min(1.6, (box.w - 48) / w, (box.h - 48) / h));
  return (
    <div ref={boxRef} className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden p-6">
      <style>{css}</style>
      <div className="relative shrink-0 rounded-[3px] bg-white shadow-card ring-1 ring-black/5" style={{ width: w * scale, height: h * scale }}>
        <div ref={pageRef} style={{ width: w, height: h, transform: `scale(${scale})`, transformOrigin: '0 0' }} dangerouslySetInnerHTML={{ __html: html }} />
        {empty && <div className="absolute inset-0 flex items-center justify-center p-6 text-center text-[13px] text-ink-3">{empty}</div>}
      </div>
      {over > 0 && (
        <div className="absolute bottom-3 left-1/2 -translate-x-1/2 rounded-lg bg-bad-soft px-3 py-1.5 text-[12px] text-bad">
          {plural(over, 'address on this page is', 'addresses on this page are')} too long to fit and will be cut off.
        </div>
      )}
    </div>
  );
}

function SheetSelect({ value, prefer, onChange }: { value: string; prefer: LabelSheet['use']; onChange: (id: string) => void }) {
  const groups: Array<{ label: string; list: LabelSheet[] }> = [];
  const uses: LabelSheet['use'][] = prefer === 'address' ? ['address', 'return'] : ['return', 'address'];
  for (const use of uses)
    for (const paper of ['letter', 'a4'] as const) {
      const list = LABEL_SHEETS.filter((s) => s.use === use && s.paper === paper);
      if (list.length) groups.push({ label: `${PAPER_SIZES[paper].name} · ${use === 'address' ? 'address labels' : 'small return labels'}`, list });
    }
  return (
    <select className="input" value={value} onChange={(e) => onChange(e.target.value)}>
      {groups.map((g) => (
        <optgroup key={g.label} label={g.label}>
          {g.list.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name} — {s.size}, {s.cols * s.rows} per sheet
            </option>
          ))}
        </optgroup>
      ))}
    </select>
  );
}

/** A small picture of the sheet: click the label to start at. */
function SheetPicker({ sheet, skip, onChange }: { sheet: LabelSheet; skip: number; onChange: (skip: number) => void }) {
  const paper = PAPER_SIZES[sheet.paper];
  const W = 120;
  const k = W / paper.w;
  return (
    <div className="relative shrink-0 rounded-[2px] border border-line bg-white shadow-sm" style={{ width: W, height: paper.h * k }} role="group" aria-label="Start at label">
      {labelPositions(sheet).map((s, i) => (
        <button
          key={i}
          type="button"
          title={`Start at label ${i + 1}`}
          aria-label={`Start at label ${i + 1}`}
          onClick={() => onChange(i)}
          className={clsx('absolute rounded-[1px] border transition', i < skip ? 'border-line bg-paper-3' : i === skip ? 'border-brand bg-brand/40' : 'border-line-2 bg-white hover:border-brand hover:bg-brand/10')}
          style={{ left: s.x * k, top: s.y * k, width: s.w * k, height: s.h * k }}
        />
      ))}
    </div>
  );
}

/** A length typed in the person's units (inches or mm), kept in inches. */
function LengthInput({ label, value, min, max, units, onChange }: { label: string; value: number; min: number; max: number; units: LengthUnit; onChange: (inches: number) => void }) {
  const shown = units === 'mm' ? Math.round(toUnit(value, 'mm') * 10) / 10 : Math.round(value * 1000) / 1000;
  const [text, setText] = useState(String(shown));
  useEffect(() => setText(String(shown)), [shown]);
  return (
    <label className="block">
      <span className="mb-0.5 block text-[12px] text-ink-2">{label}</span>
      <span className="relative block">
        <input
          className="input pr-9"
          inputMode="decimal"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            const v = parseFloat(e.target.value.replace(',', '.'));
            if (Number.isFinite(v)) onChange(Math.min(max, Math.max(min, fromUnit(v, units))));
          }}
          onBlur={() => setText(String(shown))}
        />
        <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[12px] text-ink-3">{units === 'mm' ? 'mm' : 'in'}</span>
      </span>
    </label>
  );
}
