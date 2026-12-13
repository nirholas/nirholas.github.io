// Loads and queries the project catalog (projects.json) that build.mjs writes.
//
// The live copy at https://nirholas.github.io/projects.json is preferred so
// answers track the published site. The copy bundled with this package is the
// fallback when the network is unavailable, and the only source when
// NIRHOLAS_PROJECTS_OFFLINE=1.

export const SITE = 'https://nirholas.github.io';
const CACHE_MS = 10 * 60 * 1000;
const UA = 'nirholas-projects-mcp (+https://github.com/nirholas/nirholas.github.io)';

// Node passes process.env; on Workers there is no process and the defaults apply.
const env = globalThis.process?.env ?? {};

// How to read the bundled catalog: fs in Node (mcp/server.mjs), a JSON import on Workers (worker/index.mjs).
let loadBundled = async () => {
	throw new Error('no bundled catalog configured');
};
export function setBundledCatalog(fn) {
	loadBundled = fn;
}
const catalogUrl = () => env.NIRHOLAS_PROJECTS_URL || `${SITE}/projects.json`;
const offline = () => env.NIRHOLAS_PROJECTS_OFFLINE === '1';
const timeoutMs = () => Number(env.NIRHOLAS_TIMEOUT_MS) || 10000;

export class UserError extends Error {
	expose = true;
}

let cache = null; // { at, catalog, source }

function check(doc, where) {
	if (!doc || !Array.isArray(doc.projects)) throw new Error(`${where} is not a project catalog (no "projects" array)`);
	return doc;
}

export async function fetchText(url, { limit = 2_000_000 } = {}) {
	const res = await fetch(url, { headers: { 'User-Agent': UA }, redirect: 'follow', signal: AbortSignal.timeout(timeoutMs()) });
	if (!res.ok) {
		const err = new Error(`${url} answered HTTP ${res.status}`);
		err.status = res.status;
		throw err;
	}
	const text = await res.text();
	return text.length > limit ? text.slice(0, limit) : text;
}

export async function loadCatalog({ refresh = false } = {}) {
	if (!refresh && cache && Date.now() - cache.at < CACHE_MS) return cache;
	let catalog;
	let source;
	if (!offline()) {
		try {
			catalog = check(JSON.parse(await fetchText(catalogUrl())), catalogUrl());
			source = catalogUrl();
		} catch (e) {
			console.error(`[nirholas-projects] live catalog unavailable (${e.message}); using the bundled copy`);
		}
	}
	if (!catalog) {
		catalog = check(await loadBundled(), 'bundled projects.json');
		source = 'bundled projects.json';
	}
	cache = { at: Date.now(), catalog, source };
	return cache;
}

