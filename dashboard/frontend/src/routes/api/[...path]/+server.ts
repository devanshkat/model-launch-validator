import { env } from '$env/dynamic/private';
import type { RequestHandler } from './$types';

const allowed = [
  ['GET', /^health$/],
  ['GET', /^runs$/],
  ['POST', /^runs$/],
  ['GET', /^runs\/[0-9a-f-]{36}(?:\/(?:status|results))?$/],
  ['GET', /^comparisons$/],
  ['PATCH', /^results\/[0-9a-f-]{36}\/review$/]
] as const;

function fail(status: number, message: string) {
  return new Response(JSON.stringify({ error: { code: status, message } }), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' } });
}

const handler: RequestHandler = async ({ request, params, url, fetch }) => {
  const path = params.path ?? '';
  if (!allowed.some(([method, pattern]) => method === request.method && pattern.test(path)))
    return fail(404, 'Unknown API route');
  if (url.search.length > 2048)
    return fail(414, 'Query too long');
  if (request.method !== 'GET') {
    const origin = request.headers.get('origin');
    if (origin && origin !== url.origin)
      return fail(403, 'Origin not allowed');
    if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json')
      return fail(415, 'JSON required');
  }
  let body: Uint8Array | undefined;
  if (request.method !== 'GET') {
    const reader = request.body?.getReader();
    if (!reader)
      return fail(400, 'Body required');
    const chunks: Uint8Array[] = [];
    let length = 0;
    try {
      while (true) {
        const x = await reader.read();
        if (x.done)
          break;
        length += x.value.byteLength;
        if (length > 8192) {
          void reader.cancel();
          return fail(413, 'Body too large');
        }
        chunks.push(x.value);
      }
      body = new Uint8Array(length);
      let offset = 0;
      for (const chunk of chunks) {
        body.set(chunk, offset);
        offset += chunk.byteLength;
      }
    }
    catch {
      return fail(400, 'Unreadable request body');
    }
    finally {
      reader.releaseLock();
    }
  }
  try {
    // The destination is server configuration, never a user-supplied URL.
    const base = env.API_BASE_URL ?? 'http://127.0.0.1:8000';
    const response = await fetch(`${base}/${path}${url.search}`, {
      method: request.method,
      headers: { Accept: 'application/json', ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? body.buffer as ArrayBuffer : undefined,
      redirect: 'error',
      signal: AbortSignal.timeout(10000)
    });
    return new Response(response.body, {
      status: response.status,
      headers: {
        'content-type': 'application/json',
        'cache-control': 'no-store',
        'x-content-type-options': 'nosniff',
        ...(response.headers.get('x-request-id') ? { 'x-request-id': response.headers.get('x-request-id')! } : {})
      }
    });
  }
  catch {
    return fail(502, 'Evaluation service unavailable');
  }
};
export const GET = handler;
export const POST = handler;
export const PATCH = handler;
