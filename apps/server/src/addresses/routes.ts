import type { FastifyInstance, FastifyReply } from 'fastify';
import {
  layoutMailing,
  mailingFonts,
  MAX_RECIPIENTS,
  recipientsToCsv,
  sanitizeMailingOptions,
  sanitizeSender,
  type AddressBookDto,
  type Recipient,
  type RecipientImportResult,
  type Theme,
} from '@homecard/shared';
import { clientIp, userOf } from '../auth/context';
import { loadProject } from '../projects/store';
import { audit } from '../security/audit';
import { renderMailingPdf } from './print';
import { getAddressSettings, saveAddressSettings, unitsOf, type StoredAddressSettings } from './settings';
import { createRecipient, deleteRecipients, getRecipient, importRecipients, listRecipients, regroupRecipients, updateRecipient } from './store';
import { httpError } from '../util/fsx';

/** One envelope / label PDF at a time per person (each one is a headless browser render). */
const printing = new Set<string>();

/**
 * The signed-in person's own address book. There is no way to read anyone else's: every query
 * is scoped to userOf(req), and the print renderer can't use these routes at all. The audit log
 * records imports, exports and bulk deletes with counts only, never names or addresses.
 */
export function registerAddressRoutes(app: FastifyInstance) {
  const noStore = (reply: FastifyReply) => reply.header('Cache-Control', 'private, no-store');

  app.get('/api/addresses', async (req, reply): Promise<AddressBookDto> => {
    noStore(reply);
    return { recipients: listRecipients(userOf(req).userId), max: MAX_RECIPIENTS };
  });

  app.get<{ Params: { id: string } }>('/api/addresses/:id', async (req, reply): Promise<Recipient> => {
    noStore(reply);
    const r = getRecipient(userOf(req).userId, req.params.id);
    if (!r) throw httpError(404, 'Not found');
    return r;
  });

  app.post<{ Body: unknown }>('/api/addresses', async (req, reply): Promise<Recipient> => {
    noStore(reply);
    return createRecipient(userOf(req).userId, req.body);
  });

  app.put<{ Params: { id: string }; Body: unknown }>('/api/addresses/:id', async (req, reply): Promise<Recipient> => {
    noStore(reply);
    return updateRecipient(userOf(req).userId, req.params.id, req.body);
  });

  app.delete<{ Params: { id: string } }>('/api/addresses/:id', async (req) => {
    const deleted = deleteRecipients(userOf(req).userId, [req.params.id]);
    if (!deleted) throw httpError(404, 'Not found');
    return { deleted };
  });

  app.post<{ Body: { ids?: unknown } }>('/api/addresses/delete', async (req) => {
    const me = userOf(req);
    const deleted = deleteRecipients(me.userId, req.body?.ids);
    if (deleted > 1) audit({ event: 'addresses.deleted', userId: me.userId, username: me.username, ip: clientIp(req), detail: { count: deleted } });
    return { deleted };
  });

  app.post<{ Body: { ids?: unknown; add?: unknown; remove?: unknown } }>('/api/addresses/groups', async (req) => {
    const updated = regroupRecipients(userOf(req).userId, req.body?.ids, req.body?.add, req.body?.remove);
    return { updated };
  });

  app.post<{ Body: { recipients?: unknown } }>('/api/addresses/import', async (req, reply): Promise<RecipientImportResult> => {
    noStore(reply);
    const me = userOf(req);
    const r = importRecipients(me.userId, req.body?.recipients);
    audit({ event: 'addresses.imported', userId: me.userId, username: me.username, ip: clientIp(req), detail: { added: r.added, duplicates: r.duplicates, invalid: r.invalid, overLimit: r.overLimit } });
    return r;
  });

  app.get('/api/addresses/export.csv', async (req, reply) => {
    const me = userOf(req);
    const list = listRecipients(me.userId);
    audit({ event: 'addresses.exported', userId: me.userId, username: me.username, ip: clientIp(req), detail: { count: list.length } });
    noStore(reply);
    reply.header('Content-Type', 'text/csv; charset=utf-8');
    reply.header('Content-Disposition', 'attachment; filename="homecard-addresses.csv"');
    return recipientsToCsv(list);
  });

  // The return address and the last envelope / label settings.
  app.get('/api/addresses/settings', async (req, reply): Promise<StoredAddressSettings> => {
    noStore(reply);
    return getAddressSettings(userOf(req).userId);
  });

  app.put<{ Body: unknown }>('/api/addresses/settings', async (req, reply): Promise<StoredAddressSettings> => {
    noStore(reply);
    return saveAddressSettings(userOf(req).userId, req.body);
  });

  /**
   * Envelopes or labels as a PDF, made in memory and sent straight back (never kept on the
   * server). `ids` picks entries from the person's own address book; no ids means all of them.
   */
  app.post<{ Body: { options?: unknown; sender?: unknown; ids?: unknown } }>('/api/addresses/print', async (req, reply) => {
    const me = userOf(req);
    const options = sanitizeMailingOptions(req.body?.options, unitsOf(me.userId));
    const sender = sanitizeSender(req.body?.sender);
    let recipients: Recipient[] = [];
    if (options.kind === 'return-labels') {
      if (!sender.name || !sender.street1) throw httpError(400, 'Add your return address first');
    } else {
      const ids = req.body?.ids;
      const list = listRecipients(me.userId);
      if (Array.isArray(ids)) {
        const want = new Set(ids.filter((x): x is string => typeof x === 'string'));
        recipients = list.filter((r) => want.has(r.id));
      } else recipients = list;
      if (!recipients.length) throw httpError(400, 'Choose at least one address to print');
    }
    let theme: Theme | null = null;
    if (options.style === 'card' && options.projectId) theme = (await loadProject(me.userId, options.projectId).catch(() => null))?.theme ?? null;
    const layout = layoutMailing(options, recipients, sender);
    if (!layout.addresses) throw httpError(400, 'None of the chosen entries has a street and town to print');
    if (printing.has(me.userId)) throw httpError(429, 'Your last envelopes or labels are still being made');
    printing.add(me.userId);
    try {
      const pdf = await renderMailingPdf(layout, mailingFonts(options.style, theme));
      audit({ event: 'addresses.printed', userId: me.userId, username: me.username, ip: clientIp(req), detail: { kind: options.kind, addresses: layout.addresses, pages: pdf.pages } });
      noStore(reply);
      reply.header('Content-Type', 'application/pdf');
      reply.header('Content-Disposition', `attachment; filename="${layout.fileName}"`);
      reply.header('X-HomeCard-Pages', String(pdf.pages));
      reply.header('X-HomeCard-Overflow', String(pdf.overflow));
      return reply.send(Buffer.from(pdf.bytes));
    } finally {
      printing.delete(me.userId);
    }
  });
}
