// End-to-end tests: spawn the server over stdio and speak MCP to it.
// Offline by default (bundled catalog); set MCP_TEST_LIVE=1 to also hit the network.
//
//   npm test        (MCP_TEST_LIVE=1 npm test for the network tools)

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';

const live = process.env.MCP_TEST_LIVE === '1';
const catalog = JSON.parse(readFileSync(new URL('../projects.json', import.meta.url), 'utf8'));
let child;
let nextId = 1;
const waiting = new Map();

function rpc(method, params) {
	const id = nextId++;
	child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
	return new Promise((resolve, reject) => {
		waiting.set(id, resolve);
		setTimeout(() => reject(new Error(`timeout waiting for ${method}`)), 30000).unref();
	});
}
const call = async (name, args = {}) => (await rpc('tools/call', { name, arguments: args })).result;

before(async () => {
	child = spawn(process.execPath, [new URL('./server.mjs', import.meta.url).pathname], {
		env: { ...process.env, NIRHOLAS_PROJECTS_OFFLINE: live ? '0' : '1' },
		stdio: ['pipe', 'pipe', 'pipe'],
	});
	let buf = '';
	child.stdout.setEncoding('utf8');
	child.stdout.on('data', (d) => {
		buf += d;
		let nl;
		while ((nl = buf.indexOf('\n')) !== -1) {
			const msg = JSON.parse(buf.slice(0, nl));
			buf = buf.slice(nl + 1);
			waiting.get(msg.id)?.(msg);
			waiting.delete(msg.id);
		}
	});
	const init = await rpc('initialize', { protocolVersion: '2025-11-25', capabilities: {}, clientInfo: { name: 'test', version: '0' } });
	assert.equal(init.result.protocolVersion, '2025-11-25');
	child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
});

after(() => child.kill());

test('advertises tools, resources and prompts', async () => {
	const { result } = await rpc('tools/list');
	const names = result.tools.map((t) => t.name).sort();
	assert.deepEqual(names, ['catalog_stats', 'check_project_site', 'get_project', 'get_project_docs', 'list_projects', 'search_projects']);
	for (const t of result.tools) {
		assert.equal(t.inputSchema.type, 'object', t.name);
		assert.ok(t.description.length > 40, `${t.name} needs a real description`);
		assert.equal(t.annotations.readOnlyHint, true, t.name);
		assert.ok(t.outputSchema, `${t.name} has an outputSchema`);
	}
	assert.equal((await rpc('resources/list')).result.resources.length, 2);
	assert.equal((await rpc('resources/templates/list')).result.resourceTemplates.length, 1);
	assert.equal((await rpc('prompts/list')).result.prompts.length, 2);
});

test('negotiates an older protocol version and drops structured output for it', async () => {
	// A second server, so the shared one stays on the latest version.
	const old = spawn(process.execPath, [new URL('./server.mjs', import.meta.url).pathname], { env: { ...process.env, NIRHOLAS_PROJECTS_OFFLINE: '1' } });
	const lines = [];
	old.stdout.setEncoding('utf8');
	old.stdout.on('data', (d) => lines.push(...d.split('\n').filter(Boolean)));
	old.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'old', version: '0' } } })}\n`);
	old.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' })}\n`);
	old.stdin.end();
	await new Promise((r) => old.on('exit', r));
	const [init, list] = lines.map((l) => JSON.parse(l));
	assert.equal(init.result.protocolVersion, '2024-11-05');
	assert.ok(list.result.tools.every((t) => !t.outputSchema));
});

test('unknown protocol version falls back to the latest supported', async () => {
	const r = await rpc('initialize', { protocolVersion: '1999-01-01', capabilities: {}, clientInfo: { name: 't', version: '0' } });
	assert.equal(r.result.protocolVersion, '2025-11-25');
});

test('search_projects ranks an exact name first', async () => {
	const r = await call('search_projects', { query: 'pump-fun-sdk' });
	assert.equal(r.isError, undefined);
	assert.equal(r.structuredContent.projects[0].name, 'pump-fun-sdk');
});

