import { useState } from 'react';
import clsx from 'clsx';
import { Plus, Trash2 } from 'lucide-react';
import { cleanGroups, RECIPIENT_FIELDS, type AddressScope, type Recipient, type RecipientField, type RecipientInput } from '@homecard/shared';
import { Modal } from '@/components/ui';
import { api } from '@/lib/api';
import { useUi } from '@/store/ui';

type TextField = Exclude<RecipientField, 'groups'>;
const INFO = Object.fromEntries(RECIPIENT_FIELDS.map((f) => [f.key, f])) as Record<RecipientField, (typeof RECIPIENT_FIELDS)[number]>;

const blank = (): RecipientInput => ({ name: '', salutation: '', street1: '', street2: '', city: '', region: '', postcode: '', country: '', groups: [], notes: '' });

/** Add or edit one address book entry. */
export function RecipientEditor({
  recipient,
  scope = 'personal',
  groups,
  onClose,
  onSaved,
  onDelete,
}: {
  recipient: Recipient | null;
  scope?: AddressScope;
  groups: string[];
  onClose: () => void;
  onSaved: (r: Recipient) => void;
  onDelete: (r: Recipient) => void;
}) {
  const [form, setForm] = useState<RecipientInput>(() => (recipient ? { ...recipient, groups: [...recipient.groups] } : blank()));
  const [groupText, setGroupText] = useState(() => (recipient?.groups ?? []).join('; '));
  const [busy, setBusy] = useState(false);
  const set = (k: TextField, v: string) => setForm((f) => ({ ...f, [k]: v }));
  const current = cleanGroups(groupText);
  const suggestions = groups.filter((g) => !current.some((c) => c.toLowerCase() === g.toLowerCase()));

  const save = async () => {
    if (!form.name.trim()) return;
    setBusy(true);
    try {
      const body = { ...form, groups: current };
      const qs = scope === 'household' ? '?scope=household' : '';
      const saved = recipient ? await api.put<Recipient>(`/api/addresses/${recipient.id}${qs}`, body) : await api.post<Recipient>(`/api/addresses${qs}`, body);
      useUi.getState().toast(recipient ? 'Saved' : `Added ${saved.name}`, 'ok');
      onSaved(saved);
    } catch (e: any) {
      useUi.getState().toast(e.message, 'error');
      setBusy(false);
    }
  };

  const input = (k: TextField, opts: { autoFocus?: boolean; className?: string } = {}) => (
    <label className={clsx('block', opts.className)}>
      <span className="label">
        {INFO[k].label}
        {k === 'name' && <span className="text-bad"> *</span>}
      </span>
      <input
        className="input"
        value={form[k]}
        maxLength={INFO[k].max}
        placeholder={INFO[k].hint}
        autoFocus={opts.autoFocus}
        autoComplete="off"
        onChange={(e) => set(k, e.target.value)}
      />
    </label>
  );

  return (
    <Modal
      open
      onClose={onClose}
      title={recipient ? 'Edit address' : 'Add an address'}
      subtitle="The name goes on the envelope. The greeting name is how a card can greet them."
      width="max-w-xl"
      footer={
        <>
          {recipient && (
            <button className="btn btn-ghost mr-auto text-bad" onClick={() => onDelete(recipient)}>
              <Trash2 size={15} /> Delete
            </button>
          )}
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" disabled={!form.name.trim() || busy} onClick={() => void save()}>
            {recipient ? 'Save' : 'Add'}
          </button>
        </>
      }
    >
      <form
        className="grid grid-cols-6 gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        {input('name', { autoFocus: !recipient, className: 'col-span-6' })}
        {input('salutation', { className: 'col-span-6' })}
        {input('street1', { className: 'col-span-6' })}
        {input('street2', { className: 'col-span-6' })}
        {input('city', { className: 'col-span-3' })}
        {input('region', { className: 'col-span-3' })}
        {input('postcode', { className: 'col-span-2' })}
        {input('country', { className: 'col-span-4' })}
        <label className="col-span-6 block">
          <span className="label">Groups</span>
          <input className="input" value={groupText} placeholder="Family; Work; Christmas" autoComplete="off" onChange={(e) => setGroupText(e.target.value)} />
          {suggestions.length > 0 && (
            <div className="mt-1.5 flex flex-wrap gap-1">
              {suggestions.slice(0, 12).map((g) => (
                <button
                  key={g}
                  type="button"
                  className="chip py-0.5"
                  onClick={() => setGroupText((t) => [...cleanGroups(t), g].join('; '))}
                >
                  <Plus size={11} /> {g}
                </button>
              ))}
            </div>
          )}
        </label>
        <label className="col-span-6 block">
          <span className="label">Notes</span>
          <textarea className="input min-h-[64px]" value={form.notes} maxLength={INFO.notes.max} onChange={(e) => set('notes', e.target.value)} />
        </label>
        <button type="submit" className="hidden" />
      </form>
    </Modal>
  );
}
