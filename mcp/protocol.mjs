// Dependency-free Model Context Protocol server over stdio.
//
// Speaks newline-delimited JSON-RPC 2.0 on stdin/stdout, as the MCP stdio
// transport requires. Implements initialize, ping, tools, resources, resource
// templates and prompts. Logs go to stderr only: stdout carries protocol
// messages and nothing else.

const SUPPORTED_VERSIONS = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const STRUCTURED_FROM = '2025-06-18'; // outputSchema and structuredContent

export class McpError extends Error {
	constructor(code, message, data) {
		super(message);
		this.code = code;
		this.data = data;
	}
}

export const INVALID_PARAMS = -32602;
const PARSE_ERROR = -32700;
const INVALID_REQUEST = -32600;
const METHOD_NOT_FOUND = -32601;
const INTERNAL_ERROR = -32603;
const RESOURCE_NOT_FOUND = -32002;

// Checks arguments against the subset of JSON Schema used in tool inputSchemas:
// type, required, properties, enum, minimum, maximum, minLength, maxLength,
// additionalProperties: false. Returns an error string or null.
export function validate(schema, value, path = 'arguments') {
	if (!schema) return null;
	const t = schema.type;
	if (t === 'object') {
		if (typeof value !== 'object' || value === null || Array.isArray(value)) return `${path} must be an object`;
		for (const key of schema.required || []) if (!(key in value)) return `${path}.${key} is required`;
		for (const [key, v] of Object.entries(value)) {
			const sub = schema.properties?.[key];
			if (!sub) {
				if (schema.additionalProperties === false) return `${path}.${key} is not a known argument`;
				continue;
			}
			const err = validate(sub, v, `${path}.${key}`);
			if (err) return err;
		}
		return null;
	}
	if (t === 'string') {
		if (typeof value !== 'string') return `${path} must be a string`;
		if (schema.minLength != null && value.length < schema.minLength) return `${path} must be at least ${schema.minLength} characters`;
		if (schema.maxLength != null && value.length > schema.maxLength) return `${path} must be at most ${schema.maxLength} characters`;
	} else if (t === 'integer' || t === 'number') {
		if (typeof value !== 'number' || Number.isNaN(value) || (t === 'integer' && !Number.isInteger(value))) return `${path} must be ${t === 'integer' ? 'an integer' : 'a number'}`;
		if (schema.minimum != null && value < schema.minimum) return `${path} must be >= ${schema.minimum}`;
		if (schema.maximum != null && value > schema.maximum) return `${path} must be <= ${schema.maximum}`;
	} else if (t === 'boolean') {
		if (typeof value !== 'boolean') return `${path} must be a boolean`;
	} else if (t === 'array') {
		if (!Array.isArray(value)) return `${path} must be an array`;
		for (let i = 0; i < value.length; i++) {
			const err = validate(schema.items, value[i], `${path}[${i}]`);
			if (err) return err;
		}
	}
	if (schema.enum && !schema.enum.includes(value)) return `${path} must be one of: ${schema.enum.join(', ')}`;
	return null;
}

// Fills in schema defaults for missing top-level arguments.
function withDefaults(schema, args) {
	const out = { ...args };
	for (const [key, sub] of Object.entries(schema?.properties || {})) if (!(key in out) && 'default' in sub) out[key] = sub.default;
	return out;
}

const compareVersions = (a, b) => (a < b ? -1 : a > b ? 1 : 0); // ISO dates compare as strings

