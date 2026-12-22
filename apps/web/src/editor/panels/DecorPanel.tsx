import { useMemo, useRef, useState } from 'react';
import clsx from 'clsx';
import { Circle, Minus, PenTool, QrCode, Save, Search, Square, Trash2, Undo2, Upload } from 'lucide-react';
import {
  BUILTIN_ORNAMENTS,
  getOccasion,
  isSafeSvgPath,
  normalizeSignatureStrokes,
  ornamentsForOccasion,
  resolveColor,
  SIGNATURE_VIEWBOX_W,
  smoothStrokeToSvgPath,
  uid,
  validateQrUrl,
  type OrnamentDef,
  type OrnamentKind,
  type QrCodeElement,
  type SavedSignature,
  type ScrimElement,
  type ShapeElement,
  type SignatureElement,
  type StrokePoint,
} from '@homecard/shared';
import { Section, Slider } from '@/components/ui';
import { addElement, addOrnament, addSticker } from '@/lib/actions';
import { upload } from '@/lib/api';
import { useAssets } from '@/lib/assets';
import { useProject } from '@/store/editor';
import { useSession } from '@/store/session';
import { useUi } from '@/store/ui';

const KIND_LABEL: Record<OrnamentKind, string> = {
  ornament: 'Ornaments',
  divider: 'Dividers',
  corner: 'Corners',
  frame: 'Frames & borders',
  scatter: 'Scatters',
};

