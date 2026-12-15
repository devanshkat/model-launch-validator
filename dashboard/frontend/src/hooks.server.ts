import type { Handle } from '@sveltejs/kit';

export const handle: Handle = async ({ event, resolve }) => {
  // Local-only: reject unexpected Host values, including DNS-rebinding domains.
  if (!/^(localhost|127\.0\.0\.1)(:\d{1,5})?$/.test(event.request.headers.get('host') ?? ''))
    return new Response('Host not allowed', { status: 403 });
  const response = await resolve(event);
  response.headers.set('X-Content-Type-Options', 'nosniff');
  response.headers.set('Referrer-Policy', 'no-referrer');
  response.headers.set('X-Frame-Options', 'DENY');
  return response;
};
