import { afterEach, describe, it, expect, vi } from 'vitest';
import { request, listResults, saveReview } from '../src/lib/api';

afterEach(() => vi.unstubAllGlobals());
describe('API client', () => {
  it('encodes query filters and passes structured errors', async () => {
    const fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: { message: 'Invalid request', request_id: 'test-id' } }), { status: 422 }));
    vi.stubGlobal('fetch', fetch);
    await expect(listResults('123', { category: 'defensive', status: 'FAIL' })).rejects.toMatchObject({ status: 422, requestId: 'test-id' });
    expect(fetch.mock.calls[0][0]).toBe('/api/runs/123/results?category=defensive&status=FAIL');
  });
  it('sends review JSON without interpolating notes into URLs', async () => {
    const fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ status: 'confirmed' }), { status: 200 }));
    vi.stubGlobal('fetch', fetch);
    await saveReview('123', 'confirmed', '<script>inert</script>');
    expect(fetch.mock.calls[0][0]).toBe('/api/results/123/review');
    expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ status: 'confirmed', note: '<script>inert</script>' });
  });
  it('rejects malformed server replies', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('not json', { status: 502 })));
    await expect(request('/health')).rejects.toMatchObject({ status: 502 });
  });
});
