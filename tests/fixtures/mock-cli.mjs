// Synthetic preload: even --live CLI tests are intercepted and never contact network.
import { fixtureTransport, VirtualClock, MODEL } from '../../dist/demo/transport.js';
import { loadDataset, parseConfig } from '../../dist/config.js';
const clock = new VirtualClock();
const fixture = fixtureTransport(loadDataset(parseConfig({ model: MODEL })), clock, false);
globalThis.fetch = async (url, init) => {
    if (!String(url).startsWith('https://openrouter.ai/api/v1/'))
        throw new Error('Unexpected URL in CLI fixture');
    if (process.env.MLV_TEST_AUTH_FAIL === '1' && init?.method === 'POST')
        return new Response('', { status: 401 });
    return fixture(String(url), init);
};
