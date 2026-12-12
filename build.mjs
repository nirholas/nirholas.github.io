#!/usr/bin/env node
// Builds the host-root site for nirholas.github.io from live GitHub data.
//
//   node build.mjs            fetch repos, probe every homepage, write the site files
//   GITHUB_TOKEN=... node build.mjs   same, with a higher API rate limit
//
// Output (committed, served as-is by GitHub Pages): index.html, robots.txt,
// sitemap.xml, llms.txt, projects.json (the catalog that mcp/server.mjs reads).
// A project site at nirholas.github.io/<repo>/ cannot publish its own
// robots.txt (crawlers only read the one at the host root), so this repo is
// where every project sitemap gets announced.

import { readFileSync, writeFileSync } from 'node:fs';

const OWNER = 'nirholas';
const HOST = `https://${OWNER}.github.io`;
const UA = 'nirholas.github.io-build';
const headers = { 'User-Agent': UA, Accept: 'application/vnd.github+json' };
if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const plain = (s) => String(s || '').replace(/\s*[\u2013\u2014]\s*/g, ', ').replace(/\s+/g, ' ').trim();

async function allRepos() {
	const out = [];
	for (let page = 1; ; page++) {
		const res = await fetch(`https://api.github.com/users/${OWNER}/repos?type=owner&per_page=100&page=${page}`, { headers });
		if (!res.ok) throw new Error(`GitHub API ${res.status}: ${await res.text()}`);
		const batch = await res.json();
		out.push(...batch);
		if (batch.length < 100) return out;
	}
}

async function get(url) {
	try {
		const res = await fetch(url, { headers: { 'User-Agent': UA }, redirect: 'follow', signal: AbortSignal.timeout(20000) });
		return { status: res.status, url: res.url, text: res.ok ? await res.text() : '' };
	} catch {
		return { status: 0, url, text: '' };
	}
}

async function pool(items, size, fn) {
	const out = new Array(items.length);
	let next = 0;
	await Promise.all(Array.from({ length: size }, async () => {
		while (next < items.length) {
			const i = next++;
			out[i] = await fn(items[i]);
		}
	}));
	return out;
}

const normalize = (u) => {
	try {
		const url = new URL(u.trim());
		url.hash = '';
		if (!url.pathname.endsWith('/') && !/\.[a-z0-9]+$/i.test(url.pathname)) url.pathname += '/';
		return url.toString();
	} catch {
		return null;
	}
};

