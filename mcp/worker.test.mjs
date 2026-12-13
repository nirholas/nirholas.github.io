// Hosted API tests: run the Worker's fetch handler in-process with the bundled
// catalog and no network (the live catalog fetch is stubbed to fail).

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createWorker } from '@nirholas/agent-api-kit';
import { setBundledCatalog } from './catalog.mjs';
import server from './definition.mjs';

const catalog = JSON.parse(readFileSync(new URL('../projects.json', import.meta.url), 'utf8'));
setBundledCatalog(async () => catalog);
const worker = createWorker(server);
const ORIGIN = 'https://nirholas-github-io.nirholas-api.workers.dev';
const env = { PAYTO_BASE: '0x4020000000000000000000000000000000000001', FACILITATOR_URL: 'https://fac.invalid' };

const realFetch = globalThis.fetch;
before(() => {
	globalThis.fetch = async (url) => {
		if (String(url).startsWith('https://fac.invalid/supported')) return Response.json({ kinds: [{ x402Version: 1, scheme: 'exact', network: 'base' }] });
		throw new Error('network disabled in tests');
	};
});
after(() => {
	globalThis.fetch = realFetch;
});

const req = (path, init) => worker.fetch(new Request(ORIGIN + path, init), env, { waitUntil() {} });
const post = (path, body) => req(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

test('REST search over the bundled catalog', async () => {
	const r = await post('/v1/tools/search_projects', { query: catalog.projects[0].name, limit: 3 });
	assert.equal(r.status, 200);
	const body = await r.json();
	assert.ok(body.total >= 1);
	assert.equal(body.source, 'bundled projects.json');
});

test('GET works for read-only tools', async () => {
	const r = await req(`/v1/tools/get_project?name=${encodeURIComponent(catalog.projects[0].name)}`);
	assert.equal(r.status, 200);
	assert.equal((await r.json()).name, catalog.projects[0].name);
});

test('MCP over HTTP lists every tool with prices on the network tools', async () => {
	const r = await post('/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/list' });
	const { tools } = (await r.json()).result;
	assert.deepEqual(tools.map((t) => t.name).sort(), ['catalog_stats', 'check_project_site', 'get_project', 'get_project_docs', 'list_projects', 'search_projects']);
	const price = (t) => t._meta?.['x402/price'];
	const priced = tools.filter((t) => price(t) && !price(t).afterFreeTier).map((t) => t.name).sort();
	assert.deepEqual(priced, ['check_project_site', 'get_project_docs']);
	// Every other tool is free, with the $0.01 overage once the free tier is used up.
	for (const t of tools.filter((x) => !priced.includes(x.name))) assert.deepEqual(price(t), { amount: '$0.01', asset: 'USDC', networks: ['base'], afterFreeTier: true });
});

test('priced tool without trial limiter quota answers 402 with terms', async () => {
	const limited = { ...env, TRIAL_LIMITER: { limit: async () => ({ success: false }) } };
	const r = await worker.fetch(new Request(`${ORIGIN}/v1/tools/check_project_site`, { method: 'POST', body: JSON.stringify({ name: catalog.projects[0].name }) }), limited, {});
	assert.equal(r.status, 402);
	const terms = await r.json();
	assert.equal(terms.accepts[0].payTo, env.PAYTO_BASE);
	assert.equal(terms.accepts[0].maxAmountRequired, '10000');
});

test('discovery documents', async () => {
	const oa = await (await req('/openapi.json')).json();
	assert.ok(oa.paths['/v1/tools/search_projects']);
	const llms = await (await req('/llms.txt')).text();
	assert.match(llms, /npx -y @nirholas\/projects-mcp/);
	const card = await (await req('/.well-known/mcp/server-card.json')).json();
	assert.equal(card.remotes[0].url, `${ORIGIN}/mcp`);
});
