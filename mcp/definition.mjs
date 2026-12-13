// nirholas-projects server definition: tools, resources and prompts over the
// project index at https://nirholas.github.io/. Runtime-agnostic: served over
// stdio by mcp/server.mjs (npm) and over HTTP by worker/index.mjs (Cloudflare).

import { defineServer } from '@nirholas/agent-api-kit';
import pkg from '../package.json' with { type: 'json' };
import { SITE, loadCatalog, filterProjects, searchProjects, findProject, stats, projectDocs, probeSite, fetchText } from './catalog.mjs';

const HOSTS = ['any', 'own-domain', 'github-pages'];
const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true };

const projectSchema = {
	type: 'object',
	properties: {
		name: { type: 'string' },
		description: { type: 'string' },
		url: { type: 'string', description: 'Live site' },
		repository: { type: 'string', description: 'Source on GitHub' },
		stars: { type: 'integer' },
		language: { type: ['string', 'null'] },
		topics: { type: 'array', items: { type: 'string' } },
		host: { type: 'string', enum: ['own-domain', 'github-pages'] },
		sitemap: { type: ['string', 'null'] },
		updated: { type: ['string', 'null'], description: 'Date of the last push (YYYY-MM-DD)' },
	},
	required: ['name', 'description', 'url', 'repository'],
};

const listOutput = {
	type: 'object',
	properties: {
		total: { type: 'integer', description: 'Matches before offset and limit' },
		returned: { type: 'integer' },
		source: { type: 'string', description: 'Where the catalog was read from' },
		generated: { type: 'string', description: 'Date the catalog was built' },
		projects: { type: 'array', items: projectSchema },
	},
	required: ['total', 'returned', 'projects'],
};

const filters = {
	host: { type: 'string', enum: HOSTS, default: 'any', description: 'own-domain: products with their own domain. github-pages: project sites on nirholas.github.io.' },
	language: { type: 'string', description: 'Primary language as GitHub reports it, e.g. TypeScript, Python, Rust, Solidity, HTML.' },
	topic: { type: 'string', description: 'Exact GitHub topic, e.g. mcp-server, solana, x402.' },
};

const line = (p) => `- ${p.name} (${p.stars}★${p.language ? `, ${p.language}` : ''}): ${p.description}\n  site: ${p.url}\n  source: ${p.repository}`;
const listText = (head, items) => (items.length ? `${head}\n\n${items.map(line).join('\n')}` : head);

