import { useCallback, useEffect, useMemo, useState } from 'react';
import clsx from 'clsx';
import { ArrowUpDown, CalendarDays, Check, ChevronLeft, Folder, Heart, Images, Layers, Search, Settings2, Sparkles, Star, Upload, Users, X } from 'lucide-react';
import {
  ALBUM_SORTS,
  getOccasion,
  nameMatches,
  prepareCardSurfaceSnapshot,
  sortAlbums,
  SURFACE_INFO,
  surfacePhotosBounds,
  type AlbumSort,
  type CardProject,
  type CardSnapshotMode,
  type ImmichAlbum,
  type ImmichPerson,
  type ImmichStatus,
  type LibraryListing,
  type PhotoItem,
  type PhotoPage,
  type ProjectSummary,
  type SurfaceId,
  type TimelineBucket,
} from '@homecard/shared';
import { MiniCard, OccasionGlyph } from '@/components/MiniCard';
import { Dropzone, Empty, Modal, Segmented, Spinner } from '@/components/ui';
import { addPhotosAndFill, addToTray, placeIntoFrame, resolvePhotos } from '@/lib/actions';
import { api, enc, onServerEvent, upload } from '@/lib/api';
import { thumbUrl } from '@/lib/image';
import { useMeasure } from '@/lib/units';
import { useEditor, useProject } from '@/store/editor';
import { usePickerPrefs } from '@/store/pickerPrefs';
import { useUi, type PickerSource } from '@/store/ui';

type Source = PickerSource;
type ImmichView =
  | { kind: 'home' }
  | { kind: 'album'; album: ImmichAlbum }
  | { kind: 'person'; person: ImmichPerson }
  | { kind: 'favorites' }
  | { kind: 'year'; year: string }
  | { kind: 'search'; query: string };

