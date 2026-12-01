import type { IncomingMessage, ServerResponse } from 'node:http';
import { handleApi } from '../server/http.ts';

// Every /api/phone/* path on Vercel is rewritten here, mainly for the status check. Typed rehearsal
// runs in the browser and needs no session here; live calls need the Node server (docker compose up).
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