const tools = [
	{
		name: 'search_projects',
		title: 'Search projects',
		description:
			'Find nirholas open-source projects by what they do. Free-text search over names, topics, languages and descriptions; every word must match. Use it to answer "is there a tool/SDK/MCP server for X?". Returns matches ranked by relevance, then stars.',
		inputSchema: {
			type: 'object',
			properties: {
				query: { type: 'string', minLength: 1, maxLength: 200, description: 'What you are looking for, e.g. "solana vanity address", "x402 payments mcp", "3d avatar".' },
				host: filters.host,
				language: filters.language,
				limit: { type: 'integer', minimum: 1, maximum: 100, default: 10 },
			},
			required: ['query'],
			additionalProperties: false,
		},
		outputSchema: listOutput,
		annotations: { ...READ_ONLY, openWorldHint: true },
		async handler({ query, host, language, limit }) {
			const { catalog, source } = await loadCatalog();
			const all = searchProjects(catalog.projects, query, { host, language });
			const projects = all.slice(0, limit);
			const data = { total: all.length, returned: projects.length, source, generated: catalog.generated, projects };
			const head = all.length ? `${all.length} project(s) match "${query}"${all.length > limit ? `; showing the top ${limit}` : ''}.` : `No project matches "${query}". Try fewer or broader words, or list_projects with a topic.`;
			return { data, text: listText(head, projects) };
		},
	},
	{
		name: 'list_projects',
		title: 'List projects',
		description: 'Browse the catalog of nirholas projects that have a live site, with optional filters by host, language or GitHub topic, sorted by stars, name or most recently updated. Paginate with offset and limit.',
		inputSchema: {
			type: 'object',
			properties: {
				...filters,
				sort: { type: 'string', enum: ['stars', 'name', 'updated'], default: 'stars' },
				offset: { type: 'integer', minimum: 0, default: 0 },
				limit: { type: 'integer', minimum: 1, maximum: 200, default: 50 },
			},
			additionalProperties: false,
		},
		outputSchema: listOutput,
		annotations: { ...READ_ONLY, openWorldHint: true },
		async handler({ host, language, topic, sort, offset, limit }) {
			const { catalog, source } = await loadCatalog();
			const sorters = {
				stars: (a, b) => b.stars - a.stars || a.name.localeCompare(b.name),
				name: (a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }),
				updated: (a, b) => String(b.updated).localeCompare(String(a.updated)) || a.name.localeCompare(b.name),
			};
			const all = filterProjects(catalog.projects, { host, language, topic }).sort(sorters[sort]);
			const projects = all.slice(offset, offset + limit);
			const data = { total: all.length, returned: projects.length, source, generated: catalog.generated, projects };
			const more = offset + projects.length < all.length ? ` Next page: offset ${offset + projects.length}.` : '';
			return { data, text: listText(`${all.length} project(s); showing ${projects.length} from offset ${offset}, sorted by ${sort}.${more}`, projects) };
		},
	},
	{
		name: 'get_project',
		title: 'Get project',
		description: 'Look up one project by its exact repository name (case-insensitive): description, live site, GitHub source, stars, language, topics, sitemap. Suggests close names when there is no exact match.',
		inputSchema: {
			type: 'object',
			properties: { name: { type: 'string', minLength: 1, maxLength: 100, description: 'Repository name, e.g. "pump-fun-sdk" or "XActions".' } },
			required: ['name'],
			additionalProperties: false,
		},
		outputSchema: projectSchema,
		annotations: { ...READ_ONLY, openWorldHint: true },
		async handler({ name }) {
			const { catalog } = await loadCatalog();
			const p = findProject(catalog.projects, name);
			return { data: p, text: `${line(p)}${p.topics?.length ? `\n  topics: ${p.topics.join(', ')}` : ''}${p.updated ? `\n  last push: ${p.updated}` : ''}` };
		},
	},
	{
		name: 'get_project_docs',
		title: 'Get project docs',
		description:
			"Fetch a project's documentation so you can explain or use it: the site's llms.txt when it publishes one, otherwise the README from GitHub. Use after search_projects or get_project when you need install steps, APIs or examples.",
		inputSchema: {
			type: 'object',
			properties: {
				name: { type: 'string', minLength: 1, maxLength: 100, description: 'Repository name.' },
				source: { type: 'string', enum: ['auto', 'llms', 'readme'], default: 'auto', description: 'auto tries llms.txt, then the README.' },
				maxChars: { type: 'integer', minimum: 1000, maximum: 200000, default: 20000 },
			},
			required: ['name'],
			additionalProperties: false,
		},
		outputSchema: {
			type: 'object',
			properties: { name: { type: 'string' }, kind: { type: 'string', enum: ['llms.txt', 'README'] }, url: { type: 'string' }, chars: { type: 'integer' }, truncated: { type: 'boolean' }, text: { type: 'string' } },
			required: ['name', 'kind', 'url', 'text'],
		},
		annotations: { ...READ_ONLY, openWorldHint: true },
		price: '$0.01', // hosted API only: fetches third-party docs; free locally over stdio
		async handler({ name, source, maxChars }) {
			const { catalog } = await loadCatalog();
			const docs = await projectDocs(findProject(catalog.projects, name), { source, maxChars });
			return { data: docs, text: `# ${docs.name} (${docs.kind}, ${docs.url})\n\n${docs.text}` };
		},
	},
	{
		name: 'check_project_site',
		title: 'Check project site',
		description: "Request a project's live site right now and report whether it answers HTTP 200, the final URL after redirects, and the response time. Only sites in the catalog can be checked.",
		inputSchema: {
			type: 'object',
			properties: { name: { type: 'string', minLength: 1, maxLength: 100, description: 'Repository name.' } },
			required: ['name'],
			additionalProperties: false,
		},
		outputSchema: {
			type: 'object',
			properties: { name: { type: 'string' }, url: { type: 'string' }, live: { type: 'boolean' }, status: { type: 'integer' }, finalUrl: { type: 'string' }, ms: { type: 'integer' }, error: { type: 'string' }, checkedAt: { type: 'string' } },
			required: ['name', 'url', 'live', 'status'],
		},
		annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: true },
		price: '$0.01', // hosted API only: makes a live request; free locally over stdio
		async handler({ name }) {
			const { catalog } = await loadCatalog();
			const r = await probeSite(findProject(catalog.projects, name));
			const text = r.live ? `${r.name} is up: ${r.url} answered 200 in ${r.ms} ms${r.finalUrl !== r.url ? ` (redirected to ${r.finalUrl})` : ''}.` : `${r.name} is not answering 200: ${r.url} gave ${r.status ? `HTTP ${r.status}` : r.error}.`;
			return { data: r, text };
		},
	},
	{
		name: 'catalog_stats',
		title: 'Catalog stats',
		description: 'Summarize the catalog: how many projects have a live site, split by host and language, the most common topics, total stars, the most-starred projects, and when the catalog was built.',
		inputSchema: { type: 'object', properties: { refresh: { type: 'boolean', default: false, description: 'Re-download the catalog instead of using the 10-minute cache.' } }, additionalProperties: false },
		outputSchema: {
			type: 'object',
			properties: { generated: { type: 'string' }, projects: { type: 'integer' }, publicRepositories: { type: 'integer' }, byHost: { type: 'object' }, byLanguage: { type: 'object' }, topTopics: { type: 'object' }, totalStars: { type: 'integer' }, mostStarred: { type: 'array' }, source: { type: 'string' } },
			required: ['projects'],
		},
		annotations: { ...READ_ONLY, openWorldHint: true },
		async handler({ refresh }) {
			const { catalog, source } = await loadCatalog({ refresh });
			const s = { ...stats(catalog), source };
			const text = [
				`${s.projects} projects with a live site (of ${s.publicRepositories} public repositories), catalog built ${s.generated}, read from ${source}.`,
				`By host: ${Object.entries(s.byHost).map(([k, v]) => `${k} ${v}`).join(', ')}.`,
				`By language: ${Object.entries(s.byLanguage).slice(0, 8).map(([k, v]) => `${k} ${v}`).join(', ')}.`,
				`Top topics: ${Object.keys(s.topTopics).slice(0, 12).join(', ')}.`,
				`Most starred: ${s.mostStarred.map((p) => `${p.name} (${p.stars})`).join(', ')}.`,
			].join('\n');
			return { data: s, text };
		},
	},
];

