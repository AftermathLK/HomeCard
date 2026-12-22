import { useEffect, useMemo, useState } from 'react';
import clsx from 'clsx';
import { ArrowLeft, ArrowRightLeft, BookUser, Check, ChevronLeft, ChevronRight, Download, FolderPlus, Lock, Mail, Pencil, Plus, Search, Trash2, Upload, Users, X } from 'lucide-react';
import {
  formatAddressLines,
  recipientMatches,
  type AddressBookDto,
  type AddressScope,
  type AddressTrackingDto,
  type AddressYearStatus,
  type Recipient,
  type RecipientInput,
  type TrackingFilter,
} from '@homecard/shared';
import { UserMenu } from '@/components/UserMenu';
import { Empty, Segmented, Spinner } from '@/components/ui';
import { api } from '@/lib/api';
import { useUi } from '@/store/ui';
import { ImportCsv } from './ImportCsv';
import { MailingStudio } from './MailingStudio';
import { RecipientEditor } from './RecipientEditor';

const PAGE = 200;

const fieldsOf = ({ id: _i, scope: _s, createdAt: _c, updatedAt: _u, ...fields }: Recipient): RecipientInput => fields;

/** The signed-in person's personal address book + optional shared household address book. */
export function AddressBook() {
  const ui = useUi();
  const [scope, setScope] = useState<AddressScope>('personal');
  const [book, setBook] = useState<AddressBookDto | null>(null);
  const [year, setYear] = useState<number>(() => new Date().getFullYear());
  const [tracking, setTracking] = useState<Record<string, AddressYearStatus>>({});
  const [trackingFilter, setTrackingFilter] = useState<TrackingFilter>('all');
  const [query, setQuery] = useState('');
  const [group, setGroup] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [editing, setEditing] = useState<Recipient | 'new' | null>(null);
  const [importing, setImporting] = useState(false);
  const [shown, setShown] = useState(PAGE);
  const [groupName, setGroupName] = useState('');

  const qs = scope === 'household' ? '?scope=household' : '';
  const load = (targetScope: AddressScope = scope) =>
    api.get<AddressBookDto>(`/api/addresses${targetScope === 'household' ? '?scope=household' : ''}`).then(
      (b) => {
        setBook(b);
        setSelected((s) => new Set([...s].filter((id) => b.recipients.some((r) => r.id === id))));
      },
      (e) => ui.toast(e.message, 'error'),
    );
  const loadTracking = (targetYear: number = year, targetScope: AddressScope = scope) =>
    api.get<AddressTrackingDto>(`/api/addresses/tracking?year=${targetYear}&scope=${targetScope}`).then(
      (dto) => setTracking(dto.entries),
      (e) => ui.toast(e.message, 'error'),
    );

  useEffect(() => {
    setBook(null);
    setSelected(new Set());
    setGroup(null);
    setTrackingFilter('all');
    void load(scope);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope]);

  useEffect(() => {
    void loadTracking(year, scope);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [year, scope]);

  const setStatusBatch = async (updates: Array<{ recipientId: string; sent?: boolean; received?: boolean }>, toastText?: string) => {
    if (!updates.length) return;
    // Optimistic update
    setTracking((prev) => {
      const next = { ...prev };
      for (const u of updates) {
        const cur = next[u.recipientId] ?? { sent: false, received: false };
        const merged: AddressYearStatus = {
          sent: u.sent !== undefined ? u.sent : cur.sent,
          received: u.received !== undefined ? u.received : cur.received,
        };
        if (merged.sent || merged.received) next[u.recipientId] = merged;
        else delete next[u.recipientId];
      }
      return next;
    });
    try {
      const dto = await api.put<AddressTrackingDto>('/api/addresses/tracking/batch', { year, scope, updates });
      setTracking(dto.entries);
      if (toastText) ui.toast(toastText, 'ok');
    } catch (e: any) {
      void loadTracking(year, scope);
      ui.toast(e.message, 'error');
    }
  };

  const all = book?.recipients ?? [];
  const groups = useMemo(() => {
    const counts = new Map<string, { name: string; n: number }>();
    for (const r of all)
      for (const g of r.groups) {
        const k = g.toLowerCase();
        const c = counts.get(k) ?? { name: g, n: 0 };
        c.n++;
        counts.set(k, c);
      }
    return [...counts.values()].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
  }, [all]);
  const activeGroup = group && groups.some((g) => g.name.toLowerCase() === group.toLowerCase()) ? group : null;
  const trackingCounts = useMemo(() => {
    let sent = 0;
    let received = 0;
    for (const r of all) {
      const st = tracking[r.id];
      if (st?.sent) sent++;
      if (st?.received) received++;
    }
    return { sent, notSent: all.length - sent, received };
  }, [all, tracking]);

  const visible = useMemo(
    () =>
      all.filter((r) => {
        if (activeGroup && !r.groups.some((g) => g.toLowerCase() === activeGroup.toLowerCase())) return false;
        const st = tracking[r.id];
        if (trackingFilter === 'not-sent' && st?.sent) return false;
        if (trackingFilter === 'received' && !st?.received) return false;
        return recipientMatches(r, query);
      }),
    [all, activeGroup, tracking, trackingFilter, query],
  );
  useEffect(() => setShown(PAGE), [query, activeGroup, trackingFilter, year]);

  const allVisibleSelected = visible.length > 0 && visible.every((r) => selected.has(r.id));
  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const removeOne = async (r: Recipient) => {
    try {
      await api.del(`/api/addresses/${r.id}${qs}`);
      await load();
      ui.toast(`Deleted ${r.name}`, 'info', {
        label: 'Undo',
        run: () => void api.post(`/api/addresses${qs}`, fieldsOf(r)).then(() => load(), (e) => ui.toast(e.message, 'error')),
      });
    } catch (e: any) {
      ui.toast(e.message, 'error');
    }
  };

  const moveOne = async (r: Recipient) => {
    const to: AddressScope = scope === 'personal' ? 'household' : 'personal';
    try {
      await api.post(`/api/addresses/${r.id}/scope`, { from: scope, to });
      await load();
      ui.toast(`Moved ${r.name} to ${to === 'household' ? 'Household' : 'Personal'}`, 'ok');
    } catch (e: any) {
      ui.toast(e.message, 'error');
    }
  };

  const removeSelected = async () => {
    const gone = all.filter((r) => selected.has(r.id));
    if (!gone.length || !confirm(`Delete ${gone.length === 1 ? gone[0].name : `${gone.length} addresses`}?`)) return;
    try {
      const { deleted } = await api.post<{ deleted: number }>('/api/addresses/delete', { ids: gone.map((r) => r.id), scope });
      setSelected(new Set());
      await load();
      ui.toast(`Deleted ${deleted} ${deleted === 1 ? 'address' : 'addresses'}`, 'info', {
        label: 'Undo',
        run: () => void api.post('/api/addresses/import', { recipients: gone.map(fieldsOf), scope }).then(() => load(), (e) => ui.toast(e.message, 'error')),
      });
    } catch (e: any) {
      ui.toast(e.message, 'error');
    }
  };

  const regroup = async (body: { add?: string; remove?: string }) => {
    try {
      const { updated } = await api.post<{ updated: number }>('/api/addresses/groups', { ids: [...selected], scope, ...body });
      await load();
      setGroupName('');
      ui.toast(body.add ? `Added ${updated} to “${body.add}”` : `Took ${updated} out of “${body.remove}”`, 'ok');
    } catch (e: any) {
      ui.toast(e.message, 'error');
    }
  };

  // While the envelopes & labels studio is open on top, the book underneath is out of reach
  // for the keyboard and screen readers.
  const print = ui.route.name === 'addresses' ? ui.route.print : undefined;
  const printing = print !== undefined;

  return (
    <div className="h-full overflow-auto">
      <header inert={printing} className="sticky top-0 z-10 flex items-center gap-3 border-b border-line bg-paper/95 px-8 py-4 backdrop-blur">
        <button className="icon-btn" onClick={() => ui.go({ name: 'home' })} aria-label="Back to my cards" title="Back to my cards">
          <ArrowLeft size={18} />
        </button>
        <div className="flex items-center gap-3">
          <div>
            <h1 className="font-display text-[26px] leading-none text-brand">Address book</h1>
            <p className="mt-1 text-[13px] text-ink-3">The people and households you send cards to</p>
          </div>
          <Segmented
            size="sm"
            value={scope}
            onChange={(v) => setScope(v as AddressScope)}
            options={[
              { value: 'personal', label: 'Personal' },
              { value: 'household', label: 'Household' },
            ]}
          />
        </div>
        <div className="flex-1" />
        <button className="btn btn-lg" onClick={() => setImporting(true)}>
          <Upload size={17} /> Import CSV
        </button>
        <a className={clsx('btn btn-lg', !all.length && 'pointer-events-none opacity-45')} href={`/api/addresses/export.csv${qs}`} download aria-disabled={!all.length}>
          <Download size={17} /> Export
        </a>
        <button className="btn btn-lg" onClick={() => ui.go({ name: 'addresses', print: '' })} disabled={!book}>
          <Mail size={17} /> Envelopes &amp; labels
        </button>
        <button className="btn btn-primary btn-lg" onClick={() => setEditing('new')}>
          <Plus size={17} /> Add address
        </button>
        <UserMenu />
      </header>

      <div inert={printing} className="mx-auto max-w-6xl px-8 py-6">
        {book === null ? (
          <div className="flex justify-center py-20">
            <Spinner size={28} />
          </div>
        ) : !all.length ? (
          <Empty icon={<BookUser size={48} />} title="Your address book is empty">
            Add the people you send cards to, or import a CSV from Google Contacts, Outlook or a spreadsheet.
            <div className="mt-4 flex justify-center gap-2">
              <button className="btn" onClick={() => setImporting(true)}>
                <Upload size={15} /> Import CSV
              </button>
              <button className="btn btn-primary" onClick={() => setEditing('new')}>
                <Plus size={15} /> Add address
              </button>
            </div>
          </Empty>
        ) : (
          <>
            <div className="mb-4 flex flex-wrap items-center gap-3">
              <label className="relative w-72">
                <Search size={15} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-3" />
                <input className="input pl-8" placeholder="Search names, streets, cities…" value={query} onChange={(e) => setQuery(e.target.value)} />
              </label>
              <div className="flex flex-wrap items-center gap-1.5">
                <button className={clsx('chip', !activeGroup && 'chip-on')} onClick={() => setGroup(null)}>
                  All <span className="text-ink-3">{all.length}</span>
                </button>
                {groups.map((g) => (
                  <button key={g.name} className={clsx('chip', activeGroup?.toLowerCase() === g.name.toLowerCase() && 'chip-on')} onClick={() => setGroup(g.name)}>
                    {g.name} <span className="text-ink-3">{g.n}</span>
                  </button>
                ))}
                <span className="mx-1 h-4 w-px bg-line" aria-hidden="true" />
                <button
                  className={clsx('chip', trackingFilter === 'not-sent' && 'chip-on')}
                  onClick={() => setTrackingFilter((f) => (f === 'not-sent' ? 'all' : 'not-sent'))}
                  title={`Households not marked Sent in ${year}`}
                >
                  Not sent <span className="text-ink-3">{trackingCounts.notSent}</span>
                </button>
                <button
                  className={clsx('chip', trackingFilter === 'received' && 'chip-on')}
                  onClick={() => setTrackingFilter((f) => (f === 'received' ? 'all' : 'received'))}
                  title={`Households marked Received in ${year}`}
                >
                  Received <span className="text-ink-3">{trackingCounts.received}</span>
                </button>
              </div>
              <div className="flex-1" />
              <div className="flex items-center gap-2">
                <div className="inline-flex items-center rounded-lg border border-line bg-white text-[13px]" aria-label="Tracking year">
                  <button
                    type="button"
                    className="icon-btn h-7 w-7 rounded-r-none"
                    onClick={() => setYear((y) => Math.max(2000, y - 1))}
                    aria-label="Previous year"
                    title="Previous year"
                  >
                    <ChevronLeft size={14} />
                  </button>
                  <span className="min-w-[48px] text-center font-medium tabular-nums text-ink">{year}</span>
                  <button
                    type="button"
                    className="icon-btn h-7 w-7 rounded-l-none"
                    onClick={() => setYear((y) => Math.min(2100, y + 1))}
                    aria-label="Next year"
                    title="Next year"
                  >
                    <ChevronRight size={14} />
                  </button>
                </div>
                <span className="text-[12px] tabular-nums text-ink-3" title={`${trackingCounts.sent} sent, ${trackingCounts.received} received in ${year}`}>
                  {trackingCounts.sent}/{all.length} sent
                </span>
                <span className="text-[13px] text-ink-3">
                  {visible.length === all.length ? `${all.length} ${all.length === 1 ? 'address' : 'addresses'}` : `${visible.length} of ${all.length}`}
                </span>
              </div>
            </div>

            <div className="overflow-hidden rounded-xl border border-line bg-white">
              <table className="w-full text-left text-[13px]">
                <thead className="border-b border-line bg-paper-2/60 text-[11px] font-semibold uppercase tracking-wider text-ink-3">
                  <tr className="h-11">
                    <th className="w-10 px-3">
                      <input
                        type="checkbox"
                        aria-label="Select all shown"
                        checked={allVisibleSelected}
                        onChange={() =>
                          setSelected((s) => {
                            const n = new Set(s);
                            for (const r of visible) allVisibleSelected ? n.delete(r.id) : n.add(r.id);
                            return n;
                          })
                        }
                      />
                    </th>
                    {selected.size > 0 ? (
                      // Actions for the selection take the header's place, so the list doesn't move.
                      <th colSpan={6} className="px-3 py-1 text-[13px] font-normal normal-case tracking-normal text-ink-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-medium text-brand-2">{selected.size} selected</span>
                          <button className="icon-btn h-6 w-6" onClick={() => setSelected(new Set())} aria-label="Clear selection" title="Clear selection">
                            <X size={14} />
                          </button>
                          <div className="flex-1" />
                          <button
                            className="btn btn-sm"
                            onClick={() =>
                              void setStatusBatch(
                                [...selected].map((recipientId) => ({ recipientId, sent: true })),
                                `Marked ${selected.size} as Sent for ${year}`,
                              )
                            }
                          >
                            <Check size={14} /> Mark sent ({year})
                          </button>
                          <form
                            className="flex items-center gap-1.5"
                            onSubmit={(e) => {
                              e.preventDefault();
                              if (groupName.trim()) void regroup({ add: groupName.trim() });
                            }}
                          >
                            <input className="input w-40 py-1" placeholder="Group name" list="hc-address-groups" value={groupName} onChange={(e) => setGroupName(e.target.value)} maxLength={40} />
                            <datalist id="hc-address-groups">
                              {groups.map((g) => (
                                <option key={g.name} value={g.name} />
                              ))}
                            </datalist>
                            <button className="btn btn-sm" type="submit" disabled={!groupName.trim()}>
                              <FolderPlus size={14} /> Add to group
                            </button>
                          </form>
                          <button className="btn btn-sm" onClick={() => ui.go({ name: 'addresses', print: '' })}>
                            <Mail size={14} /> Envelopes &amp; labels
                          </button>
                          {activeGroup && (
                            <button className="btn btn-sm" onClick={() => void regroup({ remove: activeGroup })}>
                              Remove from “{activeGroup}”
                            </button>
                          )}
                          <button className="btn btn-sm text-bad" onClick={() => void removeSelected()}>
                            <Trash2 size={14} /> Delete
                          </button>
                        </div>
                      </th>
                    ) : (
                      <>
                        <th className="px-3">Name</th>
                        <th className="px-3">Address</th>
                        <th className="px-3">Groups</th>
                        <th className="w-16 px-2 text-center" title={`Card sent in ${year}`}>Sent</th>
                        <th className="w-20 px-2 text-center" title={`Card received in ${year}`}>Received</th>
                        <th className="w-20 px-3" />
                      </>
                    )}
                  </tr>
                </thead>
                <tbody>
                  {visible.slice(0, shown).map((r) => (
                    <tr key={r.id} className="group cursor-pointer border-b border-line last:border-0 hover:bg-paper/70" onClick={() => setEditing(r)}>
                      <td
                        className="px-3 py-2.5 align-top"
                        onClick={(e) => {
                          // The whole cell selects, not just the small box.
                          e.stopPropagation();
                          if (e.target === e.currentTarget) toggle(r.id);
                        }}
                      >
                        <input type="checkbox" aria-label={`Select ${r.name}`} checked={selected.has(r.id)} onChange={() => toggle(r.id)} />
                      </td>
                      <td className="px-3 py-2.5 align-top">
                        <div className="font-medium text-ink">{r.name}</div>
                        {r.salutation && <div className="text-[12px] text-ink-3">Dear {r.salutation}</div>}
                      </td>
                      <td className="px-3 py-2.5 align-top text-ink-2">
                        {formatAddressLines(r).slice(1).join(', ') || <span className="text-ink-3">No address yet</span>}
                      </td>
                      <td className="px-3 py-2.5 align-top">
                        <div className="flex flex-wrap gap-1">
                          {r.groups.map((g) => (
                            <span key={g} className="rounded-full bg-paper-2 px-2 py-0.5 text-[11px] text-ink-2">
                              {g}
                            </span>
                          ))}
                        </div>
                      </td>
                      <td
                        className="px-2 py-2.5 text-center align-top"
                        onClick={(e) => {
                          e.stopPropagation();
                          if (e.target === e.currentTarget) void setStatusBatch([{ recipientId: r.id, sent: !(tracking[r.id]?.sent ?? false) }]);
                        }}
                      >
                        <input
                          type="checkbox"
                          aria-label={`Sent to ${r.name} in ${year}`}
                          checked={!!tracking[r.id]?.sent}
                          onChange={(e) => void setStatusBatch([{ recipientId: r.id, sent: e.target.checked }])}
                        />
                      </td>
                      <td
                        className="px-2 py-2.5 text-center align-top"
                        onClick={(e) => {
                          e.stopPropagation();
                          if (e.target === e.currentTarget) void setStatusBatch([{ recipientId: r.id, received: !(tracking[r.id]?.received ?? false) }]);
                        }}
                      >
                        <input
                          type="checkbox"
                          aria-label={`Received from ${r.name} in ${year}`}
                          checked={!!tracking[r.id]?.received}
                          onChange={(e) => void setStatusBatch([{ recipientId: r.id, received: e.target.checked }])}
                        />
                      </td>
                      <td className="px-3 py-2 text-right" onClick={(e) => e.stopPropagation()}>
                        <div className="flex justify-end opacity-0 transition group-hover:opacity-100 focus-within:opacity-100">
                          <button className="icon-btn h-7 w-7" onClick={() => setEditing(r)} aria-label={`Edit ${r.name}`} title="Edit">
                            <Pencil size={14} />
                          </button>
                          <button
                            className="icon-btn h-7 w-7"
                            onClick={() => void moveOne(r)}
                            aria-label={scope === 'personal' ? `Move ${r.name} to Household` : `Move ${r.name} to Personal`}
                            title={scope === 'personal' ? 'Move to Household (shared)' : 'Move to Personal (private)'}
                          >
                            <ArrowRightLeft size={14} />
                          </button>
                          <button className="icon-btn h-7 w-7 hover:text-bad" onClick={() => void removeOne(r)} aria-label={`Delete ${r.name}`} title="Delete">
                            <Trash2 size={14} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                  {!visible.length && (
                    <tr>
                      <td colSpan={7} className="px-3 py-10 text-center text-ink-3">
                        Nothing matches{query ? ` “${query}”` : ''}
                        {activeGroup ? ` in ${activeGroup}` : ''}
                        {trackingFilter === 'not-sent' ? ` (Not sent in ${year})` : trackingFilter === 'received' ? ` (Received in ${year})` : ''}.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            {visible.length > shown && (
              <div className="mt-3 flex justify-center">
                <button className="btn" onClick={() => setShown(visible.length)}>
                  Show all {visible.length}
                </button>
              </div>
            )}
          </>
        )}

        {book && (
          <p className="mt-6 flex items-center justify-center gap-1.5 text-[12px] text-ink-3">
            {scope === 'household' ? (
              <>
                <Users size={12} /> Shared with everyone on this HomeCard server. Stored encrypted at rest.
              </>
            ) : (
              <>
                <Lock size={12} /> Only you can see these addresses. HomeCard stores them encrypted and deletes them with your account.
              </>
            )}
          </p>
        )}
      </div>

      {editing && (
        <RecipientEditor
          recipient={editing === 'new' ? null : editing}
          scope={scope}
          groups={groups.map((g) => g.name)}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            void load();
          }}
          onDelete={(r) => {
            setEditing(null);
            void removeOne(r);
          }}
        />
      )}
      {book && printing && (
        <MailingStudio
          recipients={all}
          selectedIds={[...selected]}
          initialGroup={activeGroup}
          projectId={print || undefined}
          trackingYear={year}
          onMarkedSent={() => void loadTracking(year, scope)}
          onClose={() => ui.go({ name: 'addresses' })}
        />
      )}
      {importing && (
        <ImportCsv
          count={all.length}
          max={book?.max ?? 5000}
          scope={scope}
          groups={groups.map((g) => g.name)}
          onClose={() => setImporting(false)}
          onImported={() => void load()}
        />
      )}
    </div>
  );
}