/** Ornaments, stickers, shapes and shades — built-ins plus everything in /data/styles. */
export function DecorPanel() {
  const project = useProject();
  const packs = useAssets((s) => s.packs);
  const [q, setQ] = useState('');
  const [kind, setKind] = useState<'suggested' | OrnamentKind | 'stickers' | 'shapes' | 'qr' | 'signature'>('suggested');
  const [qrUrl, setQrUrl] = useState('');
  const [qrCaption, setQrCaption] = useState('Scan to RSVP');
  const [qrError, setQrError] = useState('');
  const aspects = useRef(new Map<string, number>());

  const packOrnaments = useMemo(() => packs.flatMap((p) => p.ornaments.map((o) => ({ ...o, pack: p.name, packOccasions: p.occasions }))), [packs]);
  const packStickers = useMemo(() => packs.flatMap((p) => p.stickers.map((o) => ({ ...o, pack: p.name }))), [packs]);
  if (!project) return null;
  const occ = getOccasion(project.occasionId);
  const theme = project.theme;
  const needle = q.trim().toLowerCase();
  const match = (name: string, tags: string[]) => !needle || name.toLowerCase().includes(needle) || tags.some((t) => t.includes(needle));

  const builtins: OrnamentDef[] =
    kind === 'suggested' ? ornamentsForOccasion(project.occasionId) : kind === 'stickers' || kind === 'shapes' || kind === 'qr' || kind === 'signature' ? [] : BUILTIN_ORNAMENTS.filter((o) => o.kind === kind);
  const shownBuiltins = builtins.filter((o) => match(o.name, o.tags));
  // "Suggested" only shows pack artwork from packs made for this occasion (or for every occasion);
  // a search or a kind chip looks through everything.
  const forOccasion = (o: { packOccasions: string[] }) => !o.packOccasions.length || o.packOccasions.includes(project.occasionId);
  const shownPackOrn =
    kind === 'stickers' || kind === 'shapes' || kind === 'qr' || kind === 'signature'
      ? []
      : packOrnaments.filter((o) => (kind === 'suggested' ? needle || forOccasion(o) : o.kind === kind) && match(o.name, o.tags));
  const shownStickers = kind === 'stickers' || (kind === 'suggested' && needle) ? packStickers.filter((s) => match(s.name, s.tags)) : [];

  const onUpload = async (files: File[], target: 'ornaments' | 'stickers') => {
    try {
      const r = await upload<{ saved: string[]; rejected: string[] }>(`/api/styles/upload?kind=${target}`, files);
      await useAssets.getState().loadStyles();
      useUi.getState().toast(r.saved.length ? `Added ${r.saved.length} file${r.saved.length > 1 ? 's' : ''} to My Uploads.` : 'Nothing was added.', r.saved.length ? 'ok' : 'error');
      if (r.rejected.length) useUi.getState().toast(`Not added: ${r.rejected.join(', ')}`, 'error');
    } catch (err: any) {
      useUi.getState().toast(err.message, 'error');
    }
  };

  const addShape = (shape: ShapeElement['shape']) => {
    const W = project.format.widthIn, H = project.format.heightIn;
    const w = shape === 'line' ? W * 0.5 : 1.6, h = shape === 'line' ? 0.04 : shape === 'ellipse' ? 1.6 : 1.1;
    addElement({
      id: uid('el'), type: 'shape', shape, x: W / 2 - w / 2, y: H / 2 - h / 2, w, h, rotation: 0, opacity: 1,
      fill: shape === 'line' ? '@accent' : '@surface', stroke: null, radius: shape === 'rect' ? 0.08 : 0,
    });
  };
  const addScrim = (direction: ScrimElement['direction']) => {
    const W = project.format.widthIn, H = project.format.heightIn, b = project.format.bleedIn;
    const full = direction === 'radial' || direction === 'solid';
    const h = full ? H + 2 * b : H * 0.45 + b;
    addElement({
      id: uid('el'), type: 'scrim', direction, x: -b, y: direction === 'to-top' ? H - h + b : -b, w: W + 2 * b, h, rotation: 0, opacity: 1,
      color: '@scrim', strength: direction === 'solid' ? 0.25 : 0.55, extent: direction === 'solid' ? 1 : 0.15,
    });
  };
  const addQr = () => {
    const check = validateQrUrl(qrUrl);
    if (!check.ok) {
      setQrError(check.reason);
      return;
    }
    setQrError('');
    const W = project.format.widthIn, H = project.format.heightIn;
    const size = Math.min(1.15, Math.max(0.85, Math.min(W, H) * 0.24));
    const cap = qrCaption.trim();
    const h = cap ? Math.round((size + 0.18) * 1000) / 1000 : Math.round(size * 1000) / 1000;
    const w = Math.round(size * 1000) / 1000;
    const el: QrCodeElement = {
      id: uid('el'),
      type: 'qr',
      x: Math.round((W / 2 - w / 2) * 1000) / 1000,
      y: Math.round((H / 2 - h / 2) * 1000) / 1000,
      w,
      h,
      rotation: 0,
      opacity: 1,
      url: check.url,
      caption: cap || undefined,
      fg: '#111111',
      bg: '#ffffff',
      ecc: 'M',
      quietZone: true,
    };
    addElement(el);
    setQrUrl('');
  };

  return (
    <>
      <div className="sticky top-0 z-10 space-y-2 border-b border-line bg-paper px-4 py-2.5">
        <div className="relative">
          <Search size={14} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-3" />
          <input className="input pl-8" placeholder="Search snowflake, heart, gold…" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <div className="flex flex-wrap gap-1">
          <button className={clsx('chip', kind === 'suggested' && 'chip-on')} onClick={() => setKind('suggested')}>
            For {occ.name}
          </button>
          {(Object.keys(KIND_LABEL) as OrnamentKind[]).map((k) => (
            <button key={k} className={clsx('chip', kind === k && 'chip-on')} onClick={() => setKind(k)}>
              {KIND_LABEL[k]}
            </button>
          ))}
          <button className={clsx('chip', kind === 'stickers' && 'chip-on')} onClick={() => setKind('stickers')}>
            Stickers
          </button>
          <button className={clsx('chip', kind === 'shapes' && 'chip-on')} onClick={() => setKind('shapes')}>
            Shapes & shades
          </button>
          <button className={clsx('chip', kind === 'qr' && 'chip-on')} onClick={() => setKind('qr')}>
            QR code
          </button>
          <button className={clsx('chip', kind === 'signature' && 'chip-on')} onClick={() => setKind('signature')}>
            Signature
          </button>
        </div>
      </div>

      {kind !== 'stickers' && kind !== 'shapes' && kind !== 'qr' && kind !== 'signature' && (
        <Section title={kind === 'suggested' ? `Suggested for ${occ.name}` : KIND_LABEL[kind]}>
          {!shownBuiltins.length && !shownPackOrn.length && <p className="text-xs text-ink-3">Nothing matches “{q}”.</p>}
          <div className="grid grid-cols-4 gap-1.5">
            {shownBuiltins.map((o) => (
              <button
                key={o.id}
                title={`${o.name} — click to add (recolours with your palette)`}
                onClick={() => addOrnament(`builtin:${o.id}`)}
                className="flex aspect-square items-center justify-center rounded-lg border border-line p-2 transition hover:border-brand"
                style={{ background: theme.colors.background }}
              >
                <span
                  className="block h-full w-full"
                  style={{ color: theme.colors.accent, ['--hc-orn2' as any]: theme.colors.accent2 }}
                  dangerouslySetInnerHTML={{ __html: o.svg }}
                />
              </button>
            ))}
            {shownPackOrn.map((o) => (
              <button
                key={o.asset}
                title={`${o.name} — ${o.pack}`}
                onClick={() => addOrnament(o.asset, { aspect: aspects.current.get(o.asset) ?? 1, stretch: o.stretch })}
                className="flex aspect-square items-center justify-center rounded-lg border border-line p-2 transition hover:border-brand"
                style={{ background: theme.colors.background }}
              >
                <img
                  src={o.url}
                  alt=""
                  loading="lazy"
                  className="max-h-full max-w-full"
                  onLoad={(e) => {
                    const i = e.currentTarget;
                    if (i.naturalWidth && i.naturalHeight) aspects.current.set(o.asset, i.naturalWidth / i.naturalHeight);
                  }}
                />
              </button>
            ))}
          </div>
        </Section>
      )}

      {(kind === 'stickers' || shownStickers.length > 0) && (
        <Section title="Stickers">
          {!packStickers.length && <p className="mb-2 text-xs text-ink-3">Stickers are PNG or SVG images from your style packs. Upload your own below.</p>}
          <div className="grid grid-cols-3 gap-1.5">
            {shownStickers.map((s) => (
              <button key={s.asset} title={`${s.name} — ${s.pack}`} onClick={() => addSticker(s.asset, aspects.current.get(s.asset) ?? 1)} className="checker flex aspect-square items-center justify-center rounded-lg border border-line p-1.5 hover:border-brand">
                <img
                  src={s.url}
                  alt=""
                  loading="lazy"
                  className="max-h-full max-w-full"
                  onLoad={(e) => {
                    const i = e.currentTarget;
                    if (i.naturalWidth && i.naturalHeight) aspects.current.set(s.asset, i.naturalWidth / i.naturalHeight);
                  }}
                />
              </button>
            ))}
          </div>
        </Section>
      )}

      {kind === 'shapes' && (
        <>
          <Section title="Shapes">
            <div className="grid grid-cols-3 gap-1.5">
              <ShapeBtn label="Panel" onClick={() => addShape('rect')} icon={<Square size={20} />} />
              <ShapeBtn label="Circle" onClick={() => addShape('ellipse')} icon={<Circle size={20} />} />
              <ShapeBtn label="Line" onClick={() => addShape('line')} icon={<Minus size={20} />} />
            </div>
          </Section>
          <Section title="Shades (make text readable on photos)">
            <div className="grid grid-cols-2 gap-1.5">
              {(
                [
                  ['to-top', 'Bottom fade'],
                  ['to-bottom', 'Top fade'],
                  ['radial', 'Soft spotlight'],
                  ['solid', 'Even tint'],
                ] as Array<[ScrimElement['direction'], string]>
              ).map(([d, label]) => (
                <button key={d} onClick={() => addScrim(d)} className="flex items-center gap-2 rounded-lg border border-line bg-white p-2 text-left text-xs hover:border-brand">
                  <span
                    className="h-8 w-8 shrink-0 rounded"
                    style={{
                      background:
                        d === 'radial'
                          ? `radial-gradient(circle, transparent 30%, ${resolveColor('@scrim', theme)} 100%)`
                          : d === 'solid'
                            ? resolveColor('@scrim', theme)
                            : `linear-gradient(${d === 'to-top' ? 'to top' : 'to bottom'}, ${resolveColor('@scrim', theme)}, transparent)`,
                      opacity: 0.7,
                    }}
                  />
                  {label}
                </button>
              ))}
            </div>
          </Section>
        </>
      )}

      {kind === 'qr' && (
        <Section title="QR code for RSVP or event link">
          <div className="space-y-2.5">
            <p className="text-xs text-ink-3">
              Adds a crisp vector QR code for a public web link (RSVP page, wedding site, gift registry). Prints sharp at 300 DPI.
            </p>
            <div>
              <div className="label">Link (https://…)</div>
              <input
                className="input"
                type="url"
                placeholder="https://example.com/rsvp"
                value={qrUrl}
                onChange={(e) => {
                  setQrUrl(e.target.value);
                  if (qrError) setQrError('');
                }}
                onKeyDown={(e) => e.key === 'Enter' && addQr()}
                spellCheck={false}
              />
            </div>
            <div>
              <div className="label">Caption (optional)</div>
              <input
                className="input"
                placeholder="Scan to RSVP"
                value={qrCaption}
                onChange={(e) => setQrCaption(e.target.value)}
                maxLength={40}
              />
            </div>
            {qrError && <div className="rounded-lg bg-bad-soft px-2.5 py-1.5 text-xs text-bad">{qrError}</div>}
            <button className="btn btn-primary w-full" onClick={addQr}>
              <QrCode size={14} /> Add QR code
            </button>
          </div>
        </Section>
      )}

      {kind === 'signature' && <SignaturePadSection />}

      <Section title="Your own artwork">
        <div className="grid grid-cols-2 gap-1.5">
          <UploadBtn label="Upload SVG ornament" accept=".svg,image/svg+xml" onFiles={(f) => onUpload(f, 'ornaments')} />
          <UploadBtn label="Upload PNG sticker" accept=".png,.svg,.webp,image/png,image/webp" onFiles={(f) => onUpload(f, 'stickers')} />
        </div>
        <p className="mt-2 text-xs text-ink-3">Uploads land in /data/styles/_uploads. SVGs are sanitized and recolour with your palette; PNG stickers keep their colours.</p>
      </Section>
    </>
  );
}

function ShapeBtn({ label, icon, onClick }: { label: string; icon: React.ReactNode; onClick: () => void }) {
  return (
    <button onClick={onClick} className="flex flex-col items-center gap-1 rounded-lg border border-line bg-white py-3 text-xs text-ink-2 hover:border-brand">
      {icon}
      {label}
    </button>
  );
}

function UploadBtn({ label, accept, onFiles }: { label: string; accept: string; onFiles: (f: File[]) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <>
      <button className="btn btn-sm" onClick={() => ref.current?.click()}>
        <Upload size={13} /> {label}
      </button>
      <input
        ref={ref}
        type="file"
        multiple
        accept={accept}
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length) onFiles(Array.from(e.target.files));
          e.target.value = '';
        }}
      />
    </>
  );
}