export function PhotoPicker() {
  const picker = useUi((s) => s.picker);
  const close = useCallback(() => useUi.setState({ picker: null }), []);
  const [source, setSource] = useState<Source>('immich');
  const [immich, setImmich] = useState<ImmichStatus | null>(null);
  const [selected, setSelected] = useState<Map<string, PhotoItem>>(new Map());
  const [cardChoice, setCardChoice] = useState<{ projectId: string; name: string; surface: SurfaceId; mode: CardSnapshotMode; valid: boolean } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!picker) return;
    setSelected(new Map());
    setCardChoice(null);
    if (picker.source) setSource(picker.source);
    api
      .get<ImmichStatus>('/api/immich/status')
      .then((s) => {
        setImmich(s);
        if (!s.configured && !picker.source) setSource((cur) => (cur === 'immich' ? 'library' : cur));
      })
      .catch(() => setImmich({ ok: false, configured: false }));
  }, [picker]);

  const multiple = picker?.multiple ?? true;
  const toggle = (item: PhotoItem) => {
    setSelected((prev) => {
      const next = new Map(multiple ? prev : []);
      if (prev.has(item.ref)) next.delete(item.ref);
      else next.set(item.ref, item);
      return next;
    });
  };

  const confirm = async (items: PhotoItem[] = [...selected.values()]) => {
    if (!items.length || !picker) return;
    setBusy(true);
    try {
      const recs = await resolvePhotos(items);
      if (!recs.length) return;
      const ed = useEditor.getState();
      const plural = (n: number) => `${n} photo${n === 1 ? '' : 's'}`;
      if (picker.elementId) {
        placeIntoFrame(ed.surfaceId, picker.elementId, recs[0]);
        addToTray(recs);
        useUi.getState().toast('Photo placed — framed around faces automatically.', 'ok');
      } else {
        const placed = addPhotosAndFill(recs);
        useUi
          .getState()
          .toast(
            placed
              ? `Added ${plural(recs.length)} — ${placed === recs.length ? 'all' : placed} placed in empty frames, framed around faces.`
              : `Added ${plural(recs.length)}. Click one, or drag it onto a frame, to use it.`,
            'ok',
          );
      }
      close();
    } catch (err: any) {
      useUi.getState().toast(err.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  const confirmCard = async () => {
    if (!cardChoice || !cardChoice.valid || !picker) return;
    setBusy(true);
    try {
      const snap = await api.post<{ ref: string; name: string; width: number; height: number }>(
        `/api/projects/${enc(cardChoice.projectId)}/snapshot-image`,
        { surface: cardChoice.surface, mode: cardChoice.mode },
      );
      const recs = await resolvePhotos([{ ref: snap.ref }]);
      if (!recs.length) return;
      const rec = { ...recs[0], name: snap.name };
      const ed = useEditor.getState();
      if (picker.elementId) {
        placeIntoFrame(ed.surfaceId, picker.elementId, rec);
        addToTray([rec]);
        useUi.getState().toast('Card page rendered at 300 DPI and placed in frame.', 'ok');
      } else {
        const placed = addPhotosAndFill([rec]);
        useUi
          .getState()
          .toast(
            placed
              ? 'Card page rendered at 300 DPI and placed in an empty frame.'
              : 'Card page rendered at 300 DPI and added to your photo tray.',
            'ok',
          );
      }
      close();
    } catch (err: any) {
      useUi.getState().toast(err.message, 'error');
    } finally {
      setBusy(false);
    }
  };

  if (!picker) return null;
  const isCardSource = source === 'cards';
  return (
    <Modal
      open
      onClose={close}
      width="max-w-6xl"
      bodyClass="p-0"
      title={picker.elementId ? 'Choose a photo or card page for this frame' : 'Add photos or a past card'}
      subtitle={
        isCardSource
          ? 'Reuse any page from a saved HomeCard — rendered at 300 DPI with all your HomeCard edits and Photo Polish intact.'
          : 'Thumbnails come from your library; the full-resolution original is fetched only when you export.'
      }
      footer={
        <>
          <span className="mr-auto text-[13px] text-ink-3">
            {isCardSource
              ? cardChoice
                ? `${cardChoice.name} · ${SURFACE_INFO[cardChoice.surface].label}`
                : 'Pick a saved card and page to add'
              : selected.size
                ? `${selected.size} selected`
                : multiple
                  ? 'Click photos to select several'
                  : 'Click a photo to choose it'}
          </span>
          <button className="btn" onClick={close}>
            Cancel
          </button>
          {isCardSource ? (
            <button className="btn btn-primary" disabled={!cardChoice?.valid || busy} onClick={confirmCard}>
              {busy ? <Spinner size={14} className="text-white" /> : <Check size={15} />}
              {busy ? 'Rendering 300 DPI…' : picker.elementId ? 'Use card page' : 'Add card page'}
            </button>
          ) : (
            <button className="btn btn-primary" disabled={!selected.size || busy} onClick={() => confirm()}>
              {busy ? <Spinner size={14} className="text-white" /> : <Check size={15} />}
              {picker.elementId ? 'Use photo' : `Add ${selected.size || ''} photo${selected.size === 1 ? '' : 's'}`}
            </button>
          )}
        </>
      }
    >
      <div className="flex h-[70vh] min-h-[420px]">
        <nav className="w-48 shrink-0 space-y-1 border-r border-line bg-paper-2/60 p-3">
          <SourceBtn icon={<Images size={16} />} active={source === 'immich'} onClick={() => setSource('immich')} label="Immich" badge={immich?.configured ? (immich.ok ? 'connected' : 'error') : 'not set up'} />
          <SourceBtn icon={<Folder size={16} />} active={source === 'library'} onClick={() => setSource('library')} label="Photo folder" badge="/data/photos" />
          <SourceBtn icon={<Layers size={16} />} active={source === 'cards'} onClick={() => setSource('cards')} label="Past cards" badge="from your cards" />
          <SourceBtn icon={<Upload size={16} />} active={source === 'upload'} onClick={() => setSource('upload')} label="Upload" badge="from this device" />
        </nav>
        <div className="min-w-0 flex-1">
          {source === 'immich' && <ImmichBrowser status={immich} selected={selected} onToggle={toggle} onPick={(i) => !multiple && confirm([i])} />}
          {source === 'library' && <LibraryBrowser selected={selected} onToggle={toggle} onPick={(i) => !multiple && confirm([i])} />}
          {source === 'cards' && <PastCardsPane onChange={setCardChoice} />}
          {source === 'upload' && <UploadPane onUploaded={(items) => (multiple ? setSelected(new Map(items.map((i) => [i.ref, i]))) : confirm(items.slice(0, 1)))} />}
        </div>
      </div>
    </Modal>
  );
}

function SourceBtn({ icon, label, badge, active, onClick }: { icon: React.ReactNode; label: string; badge: string; active: boolean; onClick: () => void }) {
  return (
    <button onClick={onClick} className={clsx('flex w-full items-start gap-2.5 rounded-lg px-2.5 py-2 text-left transition', active ? 'bg-white shadow-sm' : 'hover:bg-white/60')}>
      <span className={clsx('mt-0.5', active ? 'text-brand' : 'text-ink-3')}>{icon}</span>
      <span>
        <span className="block text-[13px] font-medium">{label}</span>
        <span className="block text-[11px] text-ink-3">{badge}</span>
      </span>
    </button>
  );
}

/* ---------------- Grid ---------------- */

function PhotoGrid({
  items,
  selected,
  onToggle,
  onPick,
  loading,
  onMore,
  hasMore,
}: {
  items: PhotoItem[];
  selected: Map<string, PhotoItem>;
  onToggle: (i: PhotoItem) => void;
  onPick?: (i: PhotoItem) => void;
  loading?: boolean;
  onMore?: () => void;
  hasMore?: boolean;
}) {
  return (
    <div
      className="grid gap-1.5 p-3"
      style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(132px, 1fr))' }}
      onScroll={undefined}
    >
      {items.map((it) => {
        const on = selected.has(it.ref);
        return (
          <button
            key={it.ref}
            onClick={() => onToggle(it)}
            onDoubleClick={() => onPick?.(it)}
            className={clsx('group relative aspect-square overflow-hidden rounded-lg bg-paper-3 transition', on ? 'ring-[3px] ring-brand' : 'hover:brightness-95')}
            title={it.name}
          >
            <img src={it.thumbUrl} alt="" loading="lazy" className="h-full w-full object-cover" />
            {it.favorite && <Heart size={13} className="absolute bottom-1.5 left-1.5 fill-white text-white drop-shadow" />}
            <span className={clsx('absolute right-1.5 top-1.5 flex h-5 w-5 items-center justify-center rounded-full border-2 transition', on ? 'border-brand bg-brand text-white' : 'border-white/90 bg-black/10 opacity-0 group-hover:opacity-100')}>
              {on && <Check size={12} strokeWidth={3} />}
            </span>
          </button>
        );
      })}
      {(loading || hasMore) && (
        <div className="col-span-full flex justify-center py-4">
          {loading ? (
            <Spinner />
          ) : (
            <button className="btn btn-sm" onClick={onMore}>
              Load more
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function usePaged(fetchPage: ((page: string | null) => Promise<PhotoPage>) | null, deps: unknown[]) {
  const [items, setItems] = useState<PhotoItem[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(
    async (page: string | null, reset: boolean) => {
      if (!fetchPage) return;
      setLoading(true);
      setError(null);
      try {
        const r = await fetchPage(page);
        setItems((prev) => (reset ? r.items : [...prev, ...r.items]));
        setNext(r.nextPage);
      } catch (err: any) {
        setError(err.message);
      } finally {
        setLoading(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    deps,
  );
  useEffect(() => {
    setItems([]);
    setNext(null);
    void load(null, true);
  }, [load]);
  return { items, loading, error, hasMore: !!next, more: () => next && load(next, false), reload: () => load(null, true) };
}

/* ---------------- Immich ---------------- */

function ImmichBrowser({ status, selected, onToggle, onPick }: { status: ImmichStatus | null; selected: Map<string, PhotoItem>; onToggle: (i: PhotoItem) => void; onPick: (i: PhotoItem) => void }) {
  const [view, setView] = useState<ImmichView>({ kind: 'home' });
  const [q, setQ] = useState('');
  const [albums, setAlbums] = useState<ImmichAlbum[] | null>(null);
  const [people, setPeople] = useState<ImmichPerson[] | null>(null);
  const [years, setYears] = useState<TimelineBucket[] | null>(null);
  const [tab, setTab] = useState<'albums' | 'people' | 'years'>('albums');
  const [err, setErr] = useState<string | null>(null);

  const prefs = usePickerPrefs((s) => s.prefs);
  useEffect(() => {
    void usePickerPrefs.getState().load();
  }, []);

  // Typing filters albums (and people) by name at once; Enter runs Immich's smart photo search.
  const typed = q.trim();
  const shownAlbums = useMemo(() => {
    if (!albums) return null;
    const matching = typed ? albums.filter((a) => nameMatches(a.name, typed)) : albums;
    const sorted = sortAlbums(matching, prefs.albumSort);
    const fav = new Set(prefs.favoriteAlbums);
    return { favorites: sorted.filter((a) => fav.has(a.id)), rest: sorted.filter((a) => !fav.has(a.id)), total: matching.length };
  }, [albums, typed, prefs]);
  const shownPeople = useMemo(() => (people && typed ? people.filter((p) => p.name && nameMatches(p.name, typed)) : people), [people, typed]);

  useEffect(() => {
    if (!status?.ok) return;
    api.get<ImmichAlbum[]>('/api/immich/albums').then(setAlbums, (e) => setErr(e.message));
    api.get<ImmichPerson[]>('/api/immich/people').then(setPeople, () => setPeople([]));
    api.get<TimelineBucket[]>('/api/immich/timeline').then(setYears, () => setYears([]));
  }, [status?.ok]);

  const fetcher = useMemo(() => {
    switch (view.kind) {
      case 'album':
        return (p: string | null) => api.get<PhotoPage>(`/api/immich/albums/${view.album.id}/assets?page=${p ?? 1}`);
      case 'person':
        return (p: string | null) => api.get<PhotoPage>(`/api/immich/assets?filter=${enc(`person:${view.person.id}`)}&page=${p ?? 1}`);
      case 'favorites':
        return (p: string | null) => api.get<PhotoPage>(`/api/immich/assets?filter=favorites&page=${p ?? 1}`);
      case 'year':
        return (p: string | null) => api.get<PhotoPage>(`/api/immich/assets?filter=${enc(`year:${view.year}`)}&page=${p ?? 1}`);
      case 'search':
        return (p: string | null) => api.post<PhotoPage>('/api/immich/search', { query: view.query, page: Number(p ?? 1) });
      default:
        return null;
    }
  }, [view]);
  const paged = usePaged(fetcher, [fetcher]);

  if (!status) return <div className="flex h-full items-center justify-center"><Spinner /></div>;
  if (!status.configured || !status.ok)
    return (
      <Empty icon={<Images size={36} />} title={status.configured ? 'Can’t reach Immich' : status.url ? 'Link your Immich account' : 'Immich isn’t set up yet'}>
        {status.configured
          ? status.error
          : status.url
            ? 'Link your own Immich account with a read-only API key. Only you can see your library here, and HomeCard can never change or delete anything in it.'
            : (status.error ?? 'An admin needs to add the Immich server address first.')}
        {(status.configured || status.url) && (
          <div className="mt-3">
            <button className="btn btn-primary" onClick={() => useUi.getState().openSettings('immich')}>
              <Settings2 size={15} /> {status.configured ? 'Check Immich connection' : 'Link Immich (read-only)'}
            </button>
          </div>
        )}
      </Empty>
    );

  const header = (
    <div className="sticky top-0 z-10 flex items-center gap-2 border-b border-line bg-paper/95 px-3 py-2 backdrop-blur">
      {view.kind !== 'home' && (
        <button className="btn btn-ghost btn-sm" onClick={() => setView({ kind: 'home' })}>
          <ChevronLeft size={15} /> Back
        </button>
      )}
      <form
        className="relative flex-1"
        onSubmit={(e) => {
          e.preventDefault();
          if (q.trim()) setView({ kind: 'search', query: q.trim() });
        }}
      >
        <Search size={15} className="absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-3" />
        <input
          className="input pl-8 pr-8"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Find an album or person, or press Enter for smart search: “kids in the snow”…"
          aria-label="Search albums, people and photos"
        />
        {q && (
          <button type="button" className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-1 text-ink-3 hover:text-ink" aria-label="Clear search" onClick={() => setQ('')}>
            <X size={14} />
          </button>
        )}
      </form>
      <button className={clsx('chip', view.kind === 'favorites' && 'chip-on')} onClick={() => setView({ kind: 'favorites' })}>
        <Heart size={13} /> Favorites
      </button>
    </div>
  );

  if (view.kind !== 'home') {
    const title =
      view.kind === 'album' ? view.album.name : view.kind === 'person' ? view.person.name || 'Unnamed person' : view.kind === 'favorites' ? 'Favorites' : view.kind === 'year' ? view.year : `“${view.query}”`;
    return (
      <div className="h-full overflow-auto">
        {header}
        <div className="px-4 pt-3 font-display text-lg">{title}</div>
        {view.kind === 'search' && albums && (() => {
          const hits = sortAlbums(albums.filter((a) => nameMatches(a.name, view.query)), prefs.albumSort).slice(0, 12);
          return hits.length ? (
            <div className="flex flex-wrap items-center gap-1.5 px-4 pt-2">
              <span className="text-[12px] text-ink-3">Albums:</span>
              {hits.map((a) => (
                <button key={a.id} className="chip" onClick={() => setView({ kind: 'album', album: a })}>
                  <Images size={13} /> {a.name}
                </button>
              ))}
            </div>
          ) : null;
        })()}
        {paged.error && <div className="m-3 rounded-lg bg-bad-soft p-3 text-[13px] text-bad">{paged.error}</div>}
        {!paged.loading && !paged.items.length && !paged.error && <Empty title="No photos here" />}
        <PhotoGrid items={paged.items} selected={selected} onToggle={onToggle} onPick={onPick} loading={paged.loading} hasMore={paged.hasMore} onMore={paged.more} />
      </div>
    );
  }

  return (
    <div className="h-full overflow-auto">
      {header}
      <div className="flex gap-1 px-3 pt-3">
        {(
          [
            ['albums', 'Albums', <Images key="a" size={14} />],
            ['people', 'People', <Users key="p" size={14} />],
            ['years', 'Years', <CalendarDays key="y" size={14} />],
          ] as const
        ).map(([id, label, icon]) => (
          <button key={id} className={clsx('chip', tab === id && 'chip-on')} onClick={() => setTab(id)}>
            {icon} {label}
          </button>
        ))}
      </div>
      {err && <div className="m-3 rounded-lg bg-bad-soft p-3 text-[13px] text-bad">{err}</div>}
      {tab === 'albums' &&
        (albums === null || shownAlbums === null ? (
          <div className="flex justify-center p-8"><Spinner /></div>
        ) : !albums.length ? (
          <Empty title="No albums yet" />
        ) : (
          <>
            <div className="flex items-center gap-2 px-3 pt-3 text-[12px] text-ink-3">
              <span>{typed ? `${shownAlbums.total} of ${albums.length} albums match “${typed}”` : `${albums.length} albums`}</span>
              <label className="ml-auto flex items-center gap-1.5">
                <ArrowUpDown size={13} />
                <span className="sr-only">Sort albums</span>
                <select className="input h-7 w-auto py-0 pl-2 pr-7 text-[12px]" value={prefs.albumSort} onChange={(e) => void usePickerPrefs.getState().setSort(e.target.value as AlbumSort)}>
                  {ALBUM_SORTS.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            {!shownAlbums.total && (
              <Empty title={`No albums named “${typed}”`}>Press Enter to search your photos for it instead.</Empty>
            )}
            {shownAlbums.favorites.length > 0 && (
              <>
                <div className="flex items-center gap-1.5 px-3 pt-3 text-[12px] font-medium text-ink-2">
                  <Star size={13} className="fill-gold text-gold" /> Favourite albums
                </div>
                <AlbumGrid albums={shownAlbums.favorites} favorites={prefs.favoriteAlbums} onOpen={(a) => setView({ kind: 'album', album: a })} />
              </>
            )}
            {shownAlbums.rest.length > 0 && (
              <>
                {shownAlbums.favorites.length > 0 && <div className="px-3 pt-2 text-[12px] font-medium text-ink-2">All albums</div>}
                <AlbumGrid albums={shownAlbums.rest} favorites={prefs.favoriteAlbums} onOpen={(a) => setView({ kind: 'album', album: a })} />
              </>
            )}
          </>
        ))}
      {tab === 'people' &&
        (people === null || shownPeople === null ? (
          <div className="flex justify-center p-8"><Spinner /></div>
        ) : !people.length ? (
          <Empty title="No people found">Immich’s face recognition groups people automatically once it has processed your library.</Empty>
        ) : !shownPeople.length ? (
          <Empty title={`Nobody named “${typed}”`}>Press Enter to search your photos for it instead.</Empty>
        ) : (
          <div className="grid gap-3 p-3" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(104px, 1fr))' }}>
            {shownPeople.map((p) => (
              <button key={p.id} className="flex flex-col items-center gap-1.5 rounded-xl p-2 hover:bg-white" onClick={() => setView({ kind: 'person', person: p })}>
                <img src={p.thumbnailUrl} alt="" loading="lazy" className="h-20 w-20 rounded-full bg-paper-3 object-cover" />
                <span className="w-full truncate text-center text-xs">{p.name || 'Unnamed'}</span>
              </button>
            ))}
          </div>
        ))}
      {tab === 'years' &&
        (years === null ? (
          <div className="flex justify-center p-8"><Spinner /></div>
        ) : (
          <div className="grid gap-2 p-3" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(120px, 1fr))' }}>
            {years.map((y) => (
              <button key={y.key} className="card-tile px-3 py-3 text-left" onClick={() => setView({ kind: 'year', year: y.key })}>
                <div className="font-display text-xl">{y.label}</div>
                {y.count !== undefined && <div className="text-[11px] text-ink-3">{y.count.toLocaleString()} items</div>}
              </button>
            ))}
          </div>
        ))}
      <div className="px-4 pb-4 pt-1 text-[11px] text-ink-3">
        <Sparkles size={11} className="mr-1 inline" />
        Your Immich library{status.user ? ` (${status.user})` : ''}, read-only. Face boxes from Immich are used for smart cropping.
      </div>
    </div>
  );
}

/** Album tiles with a star to keep favourites at the top of the list (saved per person). */
function AlbumGrid({ albums, favorites, onOpen }: { albums: ImmichAlbum[]; favorites: string[]; onOpen: (a: ImmichAlbum) => void }) {
  return (
    <div className="grid gap-3 p-3" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(160px, 1fr))' }}>
      {albums.map((a) => {
        const fav = favorites.includes(a.id);
        return (
          <div key={a.id} className="group relative">
            <button className="card-tile w-full overflow-hidden text-left" onClick={() => onOpen(a)}>
              <div className="aspect-[4/3] bg-paper-3">{a.thumbnailAssetId && <img src={thumbUrl(`immich:${a.thumbnailAssetId}`)} alt="" loading="lazy" className="h-full w-full object-cover" />}</div>
              <div className="px-2.5 py-2">
                <div className="truncate text-[13px] font-medium">{a.name}</div>
                <div className="text-[11px] text-ink-3">
                  {a.count} items{a.shared ? ' · shared' : ''}
                </div>
              </div>
            </button>
            <button
              className={clsx(
                'absolute right-1.5 top-1.5 flex h-7 w-7 items-center justify-center rounded-full bg-black/35 backdrop-blur-sm transition hover:bg-black/55',
                fav ? 'opacity-100' : 'opacity-0 focus-visible:opacity-100 group-hover:opacity-100',
              )}
              aria-pressed={fav}
              aria-label={fav ? `Remove ${a.name} from favourite albums` : `Add ${a.name} to favourite albums`}
              title={fav ? 'Remove from favourites' : 'Favourite: keep this album at the top'}
              onClick={() => void usePickerPrefs.getState().toggleFavorite(a.id)}
            >
              <Star size={15} className={fav ? 'fill-gold text-gold' : 'text-white'} />
            </button>
          </div>
        );
      })}
    </div>
  );
}

/* ---------------- Local library (/data/photos) ---------------- */

const ROOT_LABELS: Record<string, string> = { shared: 'Shared photos', mine: 'My photos', uploads: 'My uploads' };

function LibraryBrowser({ selected, onToggle, onPick }: { selected: Map<string, PhotoItem>; onToggle: (i: PhotoItem) => void; onPick: (i: PhotoItem) => void }) {
  const [path, setPath] = useState('');
  const [listing, setListing] = useState<LibraryListing | null>(null);
  const [page, setPage] = useState(1);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => onServerEvent((t) => t === 'library' && setTick((x) => x + 1)), []);
  useEffect(() => {
    setError(null);
    api
      .get<LibraryListing>(`/api/library?path=${enc(path)}&page=${page}`)
      .then((r) => setListing((prev) => (page > 1 && prev ? { ...r, items: [...prev.items, ...r.items] } : r)), (e) => setError(e.message));
  }, [path, page, tick]);

  const crumbs = path ? path.split('/') : [];
  return (
    <div className="h-full overflow-auto">
      <div className="sticky top-0 z-10 flex flex-wrap items-center gap-1 border-b border-line bg-paper/95 px-3 py-2 text-[13px] backdrop-blur">
        <button className="btn btn-ghost btn-sm" onClick={() => { setPath(''); setPage(1); }}>
          <Folder size={14} /> Photos
        </button>
        {crumbs.map((c, i) => (
          <span key={i} className="flex items-center gap-1">
            <span className="text-ink-3">/</span>
            <button className="btn btn-ghost btn-sm" onClick={() => { setPath(crumbs.slice(0, i + 1).join('/')); setPage(1); }}>
              {i === 0 ? (ROOT_LABELS[c] ?? c) : c}
            </button>
          </span>
        ))}
        <button className="btn btn-ghost btn-sm ml-auto" onClick={() => api.post('/api/library/refresh').then(() => setTick((x) => x + 1))}>
          Refresh
        </button>
      </div>
      {error && <div className="m-3 rounded-lg bg-bad-soft p-3 text-[13px] text-bad">{error}</div>}
      {listing && listing.folders.length > 0 && (
        <div className="grid gap-2 p-3 pb-0" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))' }}>
          {listing.folders.map((f) => (
            <button key={f.path} className="card-tile flex items-center gap-2 px-3 py-2.5 text-left" onClick={() => { setPath(f.path); setPage(1); }}>
              <Folder size={18} className="shrink-0 text-gold" />
              <span className="min-w-0">
                <span className="block truncate text-[13px] font-medium">{f.name}</span>
                <span className="text-[11px] text-ink-3">{f.count} photos</span>
              </span>
            </button>
          ))}
        </div>
      )}
      {listing && !listing.items.length && !listing.folders.length && (
        <Empty icon={<Folder size={34} />} title="This folder is empty">
          {path.startsWith('uploads')
            ? 'Photos you upload in the browser land here. Only you can see them.'
            : path.startsWith('mine')
              ? <>Your private folder is <code>/data/photos/users/&lt;your username&gt;</code> on the server. Only you can see it.</>
              : <>Put photos everyone may use in <code>/data/photos/shared</code>, or private ones in <code>/data/photos/users/&lt;username&gt;</code>. Or use Upload.</>}
        </Empty>
      )}
      {listing && <PhotoGrid items={listing.items} selected={selected} onToggle={onToggle} onPick={onPick} hasMore={!!listing.nextPage} onMore={() => setPage((p) => p + 1)} />}
    </div>
  );
}

/* ---------------- Upload ---------------- */

function UploadPane({ onUploaded }: { onUploaded: (items: PhotoItem[]) => void }) {
  const [progress, setProgress] = useState<number | null>(null);
  const [items, setItems] = useState<PhotoItem[]>([]);
  const [rejected, setRejected] = useState<string[]>([]);
  const go = async (files: File[]) => {
    setProgress(0);
    try {
      const r = await upload<{ items: PhotoItem[]; rejected: string[] }>('/api/uploads', files, setProgress);
      setItems((prev) => [...r.items, ...prev]);
      setRejected(r.rejected);
      onUploaded(r.items);
    } catch (err: any) {
      useUi.getState().toast(err.message, 'error');
    } finally {
      setProgress(null);
    }
  };
  return (
    <div className="h-full overflow-auto p-4">
      <Dropzone onFiles={go} accept="image/*,.heic,.heif,.tif,.tiff">
        <Upload size={30} className="mx-auto mb-2 text-brand" />
        <div className="font-medium">Drop photos here or click to browse</div>
        <div className="mt-1 text-[13px] text-ink-3">JPG, PNG, WebP, HEIC/HEIF (iPhone) and TIFF. Saved to your private uploads — nobody else can see them.</div>
        {progress !== null && (
          <div className="mx-auto mt-3 h-1.5 w-64 overflow-hidden rounded-full bg-paper-3">
            <div className="h-full bg-brand transition-all" style={{ width: `${progress * 100}%` }} />
          </div>
        )}
      </Dropzone>
      {rejected.length > 0 && <div className="mt-3 rounded-lg bg-warn-soft p-2.5 text-[13px] text-warn">Not supported: {rejected.join(', ')}</div>}
      {items.length > 0 && (
        <div className="mt-4 grid gap-1.5" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(110px, 1fr))' }}>
          {items.map((i) => (
            <img key={i.ref} src={i.thumbUrl} alt="" className="aspect-square w-full rounded-lg object-cover" />
          ))}
        </div>
      )}
    </div>
  );
}

/* ---------------- Past cards (#22) ---------------- */

function PastCardsPane({
  onChange,
}: {
  onChange: (choice: { projectId: string; name: string; surface: SurfaceId; mode: CardSnapshotMode; valid: boolean } | null) => void;
}) {
  const currentProject = useProject();
  const { dims } = useMeasure();
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<CardProject | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [surfaceId, setSurfaceId] = useState<SurfaceId>('front');
  const [mode, setMode] = useState<CardSnapshotMode>('full');
  const [error, setError] = useState<string | null>(null);
  const [brokenThumbs, setBrokenThumbs] = useState<Record<string, boolean>>({});

  useEffect(() => {
    setError(null);
    api
      .get<ProjectSummary[]>('/api/projects')
      .then((list) => {
        // Show other saved cards ahead of the currently open card so last year's cards sit at the top.
        const sorted = [...list].sort((a, b) => {
          const aCur = a.id === currentProject?.id ? 1 : 0;
          const bCur = b.id === currentProject?.id ? 1 : 0;
          if (aCur !== bCur) return aCur - bCur;
          return b.updatedAt.localeCompare(a.updatedAt);
        });
        setProjects(sorted);
        if (sorted[0]) setSelectedId(sorted[0].id);
      })
      .catch((e: any) => setError(e.message));
  }, [currentProject?.id]);

  useEffect(() => {
    if (!selectedId) {
      setDetail(null);
      return;
    }
    let cancelled = false;
    setLoadingDetail(true);
    setError(null);
    api
      .get<CardProject>(`/api/projects/${enc(selectedId)}`)
      .then((p) => {
        if (cancelled) return;
        setDetail(p);
        setSurfaceId(p.surfaces[0]?.id ?? 'front');
      })
      .catch((e: any) => {
        if (!cancelled) setError(e.message);
      })
      .finally(() => {
        if (!cancelled) setLoadingDetail(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedId]);

  const filtered = useMemo(() => {
    if (!projects) return [];
    const q = query.trim().toLowerCase();
    if (!q) return projects;
    return projects.filter((p) => {
      const occ = getOccasion(p.occasionId).name.toLowerCase();
      const yr = new Date(p.createdAt).getFullYear().toString();
      return p.name.toLowerCase().includes(q) || occ.includes(q) || yr.includes(q);
    });
  }, [projects, query]);

  const hasPhotosOnSurface = useMemo(() => {
    if (!detail) return false;
    return surfacePhotosBounds(detail, surfaceId) !== null;
  }, [detail, surfaceId]);

  useEffect(() => {
    if (mode === 'photos-only' && detail && !hasPhotosOnSurface) {
      setMode('full');
    }
  }, [mode, detail, hasPhotosOnSurface]);

  const preview = useMemo(() => {
    if (!detail) return null;
    const { project: prepared, crop } = prepareCardSurfaceSnapshot(detail, surfaceId, mode);
    const surf = prepared.surfaces.find((s) => s.id === surfaceId) ?? prepared.surfaces[0];
    return surf ? { project: prepared, surface: surf, crop } : null;
  }, [detail, surfaceId, mode]);

  useEffect(() => {
    if (!detail) {
      onChange(null);
      return;
    }
    const valid = mode !== 'photos-only' || hasPhotosOnSurface;
    onChange({ projectId: detail.id, name: detail.name, surface: surfaceId, mode, valid });
  }, [detail, surfaceId, mode, hasPhotosOnSurface, onChange]);

  if (!projects && !error) {
    return (
      <div className="flex h-full items-center justify-center">
        <Spinner />
      </div>
    );
  }

  if (projects && projects.length === 0) {
    return (
      <Empty icon={<Layers size={34} />} title="No saved cards yet">
        Once you have saved cards in HomeCard, you can pick any page from a previous card here and place it onto your current card (for example, last year’s Christmas card on this year’s back).
      </Empty>
    );
  }

  return (
    <div className="grid h-full grid-cols-[minmax(250px,1fr)_360px]">
      {/* Card list + search */}
      <div className="flex min-h-0 flex-col border-r border-line">
        <div className="border-b border-line p-3">
          <label className="relative block">
            <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-3" />
            <input
              className="input pl-8"
              placeholder="Search cards by name, occasion, or year…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
        </div>
        {error && <div className="m-3 rounded-lg bg-bad-soft p-2.5 text-[13px] text-bad">{error}</div>}
        <div className="min-h-0 flex-1 overflow-auto p-3">
          {filtered.length === 0 ? (
            <div className="py-12 text-center text-[13px] text-ink-3">No cards match “{query}”.</div>
          ) : (
            <div className="grid gap-2" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))' }}>
              {filtered.map((p) => {
                const on = p.id === selectedId;
                const occ = getOccasion(p.occasionId);
                const isCur = p.id === currentProject?.id;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setSelectedId(p.id)}
                    className={clsx(
                      'group flex flex-col overflow-hidden rounded-xl border p-2 text-left transition',
                      on ? 'border-brand bg-brand-soft/60 ring-1 ring-brand' : 'border-line bg-white hover:border-line-2',
                    )}
                  >
                    <div className="relative flex aspect-[4/3] w-full items-center justify-center overflow-hidden rounded-lg bg-paper-2">
                      {!brokenThumbs[p.id] ? (
                        <img
                          src={`/api/projects/${enc(p.id)}/thumbnail`}
                          alt=""
                          loading="lazy"
                          className="max-h-full max-w-full object-contain shadow-xs"
                          onError={() => setBrokenThumbs((b) => ({ ...b, [p.id]: true }))}
                        />
                      ) : (
                        <OccasionGlyph occasionId={p.occasionId} size={28} className="text-ink-3" />
                      )}
                      {isCur && (
                        <span className="absolute right-1 top-1 rounded bg-paper/90 px-1.5 py-0.5 text-[10px] font-medium text-ink-2 shadow-xs">
                          Current
                        </span>
                      )}
                    </div>
                    <div className="mt-2 truncate text-[13px] font-medium text-ink" title={p.name}>
                      {p.name}
                    </div>
                    <div className="truncate text-[11px] text-ink-3">
                      {occ.name} · {dims(p.format.widthIn, p.format.heightIn)}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Selected card page + mode preview */}
      <div className="flex min-h-0 flex-col overflow-auto bg-paper-2/40 p-4">
        {loadingDetail ? (
          <div className="flex flex-1 items-center justify-center">
            <Spinner />
          </div>
        ) : detail && preview ? (
          <div className="space-y-4">
            <div>
              <div className="truncate font-medium text-ink" title={detail.name}>
                {detail.name}
              </div>
              <div className="text-xs text-ink-3">
                {getOccasion(detail.occasionId).name} · {dims(detail.format.widthIn, detail.format.heightIn)} {detail.format.fold}
              </div>
            </div>

            <div>
              <div className="label">Card page</div>
              <div className="flex flex-wrap gap-1">
                {detail.surfaces.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setSurfaceId(s.id)}
                    className={clsx('chip', s.id === surfaceId && 'chip-on')}
                  >
                    {SURFACE_INFO[s.id].label}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <div className="label">What to include</div>
              <Segmented
                size="sm"
                value={mode}
                onChange={(v) => setMode(v as CardSnapshotMode)}
                options={[
                  { value: 'full', label: 'Full card', title: 'Complete card page including text, borders, and ornaments' },
                  { value: 'no-decor', label: 'No text', title: 'Card background and photo layout, hiding text and decorative elements' },
                  {
                    value: 'photos-only',
                    label: 'Photos only',
                    disabled: !hasPhotosOnSurface,
                    title: hasPhotosOnSurface
                      ? 'Tight crop of just the photo(s) with all HomeCard Photo Polish and framing edits intact'
                      : 'This page has no photos yet',
                  },
                ]}
              />
              <p className="mt-1.5 text-[11px] leading-snug text-ink-3">
                {mode === 'full'
                  ? 'Captures the finished card page exactly as designed — ideal for a past-years timeline.'
                  : mode === 'no-decor'
                    ? 'Hides text, ornaments, borders, and scrims while keeping the card background and photo layout.'
                    : 'Crops tightly to just the photo(s) on this page, preserving all Photo Polish, crops, and turns.'}
              </p>
            </div>

            <div className="flex min-h-[240px] items-center justify-center rounded-xl border border-line bg-paper-3/60 p-4">
              <MiniCard
                project={preview.project}
                surface={preview.surface}
                crop={preview.crop}
                width={260}
                height={240}
                showEmptySlots={false}
              />
            </div>

            <p className="text-[11px] leading-snug text-ink-3">
              Saved as a crisp 300 DPI snapshot in your private uploads so this card keeps working even if you later edit or delete the original card.
            </p>
          </div>
        ) : (
          <div className="flex flex-1 items-center justify-center text-center text-[13px] text-ink-3">
            Select a card on the left to pick a page and preview it.
          </div>
        )}
      </div>
    </div>
  );
}
