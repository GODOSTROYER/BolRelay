import type { IncomingMessage, ServerResponse } from 'node:http';
import { handleApi } from '../server/http.ts';

// Typed rehearsal on Vercel: every /api/phone/* path is rewritten here. Sessions live in this
// instance's temporary folder only; live calls need the Node server (docker compose up).
process.env.VAKYA_PHONE_DB_PATH ??= '/tmp/vakya-phone.sqlite';

export default async function handler(req: IncomingMessage, res: ServerResponse) {
  const url = new URL(req.url ?? '/', 'http://localhost');
  const path = url.searchParams.get('phonePath');
  if (path !== null) {
    url.searchParams.delete('phonePath');
    req.url = `/api/phone/${path}${url.search}`;
  }
  if (!(await handleApi(req, res))) {
    res.statusCode = 404;
    res.end();
  }
}