test('search_projects requires every word and honours filters', async () => {
	const r = await call('search_projects', { query: 'solana mcp', limit: 100 });
	assert.ok(r.structuredContent.total > 0);
	for (const p of r.structuredContent.projects) {
		const hay = `${p.name} ${p.description} ${p.topics.join(' ')} ${p.language}`.toLowerCase();
		assert.ok(hay.includes('solana') && hay.includes('mcp'), p.name);
	}
	const own = await call('search_projects', { query: 'mcp', host: 'own-domain', limit: 100 });
	assert.ok(own.structuredContent.projects.every((p) => p.host === 'own-domain'));
});

test('search_projects reports no match without erroring', async () => {
	const r = await call('search_projects', { query: 'zzqxnotathing' });
	assert.equal(r.isError, undefined);
	assert.equal(r.structuredContent.total, 0);
	assert.match(r.content[0].text, /No project matches/);
});

test('list_projects paginates and sorts', async () => {
	const a = await call('list_projects', { limit: 5 });
	assert.equal(a.structuredContent.total, catalog.projects.length);
	assert.equal(a.structuredContent.returned, 5);
	const stars = a.structuredContent.projects.map((p) => p.stars);
	assert.deepEqual(stars, [...stars].sort((x, y) => y - x));
	const b = await call('list_projects', { limit: 5, offset: 5 });
	assert.notEqual(b.structuredContent.projects[0].name, a.structuredContent.projects[0].name);
	const ts = await call('list_projects', { language: 'TypeScript', limit: 200 });
	assert.ok(ts.structuredContent.projects.every((p) => p.language === 'TypeScript'));
});

test('get_project is case-insensitive and suggests near misses', async () => {
	const r = await call('get_project', { name: 'xactions' });
	assert.equal(r.structuredContent.name, 'XActions');
	const miss = await call('get_project', { name: 'pump-fun-skd' });
	assert.equal(miss.isError, true);
	assert.match(miss.content[0].text, /Did you mean: .*pump-fun-sdk/);
});

test('invalid arguments come back as a tool error, not a crash', async () => {
	const r = await call('list_projects', { limit: 0 });
	assert.equal(r.isError, true);
	assert.match(r.content[0].text, /limit must be >= 1/);
	const extra = await call('get_project', { name: 'x', bogus: 1 });
	assert.equal(extra.isError, true);
	const unknown = await rpc('tools/call', { name: 'nope', arguments: {} });
	assert.equal(unknown.error.code, -32602);
});

test('catalog_stats adds up', async () => {
	const r = await call('catalog_stats');
	const s = r.structuredContent;
	assert.equal(s.projects, catalog.projects.length);
	assert.equal(Object.values(s.byHost).reduce((a, b) => a + b, 0), s.projects);
	assert.equal(s.source, live ? 'https://nirholas.github.io/projects.json' : 'bundled projects.json');
});

test('resources and templates read', async () => {
	const r = await rpc('resources/read', { uri: 'https://nirholas.github.io/projects.json' });
	assert.equal(JSON.parse(r.result.contents[0].text).projects.length, catalog.projects.length);
	const one = await rpc('resources/read', { uri: 'nirholas-project://agenti' });
	assert.equal(JSON.parse(one.result.contents[0].text).name, 'agenti');
	const missing = await rpc('resources/read', { uri: 'nirholas-project://definitely-not-here' });
	assert.ok(missing.error);
});

test('prompts render with their arguments', async () => {
	const r = await rpc('prompts/get', { name: 'find-project-for-task', arguments: { task: 'pay for an API with USDC' } });
	assert.match(r.result.messages[0].content.text, /pay for an API with USDC/);
	const bad = await rpc('prompts/get', { name: 'project-briefing', arguments: {} });
	assert.equal(bad.error.code, -32602);
});

test('protocol errors: unknown method, bad JSON, ping', async () => {
	assert.equal((await rpc('nope/nope')).error.code, -32601);
	assert.deepEqual((await rpc('ping')).result, {});
	const parse = new Promise((resolve) => waiting.set(null, resolve));
	child.stdin.write('{not json\n');
	assert.equal((await parse).error.code, -32700);
});

test('network tools', { skip: !live && 'set MCP_TEST_LIVE=1 to run' }, async () => {
	const docs = await call('get_project_docs', { name: 'agenti', maxChars: 2000 });
	assert.equal(docs.isError, undefined, docs.content[0].text);
	assert.ok(docs.structuredContent.text.length > 100);
	const site = await call('check_project_site', { name: 'XActions' });
	assert.equal(typeof site.structuredContent.live, 'boolean');
});
