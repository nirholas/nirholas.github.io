// Cloudflare Worker: the nirholas-projects tools as a hosted MCP server
// (/mcp), REST API (/v1/tools/<name>, /openapi.json) with API keys, rate
// limits and x402 pay-per-call. See wrangler.jsonc and @nirholas/agent-api-kit.

import { createWorker } from '@nirholas/agent-api-kit';
import projects from '../projects.json';
import { setBundledCatalog } from '../mcp/catalog.mjs';
import server from '../mcp/definition.mjs';

setBundledCatalog(async () => projects);
export default createWorker(server);
