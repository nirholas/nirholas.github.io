#!/usr/bin/env node
// nirholas-projects MCP server over stdio: search, browse and look up the
// open-source projects indexed at https://nirholas.github.io/, read their docs,
// and check whether their sites are up. Read-only, no API key.
//
//   npx -y @nirholas/projects-mcp                   (any MCP client, stdio)
//   node mcp/server.mjs                             (from a clone)
//
// Hosted: https://nirholas-github-io.nirholas-api.workers.dev/mcp

import { readFile } from 'node:fs/promises';
import { serveStdio } from '@nirholas/agent-api-kit/stdio';
import { setBundledCatalog } from './catalog.mjs';
import server from './definition.mjs';

setBundledCatalog(async () => JSON.parse(await readFile(new URL('../projects.json', import.meta.url), 'utf8')));
serveStdio(server);