/* ---------------- Signature / Freehand Vector Ink (#20) ---------------- */

const PAD_W = 300;
const PAD_H = 120;
const EMPTY_SIGNATURES: SavedSignature[] = [];

function SignaturePadSection() {
  const project = useProject()!;
  const savedSignatures = useSession((s) => s.user?.prefs.savedSignatures ?? EMPTY_SIGNATURES);
  const savePrefs = useSession((s) => s.savePrefs);
  const [strokes, setStrokes] = useState<StrokePoint[][]>([]);
  const [activeStroke, setActiveStroke] = useState<StrokePoint[] | null>(null);
  const [strokeWidthPt, setStrokeWidthPt] = useState(2);
  const [sigName, setSigName] = useState('');
  const [saving, setSaving] = useState(false);
  const padRef = useRef<SVGSVGElement>(null);
  const pointerIdRef = useRef<number | null>(null);
  const inkColor = resolveColor('@ink', project.theme, '#1b1a18');

  const toPadPoint = (e: React.PointerEvent<SVGSVGElement>): StrokePoint | null => {
    const svg = padRef.current;
    if (!svg) return null;
    const rect = svg.getBoundingClientRect();
    if (!rect.width || !rect.height) return null;
    return {
      x: Math.max(0, Math.min(PAD_W, ((e.clientX - rect.left) / rect.width) * PAD_W)),
      y: Math.max(0, Math.min(PAD_H, ((e.clientY - rect.top) / rect.height) * PAD_H)),
    };
  };

  const onPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const pt = toPadPoint(e);
    if (!pt) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    pointerIdRef.current = e.pointerId;
    setActiveStroke([pt]);
  };

  const onPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (pointerIdRef.current !== e.pointerId) return;
    const pt = toPadPoint(e);
    if (!pt) return;
    setActiveStroke((cur) => (cur ? [...cur, pt] : [pt]));
  };

  const finishStroke = (e: React.PointerEvent<SVGSVGElement>) => {
    if (pointerIdRef.current !== e.pointerId) return;
    pointerIdRef.current = null;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      /* already released */
    }
    setActiveStroke((cur) => {
      if (cur && cur.length) setStrokes((prev) => [...prev, cur]);
      return null;
    });
  };

  const placeSignature = (sig: { paths: string[]; aspectRatio: number; strokeWidthPt: number; label?: string }) => {
    const W = project.format.widthIn;
    const H = project.format.heightIn;
    const ar = Math.max(0.4, Math.min(8, sig.aspectRatio || 2.5));
    let w = Math.min(2.2, W * 0.45);
    let h = w / ar;
    if (h > H * 0.35) {
      h = H * 0.35;
      w = h * ar;
    }
    w = Math.round(Math.max(0.4, w) * 1000) / 1000;
    h = Math.round(Math.max(0.2, h) * 1000) / 1000;
    const el: SignatureElement = {
      id: uid('el'),
      type: 'signature',
      x: Math.round((W / 2 - w / 2) * 1000) / 1000,
      y: Math.round(Math.min(H - h - 0.35, H * 0.68) * 1000) / 1000,
      w,
      h,
      rotation: 0,
      opacity: 1,
      paths: sig.paths,
      aspectRatio: ar,
      strokeWidthPt: sig.strokeWidthPt,
      color: '@ink',
      fill: 'color',
      label: sig.label,
    };
    addElement(el);
  };

  const addDrawnToCard = () => {
    const norm = normalizeSignatureStrokes(strokes);
    if (!norm) return;
    placeSignature({ ...norm, strokeWidthPt, label: sigName.trim() || undefined });
    setStrokes([]);
    setActiveStroke(null);
  };

  const saveToPrefs = async () => {
    const name = sigName.trim();
    if (!name) {
      useUi.getState().toast('Give this signature a name first (e.g. “Mom” or “Dad”).', 'error');
      return;
    }
    const norm = normalizeSignatureStrokes(strokes);
    if (!norm) return;
    const next: SavedSignature = {
      id: uid('sig'),
      name,
      paths: norm.paths,
      aspectRatio: norm.aspectRatio,
      strokeWidthPt,
      createdAt: new Date().toISOString(),
    };
    setSaving(true);
    try {
      await savePrefs({ savedSignatures: [next, ...savedSignatures].slice(0, 24) });
      setSigName('');
      useUi.getState().toast(`Saved “${name}” to your signatures.`, 'ok');
    } catch (err: any) {
      useUi.getState().toast(err.message, 'error');
    } finally {
      setSaving(false);
    }
  };

  const deleteSaved = async (sig: SavedSignature) => {
    try {
      await savePrefs({ savedSignatures: savedSignatures.filter((s) => s.id !== sig.id) });
      useUi.getState().toast(`Removed “${sig.name}”.`, 'info');
    } catch (err: any) {
      useUi.getState().toast(err.message, 'error');
    }
  };

  const livePaths = useMemo(() => {
    const all = activeStroke ? [...strokes, activeStroke] : strokes;
    return all.map((s) => smoothStrokeToSvgPath(s)).filter(Boolean);
  }, [strokes, activeStroke]);

  const hasInk = strokes.length > 0;

  return (
    <>
      <Section title="Handwritten signature">
        <div className="space-y-2.5">
          <p className="text-xs text-ink-3">
            Draw with mouse, touch, or stylus. Stored as crisp vector SVG ink that prints sharp at 300 DPI and supports metallic foil.
          </p>
          <div className="relative overflow-hidden rounded-xl border border-line bg-white shadow-xs">
            <svg
              ref={padRef}
              viewBox={`0 0 ${PAD_W} ${PAD_H}`}
              className="block h-32 w-full cursor-crosshair select-none touch-none"
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={finishStroke}
              onPointerCancel={finishStroke}
            >
              {/* Subtle baseline guide */}
              <line x1={16} y1={PAD_H * 0.76} x2={PAD_W - 16} y2={PAD_H * 0.76} stroke="#e6dfd3" strokeDasharray="3 3" strokeWidth={1} />
              {livePaths.map((d, i) => (
                <path
                  key={i}
                  d={d}
                  fill="none"
                  stroke={inkColor}
                  strokeWidth={Math.max(1.2, strokeWidthPt * 1.4)}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              ))}
            </svg>
            {!livePaths.length && (
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-xs text-ink-3/80">
                Sign here…
              </div>
            )}
          </div>

          <Slider label="Pen thickness" min={0.8} max={5} step={0.2} value={strokeWidthPt} format={(v) => `${v.toFixed(1)} pt`} onChange={setStrokeWidthPt} />

          <div className="flex gap-1.5">
            <button
              type="button"
              className="btn btn-sm flex-1"
              disabled={!hasInk}
              onClick={() => setStrokes((prev) => prev.slice(0, -1))}
            >
              <Undo2 size={13} /> Undo stroke
            </button>
            <button
              type="button"
              className="btn btn-sm flex-1"
              disabled={!hasInk}
              onClick={() => {
                setStrokes([]);
                setActiveStroke(null);
              }}
            >
              Clear
            </button>
          </div>

          <button type="button" className="btn btn-primary w-full" disabled={!hasInk} onClick={addDrawnToCard}>
            <PenTool size={14} /> Add to card
          </button>

          <div className="flex gap-1.5 border-t border-line pt-2.5">
            <input
              className="input flex-1 text-[12px]"
              placeholder="Save as… (e.g. Mom, Dad)"
              value={sigName}
              onChange={(e) => setSigName(e.target.value)}
              maxLength={40}
              onKeyDown={(e) => e.key === 'Enter' && hasInk && !saving && void saveToPrefs()}
            />
            <button type="button" className="btn btn-sm shrink-0" disabled={!hasInk || !sigName.trim() || saving} onClick={() => void saveToPrefs()}>
              <Save size={13} /> Save
            </button>
          </div>
        </div>
      </Section>

      {savedSignatures.length > 0 && (
        <Section title={`My saved signatures (${savedSignatures.length})`}>
          <div className="space-y-1.5">
            {savedSignatures.map((sig) => {
              const vbH = Math.max(125, Math.round(SIGNATURE_VIEWBOX_W / Math.max(0.4, sig.aspectRatio || 2.5)));
              const safe = sig.paths.filter(isSafeSvgPath);
              return (
                <div key={sig.id} className="group flex items-center gap-2 rounded-lg border border-line bg-white p-2 hover:border-brand">
                  <button
                    type="button"
                    className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                    title={`Add “${sig.name}” to this card`}
                    onClick={() => placeSignature({ paths: sig.paths, aspectRatio: sig.aspectRatio, strokeWidthPt: sig.strokeWidthPt, label: sig.name })}
                  >
                    <svg
                      viewBox={`0 0 ${SIGNATURE_VIEWBOX_W} ${vbH}`}
                      className="h-8 w-20 shrink-0 rounded bg-paper-2/60 p-1"
                      preserveAspectRatio="xMidYMid meet"
                    >
                      {safe.map((d, i) => (
                        <path key={i} d={d} fill="none" stroke={inkColor} strokeWidth={24} strokeLinecap="round" strokeLinejoin="round" />
                      ))}
                    </svg>
                    <span className="truncate text-xs font-medium text-ink">{sig.name}</span>
                  </button>
                  <button
                    type="button"
                    className="icon-btn h-6 w-6 opacity-0 hover:!text-bad group-hover:opacity-100 focus:opacity-100"
                    title={`Delete saved signature “${sig.name}”`}
                    onClick={() => void deleteSaved(sig)}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              );
            })}
          </div>
        </Section>
      )}
    </>
  );
}