const norm = (s) => String(s || '').toLowerCase();
const words = (s) => norm(s).split(/[^a-z0-9.+#-]+/).filter(Boolean);
// Folds simple plurals so "wallet" matches "wallets" and "agents" matches "agent".
const stem = (w) => (w.length > 3 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w);

export function filterProjects(projects, { host, language, topic } = {}) {
	return projects.filter(
		(p) =>
			(!host || host === 'any' || p.host === host) &&
			(!language || norm(p.language) === norm(language)) &&
			(!topic || (p.topics || []).some((t) => norm(t) === norm(topic))),
	);
}

// Scores a project against free-text terms. Every term must match somewhere;
// matches in the name count most, then topics, then language, then the description.
function score(p, terms) {
	const name = norm(p.name);
	const nameParts = words(p.name.replace(/[-_.]/g, ' ')).map(stem);
	const topics = (p.topics || []).map(norm);
	const topicParts = topics.flatMap((x) => x.split('-')).map(stem);
	const desc = words(p.description).map(stem);
	const lang = norm(p.language);
	let total = 0;
	for (const raw of terms) {
		const t = stem(raw);
		let s = 0;
		if (name === raw) s = Math.max(s, 100);
		if (nameParts.includes(t)) s = Math.max(s, 40);
		else if (name.includes(t)) s = Math.max(s, 25);
		if (topics.includes(raw) || topicParts.includes(t)) s = Math.max(s, 20);
		else if (topics.some((x) => x.includes(t))) s = Math.max(s, 10);
		if (lang === raw) s = Math.max(s, 12);
		if (desc.includes(t)) s = Math.max(s, 8);
		else if (desc.some((w) => w.startsWith(t) && t.length >= 3)) s = Math.max(s, 4);
		if (!s) return 0;
		total += s;
	}
	if (name === terms.join('-') || name === terms.join('')) total += 100;
	return total;
}

export function searchProjects(projects, query, opts = {}) {
	const terms = words(query);
	if (!terms.length) throw new UserError('query must contain at least one word');
	return filterProjects(projects, opts)
		.map((p) => ({ p, s: score(p, terms) }))
		.filter((x) => x.s > 0)
		.sort((a, b) => b.s - a.s || b.p.stars - a.p.stars || a.p.name.localeCompare(b.p.name))
		.map((x) => ({ ...x.p, score: x.s }));
}

// Edit distance, for "did you mean" suggestions on unknown names.
function distance(a, b) {
	const dp = Array.from({ length: b.length + 1 }, (_, i) => i);
	for (let i = 1; i <= a.length; i++) {
		let prev = dp[0];
		dp[0] = i;
		for (let j = 1; j <= b.length; j++) {
			const tmp = dp[j];
			dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
			prev = tmp;
		}
	}
	return dp[b.length];
}

export function findProject(projects, name) {
	const n = norm(name).trim();
	const hit = projects.find((p) => norm(p.name) === n);
	if (hit) return hit;
	const suggestions = projects
		.map((p) => ({ name: p.name, d: norm(p.name).includes(n) ? 0 : distance(n, norm(p.name)) }))
		.filter((x) => x.d <= Math.max(2, Math.floor(n.length / 3)))
		.sort((a, b) => a.d - b.d)
		.slice(0, 5)
		.map((x) => x.name);
	throw new UserError(`No project named "${name}" in the catalog.${suggestions.length ? ` Did you mean: ${suggestions.join(', ')}?` : ' Use search_projects to find it by topic.'}`);
}

export function stats(catalog) {
	const count = (key) => {
		const m = {};
		for (const p of catalog.projects) {
			const vals = Array.isArray(p[key]) ? p[key] : [p[key] || 'unknown'];
			for (const v of vals) m[v] = (m[v] || 0) + 1;
		}
		return Object.fromEntries(Object.entries(m).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])));
	};
	const topics = count('topics');
	return {
		generated: catalog.generated,
		projects: catalog.projects.length,
		publicRepositories: catalog.publicRepositories,
		byHost: count('host'),
		byLanguage: count('language'),
		topTopics: Object.fromEntries(Object.entries(topics).slice(0, 25)),
		totalStars: catalog.projects.reduce((n, p) => n + (p.stars || 0), 0),
		mostStarred: catalog.projects.slice().sort((a, b) => b.stars - a.stars).slice(0, 5).map((p) => ({ name: p.name, stars: p.stars, url: p.url })),
	};
}

// Fetches a project's agent-facing docs: its site's llms.txt if it publishes
// one, else the README from GitHub.
export async function projectDocs(p, { source = 'auto', maxChars = 20000 } = {}) {
	const tried = [];
	const attempts = [];
	if (source === 'auto' || source === 'llms') attempts.push(['llms.txt', new URL('llms.txt', p.url).toString()]);
	if (source === 'auto' || source === 'readme') {
		const repo = p.repository.replace(/^https:\/\/github\.com\//, '');
		attempts.push(['README', `https://raw.githubusercontent.com/${repo}/HEAD/README.md`]);
	}
	for (const [kind, url] of attempts) {
		try {
			const text = await fetchText(url);
			if (kind === 'llms.txt' && /^\s*</.test(text)) throw new Error('served HTML, not llms.txt');
			const truncated = text.length > maxChars;
			return { name: p.name, kind, url, truncated, chars: text.length, text: truncated ? `${text.slice(0, maxChars)}\n\n[truncated at ${maxChars} of ${text.length} characters; raise maxChars or open ${url}]` : text };
		} catch (e) {
			tried.push(`${url}: ${e.message}`);
		}
	}
	throw new UserError(`No docs found for ${p.name}. Tried:\n${tried.join('\n')}`);
}

export async function probeSite(p) {
	const started = Date.now();
	try {
		const res = await fetch(p.url, { headers: { 'User-Agent': UA }, redirect: 'follow', signal: AbortSignal.timeout(timeoutMs()) });
		await res.body?.cancel();
		return { name: p.name, url: p.url, live: res.status === 200, status: res.status, finalUrl: res.url, ms: Date.now() - started, checkedAt: new Date().toISOString() };
	} catch (e) {
		return { name: p.name, url: p.url, live: false, status: 0, error: e.name === 'TimeoutError' ? `no answer within ${timeoutMs()} ms` : e.message, ms: Date.now() - started, checkedAt: new Date().toISOString() };
	}
}