const resources = [
	{
		uri: `${SITE}/projects.json`,
		name: 'projects.json',
		title: 'Project catalog',
		description: 'Every nirholas project with a live site, as JSON: name, description, site, repository, stars, language, topics.',
		mimeType: 'application/json',
		read: async () => JSON.stringify((await loadCatalog()).catalog, null, 2),
	},
	{
		uri: `${SITE}/llms.txt`,
		name: 'llms.txt',
		title: 'Project index for LLMs',
		description: 'The same index as Markdown, split into products on their own domains and project sites on nirholas.github.io.',
		mimeType: 'text/markdown',
		read: () => fetchText(`${SITE}/llms.txt`),
	},
];

const resourceTemplates = [
	{
		uriTemplate: 'nirholas-project://{name}',
		name: 'project',
		title: 'One project',
		description: 'A single catalog entry by repository name, as JSON.',
		mimeType: 'application/json',
		match: (uri) => /^nirholas-project:\/\/([^/?#]+)$/.exec(uri)?.[1],
		read: async (name) => JSON.stringify(findProject((await loadCatalog()).catalog.projects, decodeURIComponent(name)), null, 2),
	},
];

const prompts = [
	{
		name: 'find-project-for-task',
		title: 'Find a project for a task',
		description: 'Pick the nirholas project that best fits a task and explain how to start using it.',
		arguments: [{ name: 'task', description: 'What you want to get done, e.g. "give my agent a Solana wallet".', required: true }],
		render: ({ task }) => [
			{
				role: 'user',
				content: {
					type: 'text',
					text: `I want to: ${task}\n\nUse search_projects (try two or three phrasings) to find nirholas projects that fit. For the best one or two candidates, call get_project_docs and read how to install and use them. Then recommend one, say why it fits better than the alternatives you saw, and give the first concrete steps with links to its site and source. If nothing fits, say so plainly.`,
				},
			},
		],
	},
	{
		name: 'project-briefing',
		title: 'Project briefing',
		description: 'Summarize one project: what it is, who it is for, how to install it, and whether its site is up.',
		arguments: [{ name: 'name', description: 'Repository name.', required: true }],
		render: ({ name }) => [
			{
				role: 'user',
				content: {
					type: 'text',
					text: `Brief me on the nirholas project "${name}". Call get_project, get_project_docs and check_project_site. Then write: what it does in one sentence, who it is for, how to install or try it, its main features, and whether the site is up right now. Link the site and the source.`,
				},
			},
		],
	},
];

export default defineServer({
	name: 'nirholas-projects',
	title: 'nirholas projects',
	version: pkg.version,
	description: pkg.description,
	homepage: 'https://nirholas.github.io/',
	repository: 'https://github.com/nirholas/nirholas.github.io',
	npm: pkg.name,
	license: pkg.license,
	instructions:
		'Catalog of the open-source projects by nirholas (github.com/nirholas) that have a live site: MCP servers, SDKs, CLIs, smart contracts and web tools, many for crypto, Solana, x402 payments and AI agents. Use search_projects to find a project by what it does, get_project for one entry, get_project_docs to read its llms.txt or README before explaining how to use it, check_project_site to see if a site is up, and catalog_stats for an overview. All tools are read-only.',
	tools,
	resources,
	resourceTemplates,
	prompts,
});

