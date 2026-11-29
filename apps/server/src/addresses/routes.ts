import type { FastifyInstance, FastifyReply } from 'fastify';
import { MAX_RECIPIENTS, recipientsToCsv, type AddressBookDto, type Recipient, type RecipientImportResult } from '@homecard/shared';
import { clientIp, userOf } from '../auth/context';
import { audit } from '../security/audit';
import { createRecipient, deleteRecipients, getRecipient, importRecipients, listRecipients, regroupRecipients, updateRecipient } from './store';
import { httpError } from '../util/fsx';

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
}