// exclude.json names repositories that duplicate another listed project.
const excluded = new Set(JSON.parse(readFileSync(new URL('./exclude.json', import.meta.url), 'utf8')));
const repos = (await allRepos()).filter((r) => !r.fork && !r.archived && !r.private && r.name !== `${OWNER}.github.io` && !excluded.has(r.name));
const candidates = repos
	.map((r) => ({ repo: r, home: normalize(r.homepage || '') }))
	.filter(({ home }) => home && !/^https?:\/\/(www\.)?(github\.com|npmjs\.com|t\.me)\//.test(home));

const probed = await pool(candidates, 12, async ({ repo, home }) => {
	const page = await get(home);
	const live = page.status === 200;
	const onHost = home.startsWith(`${HOST}/`);
	let sitemap = null;
	if (live && onHost) {
		const sm = await get(new URL('sitemap.xml', home).toString());
		if (sm.status === 200 && /<(urlset|sitemapindex)[\s>]/.test(sm.text)) sitemap = new URL('sitemap.xml', home).toString();
	}
	return { repo, home, live, onHost, sitemap };
});

// One entry per live URL. When several repos share a homepage (a product site
// with satellite repos), the most-starred repo is the one that names it.
const byUrl = new Map();
for (const p of probed.filter((x) => x.live)) {
	const prev = byUrl.get(p.home);
	if (!prev || p.repo.stargazers_count > prev.repo.stargazers_count) byUrl.set(p.home, p);
}
const sites = [...byUrl.values()].sort((a, b) => b.repo.stargazers_count - a.repo.stargazers_count || a.repo.name.localeCompare(b.repo.name));
const hosted = sites.filter((s) => s.onHost);
const elsewhere = sites.filter((s) => !s.onHost);
const today = new Date().toISOString().slice(0, 10);

const title = `${OWNER}: open-source projects and their live sites`;
const description = `Index of ${sites.length} open-source projects by ${OWNER} that have a live site: developer tools, MCP servers, SDKs, smart contracts and browser tools, each linked to its site and its source on GitHub.`;

const item = (s) => {
	const r = s.repo;
	const lang = r.language ? `<span class="tag">${esc(r.language)}</span>` : '';
	return `<li class="card" data-text="${esc(`${r.name} ${plain(r.description)} ${(r.topics || []).join(' ')} ${r.language || ''}`.toLowerCase())}">
<h3><a href="${esc(s.home)}">${esc(r.name)}</a></h3>
<p>${esc(plain(r.description))}</p>
<p class="meta">${lang}<span class="tag">${r.stargazers_count} stars</span><a href="${esc(r.html_url)}">Source on GitHub</a></p>
</li>`;
};

const jsonLd = {
	'@context': 'https://schema.org',
	'@type': 'CollectionPage',
	'@id': `${HOST}/`,
	url: `${HOST}/`,
	name: title,
	description,
	dateModified: today,
	author: { '@type': 'Person', name: OWNER, url: `https://github.com/${OWNER}`, sameAs: [`https://github.com/${OWNER}`, 'https://x.com/nichxbt'] },
	mainEntity: {
		'@type': 'ItemList',
		numberOfItems: sites.length,
		itemListElement: sites.map((s, i) => ({
			'@type': 'ListItem',
			position: i + 1,
			item: { '@type': 'SoftwareSourceCode', name: s.repo.name, description: plain(s.repo.description), url: s.home, codeRepository: s.repo.html_url, ...(s.repo.language ? { programmingLanguage: s.repo.language } : {}) },
		})),
	},
};

const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<link rel="canonical" href="${HOST}/">
<meta property="og:type" content="website">
<meta property="og:url" content="${HOST}/">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:image" content="https://github.com/${OWNER}.png?size=460">
<meta name="twitter:card" content="summary">
<meta name="twitter:site" content="@nichxbt">
<meta name="twitter:title" content="${esc(title)}">
<meta name="twitter:description" content="${esc(description)}">
<meta name="twitter:image" content="https://github.com/${OWNER}.png?size=460">
<link rel="icon" href="https://github.com/${OWNER}.png?size=64">
<link rel="alternate" type="text/plain" href="${HOST}/llms.txt" title="llms.txt">
<link rel="alternate" type="application/json" href="${HOST}/projects.json" title="Project catalog (JSON)">
<script type="application/ld+json">${JSON.stringify(jsonLd).replace(/</g, '\\u003c')}</script>
<style>
:root{color-scheme:light dark;--bg:#fbfbfa;--fg:#17181a;--muted:#5d6168;--line:#e2e3e6;--card:#fff;--accent:#0b57d0;--focus:#0b57d0}
@media (prefers-color-scheme:dark){:root{--bg:#0f1012;--fg:#eceef1;--muted:#a0a5ad;--line:#26292e;--card:#16181b;--accent:#8ab4f8;--focus:#8ab4f8}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.55 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{max-width:1120px;margin:0 auto;padding:48px 20px 72px}
h1{font-size:clamp(1.7rem,4vw,2.4rem);line-height:1.15;margin:0 0 12px;letter-spacing:-.02em}
h2{font-size:1.25rem;margin:44px 0 6px}
.lede{color:var(--muted);max-width:68ch;margin:0 0 24px}
.sub{color:var(--muted);margin:0 0 16px;max-width:68ch}
a{color:var(--accent);text-underline-offset:3px}
a:hover{text-decoration-thickness:2px}
a:focus-visible,input:focus-visible{outline:2px solid var(--focus);outline-offset:2px;border-radius:4px}
label{display:block;font-weight:600;margin-bottom:6px}
input[type=search]{width:100%;max-width:440px;padding:10px 12px;font:inherit;color:inherit;background:var(--card);border:1px solid var(--line);border-radius:8px}
input[type=search]:hover{border-color:var(--muted)}
#count{color:var(--muted);font-size:.9rem;margin:8px 0 0;min-height:1.4em}
ul.grid{list-style:none;padding:0;margin:0;display:grid;gap:12px;grid-template-columns:repeat(auto-fill,minmax(300px,1fr))}
.card{background:var(--card);border:1px solid var(--line);border-radius:10px;padding:14px 16px;transition:border-color .15s ease}
.card:hover{border-color:var(--muted)}
.card h3{font-size:1rem;margin:0 0 4px;overflow-wrap:anywhere}
.card p{margin:0 0 8px;font-size:.92rem;color:var(--muted)}
.card .meta{display:flex;flex-wrap:wrap;gap:8px;align-items:center;margin:0;font-size:.82rem}
.tag{border:1px solid var(--line);border-radius:999px;padding:1px 8px}
.empty{color:var(--muted);padding:20px 0}
footer{margin-top:56px;padding-top:20px;border-top:1px solid var(--line);color:var(--muted);font-size:.9rem}
[hidden]{display:none!important}
</style>
</head>
<body>
<main>
<h1>Open-source projects by ${OWNER}</h1>
<p class="lede">${sites.length} projects with a live site, each linked to the site and to its source. ${hosted.length} are hosted here on ${OWNER}.github.io, ${elsewhere.length} on their own domains. All ${repos.length} public repositories are on <a href="https://github.com/${OWNER}?tab=repositories">GitHub</a>.</p>
<label for="q">Filter projects</label>
<input id="q" type="search" placeholder="Name, topic or language" autocomplete="off">
<p id="count" role="status" aria-live="polite"></p>
<section>
<h2>Sites on their own domains</h2>
<p class="sub">Products and tools with a dedicated site.</p>
<ul class="grid">
${elsewhere.map(item).join('\n')}
</ul>
</section>
<section>
<h2>Project sites on this host</h2>
<p class="sub">Documentation and demo sites published from each repository with GitHub Pages.</p>
<ul class="grid">
${hosted.map(item).join('\n')}
</ul>
</section>
<p class="empty" id="empty" hidden>No project matches that filter. Clear the box to see all ${sites.length}, or search <a href="https://github.com/${OWNER}?tab=repositories">every repository on GitHub</a>.</p>
<footer>
<p>Built from live GitHub data on ${today}. Machine-readable versions: <a href="/llms.txt">llms.txt</a>, <a href="/projects.json">projects.json</a>, <a href="/sitemap.xml">sitemap.xml</a>. Agents can query this index through its <a href="https://github.com/${OWNER}/${OWNER}.github.io#use-it-from-an-ai-agent">MCP server</a>. Source: <a href="https://github.com/${OWNER}/${OWNER}.github.io">${OWNER}/${OWNER}.github.io</a>. Author: <a href="https://github.com/${OWNER}">github.com/${OWNER}</a>, <a href="https://x.com/nichxbt">x.com/nichxbt</a>.</p>
</footer>
</main>
<script>
(function(){
var q=document.getElementById('q'),cards=[].slice.call(document.querySelectorAll('.card')),count=document.getElementById('count'),empty=document.getElementById('empty'),sections=[].slice.call(document.querySelectorAll('section'));
function run(){
var terms=q.value.toLowerCase().split(/\\s+/).filter(Boolean),shown=0;
cards.forEach(function(c){var t=c.getAttribute('data-text'),ok=terms.every(function(x){return t.indexOf(x)!==-1});c.hidden=!ok;if(ok)shown++});
sections.forEach(function(s){s.hidden=!s.querySelector('.card:not([hidden])')});
empty.hidden=shown!==0;
count.textContent=terms.length?shown+' of '+cards.length+' projects':'';
}
q.addEventListener('input',run);
})();
</script>
</body>
</html>
`;

const robots = `# Host-root robots.txt for ${HOST}
# Search engines and AI crawlers are welcome on every project site on this host.
User-agent: *
Allow: /

Sitemap: ${HOST}/sitemap.xml
${hosted.filter((s) => s.sitemap).map((s) => `Sitemap: ${s.sitemap}`).join('\n')}
`;

// The root sitemap lists this page and the landing page of every project site
// on this host. Project sites that publish their own sitemap are announced in
// robots.txt, which is the cross-directory mechanism the sitemap protocol allows.
const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
<url><loc>${HOST}/</loc><lastmod>${today}</lastmod></url>
${hosted.map((s) => `<url><loc>${esc(s.home)}</loc></url>`).join('\n')}
</urlset>
`;

const llmsLine = (s) => `- [${s.repo.name}](${s.home}): ${plain(s.repo.description)} Source: ${s.repo.html_url}`;
const llms = `# ${OWNER}: open-source projects

> ${description}

Built from live GitHub data on ${today}. Every link below returned HTTP 200 at build time.

## Sites on their own domains

${elsewhere.map(llmsLine).join('\n')}

## Project sites on ${OWNER}.github.io

${hosted.map(llmsLine).join('\n')}

## For agents

- [projects.json](${HOST}/projects.json): this index as JSON (name, description, site, repository, stars, language, topics).
- [MCP server](https://github.com/${OWNER}/${OWNER}.github.io#use-it-from-an-ai-agent): search and look up these projects from Claude, Cursor, Codex, Gemini CLI or any MCP client with \`npx -y github:${OWNER}/${OWNER}.github.io\`.

## More

- [All repositories](https://github.com/${OWNER}?tab=repositories): every public repository, including those without a site.
`;

// Machine-readable catalog for agents. mcp/server.mjs reads this file (live from
// the site, or the bundled copy) to answer search and lookup calls.
const projects = {
	owner: OWNER,
	generated: today,
	source: `https://github.com/${OWNER}/${OWNER}.github.io`,
	publicRepositories: repos.length,
	projects: sites.map((s) => ({
		name: s.repo.name,
		description: plain(s.repo.description),
		url: s.home,
		repository: s.repo.html_url,
		stars: s.repo.stargazers_count,
		language: s.repo.language || null,
		topics: s.repo.topics || [],
		host: s.onHost ? 'github-pages' : 'own-domain',
		sitemap: s.sitemap,
		updated: (s.repo.pushed_at || '').slice(0, 10) || null,
	})),
};

const out = (name) => new URL(`./${name}`, import.meta.url);
writeFileSync(out('index.html'), html);
writeFileSync(out('robots.txt'), robots);
writeFileSync(out('sitemap.xml'), sitemap);
writeFileSync(out('llms.txt'), llms);
writeFileSync(out('projects.json'), `${JSON.stringify(projects, null, '\t')}\n`);
const dead = probed.filter((x) => !x.live);
console.log(`${sites.length} live sites (${hosted.length} on ${OWNER}.github.io, ${elsewhere.length} elsewhere), ${hosted.filter((s) => s.sitemap).length} project sitemaps announced`);
if (dead.length) console.log(`skipped ${dead.length} homepages that did not return 200:\n${dead.map((d) => `  ${d.repo.name}: ${d.home}`).join('\n')}`);
