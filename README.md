# nirholas.github.io

nirholas.github.io is the host-root site for GitHub Pages projects by [nirholas](https://github.com/nirholas): an index of every public repository that has a live site, plus the `robots.txt`, `sitemap.xml` and `llms.txt` that crawlers read at the root of the host.

Live: https://nirholas.github.io/

## Why this repository exists

A project site published at `nirholas.github.io/<repo>/` cannot ship a working `robots.txt`. Crawlers only read the one at the root of the host, and the root belongs to this repository. Without it, none of the project sitemaps were announced to search engines or AI crawlers. This repository fixes that in one place:

| File | What it does |
| --- | --- |
| `index.html` | Filterable index of every project with a live site, with JSON-LD (`CollectionPage` and `ItemList`). |
| `robots.txt` | Allows all crawlers and lists the sitemap of every project site on this host. |
| `sitemap.xml` | The index page plus the landing page of each project site on this host. |
| `llms.txt` | The same index as plain Markdown for AI answer engines. |
| `projects.json` | The same index as JSON, read by the MCP server below. |

## Rebuild

The five site files are generated from live GitHub data. Node 20 or newer, no dependencies.

```bash
node build.mjs
# or, with a higher GitHub API rate limit:
GITHUB_TOKEN=$(gh auth token) node build.mjs
```

The script lists the public, non-fork, non-archived repositories of the account, requests every homepage, and keeps only those that answer HTTP 200. For project sites on this host it also checks for a `sitemap.xml` and announces each one it finds in `robots.txt`. Homepages that did not answer 200 are printed at the end so they can be fixed in the repository settings.

Commit the regenerated files and push to `main`. GitHub Pages serves the branch root directly (no build step, `.nojekyll` is present).

## Use it from an AI agent

The repository ships an MCP server, a skill and plugin manifests, so Claude, ChatGPT/Codex, Cursor, Gemini CLI, VS Code Copilot and any other MCP client can search this index, read a project's docs and check whether its site is up. It is read-only and needs no API key. Run it locally with `npx` (Node 20 or newer), or use the hosted copy at `https://nirholas-github-io.nirholas-api.workers.dev/mcp` with nothing to install.

| Tool | What it does |
| --- | --- |
| `search_projects` | Find projects by what they do: free text over names, topics, languages and descriptions. |
| `list_projects` | Browse with filters (host, language, GitHub topic), sorted by stars, name or last update. |
| `get_project` | One project by repository name, with "did you mean" suggestions. |
| `get_project_docs` | The project's `llms.txt`, or its README when it has none. |
| `check_project_site` | Request the live site now: status, final URL, response time. |
| `catalog_stats` | Counts by host, language and topic, total stars, most-starred projects. |

It also exposes `projects.json` and `llms.txt` as resources, one resource per project (`nirholas-project://<name>`), and two prompts: `find-project-for-task` and `project-briefing`.

### Install

Every client runs the same command: `npx -y @nirholas/projects-mcp`.

**Claude Code**, as a plugin (MCP server plus skill):

```bash
claude plugin marketplace add nirholas/nirholas.github.io
claude plugin install nirholas-projects@nirholas-projects
```

or the MCP server alone: `claude mcp add nirholas-projects -- npx -y @nirholas/projects-mcp`

**Codex**: `codex mcp add nirholas-projects -- npx -y @nirholas/projects-mcp`, or add this repository as a plugin marketplace (`.agents/plugins/marketplace.json`).

**Gemini CLI**: `gemini extensions install https://github.com/nirholas/nirholas.github.io`

**Cursor, Windsurf, Claude Desktop, Cline, Zed and other clients**: add this to the client's MCP config (`mcpServers` key; VS Code uses `servers`):

```json
{
  "mcpServers": {
    "nirholas-projects": {
      "command": "npx",
      "args": ["-y", "@nirholas/projects-mcp"]
    }
  }
}
```

To run the current `main` branch instead of the npm release: `npx -y --allow-git=all github:nirholas/nirholas.github.io` (npm 12 and later refuse git packages unless you opt in), or clone the repository and run `node mcp/server.mjs`.

Optional environment variables: `NIRHOLAS_PROJECTS_OFFLINE=1` uses only the catalog bundled with the package, `NIRHOLAS_PROJECTS_URL` points at another `projects.json`, and `NIRHOLAS_TIMEOUT_MS` sets the request timeout (default 10000).

### Hosted MCP server and REST API

The same tools run on Cloudflare at **https://nirholas-github-io.nirholas-api.workers.dev**:

- MCP over Streamable HTTP: `https://nirholas-github-io.nirholas-api.workers.dev/mcp`. In a client config use `{"type": "http", "url": "https://nirholas-github-io.nirholas-api.workers.dev/mcp"}`, or `claude mcp add --transport http nirholas-projects https://nirholas-github-io.nirholas-api.workers.dev/mcp`.
- REST: `POST /v1/tools/<tool>` with JSON arguments, or `GET` with query parameters, e.g. [`/v1/tools/search_projects?query=solana+vanity`](https://nirholas-github-io.nirholas-api.workers.dev/v1/tools/search_projects?query=solana+vanity).
- [OpenAPI 3.1](https://nirholas-github-io.nirholas-api.workers.dev/openapi.json), [llms.txt](https://nirholas-github-io.nirholas-api.workers.dev/llms.txt), [MCP server card](https://nirholas-github-io.nirholas-api.workers.dev/.well-known/mcp/server-card.json), [x402 discovery](https://nirholas-github-io.nirholas-api.workers.dev/.well-known/x402).

Access:

| Tools | Without a key | With an API key |
| --- | --- | --- |
| `search_projects`, `list_projects`, `get_project`, `catalog_stats` | free, 60 requests a minute per IP; past that, $0.01 per call via x402 | 600 a minute |
| `get_project_docs`, `check_project_site` (they make outbound requests) | a few free calls a minute per IP, then $0.01 per call in USDC on Base or Solana via [x402](https://x402.org) | 600 a minute |

An unpaid call past the free allowance gets HTTP 402 with the payment terms (x402 v1 in the body, v2 in the `PAYMENT-REQUIRED` header). An x402 client pays and retries with `X-PAYMENT` or `PAYMENT-SIGNATURE`. Over MCP, the terms come back as a tool error whose `structuredContent` is the v2 document, and the payment goes in `params._meta["x402/payment"]`. Payments are settled by the [PayAI facilitator](https://facilitator.payai.network) only after the tool succeeds. For an API key, open an issue. Locally over stdio every tool is free.

The Worker is `worker/index.mjs`, configured in `wrangler.jsonc` and built on [@nirholas/agent-api-kit](https://github.com/nirholas/agent-api-kit). Deploy it with `npx wrangler deploy`.

### Without MCP

The skill in [`plugins/nirholas-projects/skills/find-nirholas-project/SKILL.md`](plugins/nirholas-projects/skills/find-nirholas-project/SKILL.md) follows the open Agent Skills format and works in any agent that loads skills, with or without the server. Agents that only browse can read [`projects.json`](https://nirholas.github.io/projects.json) or [`llms.txt`](https://nirholas.github.io/llms.txt) directly.

### Where each platform looks

| File | Read by |
| --- | --- |
| `plugins/nirholas-projects/plugin.json`, `mcp.json`, `skills/` | Agent Plugins standard (Codex, Cursor and other compatible clients) |
| `plugins/nirholas-projects/.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json` | Claude Code |
| `plugins/nirholas-projects/.cursor-plugin/plugin.json`, `.cursor-plugin/marketplace.json` | Cursor |
| `.agents/plugins/marketplace.json` | Codex |
| `gemini-extension.json` | Gemini CLI |
| `server.json` | Official MCP Registry |
| `smithery.yaml` | Smithery |
| `.mcp.json`, `.vscode/mcp.json` | Claude Code and VS Code, when working in a clone of this repository |
| `.agents/skills/`, `.claude/skills/` | Agents working in a clone (links to the plugin's skill) |
| `AGENTS.md`, `CLAUDE.md` | Coding agents changing this repository |

### Develop

```bash
npm install
npm test                   # stdio end-to-end and the Worker in-process, against the bundled catalog
MCP_TEST_LIVE=1 npm test   # also exercise the network tools
npx @modelcontextprotocol/inspector node mcp/server.mjs
npm run dev                # the Worker locally (wrangler dev)
```

## FAQ

### How does a project get listed?

Set the repository's homepage field (the "Website" box in the About panel) to a URL that loads. The next build picks it up. Repositories without a homepage, forks and archived repositories are not listed.

### Why is a project missing from the index?

Its homepage did not answer HTTP 200 when the build ran, it points at github.com or a package registry page, or its name is in `exclude.json` (repositories that duplicate another listed project).

### How do I get a project sitemap announced to crawlers?

Publish a valid `sitemap.xml` at the root of the project site, for example `https://nirholas.github.io/<repo>/sitemap.xml`, then rebuild. The build adds a `Sitemap:` line for it to `robots.txt`.

### Can a project site set its own robots.txt rules?

No. A `robots.txt` inside `nirholas.github.io/<repo>/` is ignored by crawlers. Rules for the whole host live in this repository. Per-page control is still possible with a `<meta name="robots">` tag in the project's own HTML.

### Are AI crawlers allowed?

Yes. `robots.txt` allows every user agent on every path, and `llms.txt` gives answer engines a plain-text index.