export function createServer({ name, title, version, instructions, tools = [], resources = [], resourceTemplates = [], prompts = [] }) {
	const toolMap = new Map(tools.map((t) => [t.name, t]));
	const promptMap = new Map(prompts.map((p) => [p.name, p]));
	let protocolVersion = SUPPORTED_VERSIONS[0];

	const structured = () => compareVersions(protocolVersion, STRUCTURED_FROM) >= 0;

	const handlers = {
		initialize(params = {}) {
			const requested = params.protocolVersion;
			protocolVersion = SUPPORTED_VERSIONS.includes(requested) ? requested : SUPPORTED_VERSIONS[0];
			const capabilities = {};
			if (tools.length) capabilities.tools = { listChanged: false };
			if (resources.length || resourceTemplates.length) capabilities.resources = { listChanged: false, subscribe: false };
			if (prompts.length) capabilities.prompts = { listChanged: false };
			return {
				protocolVersion,
				capabilities,
				serverInfo: { name, version, ...(title ? { title } : {}) },
				...(instructions ? { instructions } : {}),
			};
		},
		ping: () => ({}),
		'tools/list': () => ({
			tools: tools.map(({ name: n, title: tt, description, inputSchema, outputSchema, annotations }) => ({
				name: n,
				...(tt ? { title: tt } : {}),
				description,
				inputSchema,
				...(outputSchema && structured() ? { outputSchema } : {}),
				...(annotations ? { annotations } : {}),
			})),
		}),
		async 'tools/call'(params = {}) {
			const tool = toolMap.get(params.name);
			if (!tool) throw new McpError(INVALID_PARAMS, `Unknown tool: ${params.name}`);
			const args = withDefaults(tool.inputSchema, params.arguments || {});
			const err = validate(tool.inputSchema, args);
			if (err) return { content: [{ type: 'text', text: `Invalid arguments: ${err}` }], isError: true };
			try {
				const result = await tool.handler(args);
				const text = typeof result.text === 'string' ? result.text : JSON.stringify(result.data, null, 2);
				return {
					content: [{ type: 'text', text }],
					...(result.data !== undefined && structured() && tool.outputSchema ? { structuredContent: result.data } : {}),
				};
			} catch (e) {
				return { content: [{ type: 'text', text: e instanceof McpError || e?.expose ? e.message : `Error: ${e?.message || e}` }], isError: true };
			}
		},
		'resources/list': () => ({ resources: resources.map(({ read, ...meta }) => meta) }),
		'resources/templates/list': () => ({ resourceTemplates: resourceTemplates.map(({ match, read, ...meta }) => meta) }),
		async 'resources/read'(params = {}) {
			const uri = params.uri;
			const fixed = resources.find((r) => r.uri === uri);
			if (fixed) return { contents: [{ uri, mimeType: fixed.mimeType, text: await fixed.read() }] };
			for (const t of resourceTemplates) {
				const m = t.match(uri);
				if (m) return { contents: [{ uri, mimeType: t.mimeType, text: await t.read(m) }] };
			}
			throw new McpError(RESOURCE_NOT_FOUND, `Resource not found: ${uri}`, { uri });
		},
		'prompts/list': () => ({ prompts: prompts.map(({ name: n, title: tt, description, arguments: a }) => ({ name: n, ...(tt ? { title: tt } : {}), description, arguments: a || [] })) }),
		async 'prompts/get'(params = {}) {
			const p = promptMap.get(params.name);
			if (!p) throw new McpError(INVALID_PARAMS, `Unknown prompt: ${params.name}`);
			const args = params.arguments || {};
			for (const a of p.arguments || []) if (a.required && !args[a.name]) throw new McpError(INVALID_PARAMS, `Missing prompt argument: ${a.name}`);
			return { description: p.description, messages: await p.render(args) };
		},
	};

	async function handle(msg) {
		if (msg === null || typeof msg !== 'object' || msg.jsonrpc !== '2.0') return { jsonrpc: '2.0', id: null, error: { code: INVALID_REQUEST, message: 'Invalid Request' } };
		const isRequest = 'id' in msg && msg.id !== null && typeof msg.method === 'string';
		if (!isRequest) return null; // notifications (initialized, cancelled, ...) and stray responses need no reply
		const fn = handlers[msg.method];
		if (!fn) return { jsonrpc: '2.0', id: msg.id, error: { code: METHOD_NOT_FOUND, message: `Method not found: ${msg.method}` } };
		try {
			return { jsonrpc: '2.0', id: msg.id, result: await fn(msg.params) };
		} catch (e) {
			const code = e instanceof McpError ? e.code : INTERNAL_ERROR;
			return { jsonrpc: '2.0', id: msg.id, error: { code, message: e.message, ...(e.data !== undefined ? { data: e.data } : {}) } };
		}
	}

	async function handleLine(line) {
		if (!line.trim()) return null;
		let msg;
		try {
			msg = JSON.parse(line);
		} catch {
			return { jsonrpc: '2.0', id: null, error: { code: PARSE_ERROR, message: 'Parse error' } };
		}
		if (Array.isArray(msg)) {
			// JSON-RPC batches (allowed by 2025-03-26 only); answer each request.
			const out = (await Promise.all(msg.map(handle))).filter(Boolean);
			return out.length ? out : null;
		}
		return handle(msg);
	}

	function listen({ stdin = process.stdin, stdout = process.stdout } = {}) {
		let buf = '';
		const pending = new Set();
		const write = (reply) => reply && stdout.write(`${JSON.stringify(reply)}\n`);
		const run = (line) => {
			const p = handleLine(line)
				.then(write, (e) => process.stderr.write(`[${name}] ${e?.stack || e}\n`))
				.finally(() => pending.delete(p));
			pending.add(p);
		};
		stdin.setEncoding('utf8');
		stdin.on('data', (chunk) => {
			buf += chunk;
			let nl;
			while ((nl = buf.indexOf('\n')) !== -1) {
				const line = buf.slice(0, nl).replace(/\r$/, '');
				buf = buf.slice(nl + 1);
				run(line);
			}
		});
		// The client closing stdin is the stdio shutdown signal: finish what is in
		// flight, then exit.
		stdin.on('end', async () => {
			if (buf.trim()) run(buf);
			await Promise.allSettled([...pending]);
			process.exit(0);
		});
	}

	return { handle, handleLine, listen };
}
