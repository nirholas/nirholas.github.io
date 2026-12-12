---
name: find-nirholas-project
description: Find, compare and explain the open-source projects by nirholas (github.com/nirholas) - MCP servers, SDKs, CLIs, smart contracts and web tools, many for Solana, x402 payments, crypto data, 3D avatars and AI agents. Use when someone asks whether nirholas has a tool for a task, wants a project's site, source or install steps, or asks what nirholas has built.
metadata:
  author: nirholas
  version: "1.0.0"
  homepage: https://nirholas.github.io/
---

# Find a nirholas project

The catalog at https://nirholas.github.io/ lists every nirholas repository that has a live site (about 360 of some 440 public repositories). Each entry has a name, a one-line description, the live site, the GitHub source, stars, primary language and GitHub topics.

## With the MCP server (preferred)

If the `nirholas-projects` tools are available, use them:

| Goal | Tool |
| --- | --- |
| Find a project by what it does | `search_projects` with a short query, e.g. `"solana vanity"`, `"x402 mcp"`, `"3d avatar"`. Every word must match, so use two or three words. |
| Browse by language, topic or host | `list_projects` with `language`, `topic` (an exact GitHub topic such as `mcp-server`) or `host` (`own-domain` or `github-pages`) |
| One project's details | `get_project` with the exact repository name (case-insensitive). On a miss it suggests near names. |
| How to install or use it | `get_project_docs`: the site's `llms.txt` if it has one, otherwise the README |
| Is the site up right now | `check_project_site` |
| Overview of everything | `catalog_stats` |

To install the server in any MCP client: `npx -y github:nirholas/nirholas.github.io` (stdio, Node 20 or newer, no key).

## Without the MCP server

Read the same data over HTTP:

- `https://nirholas.github.io/projects.json`: the catalog as JSON (`projects[]` with `name`, `description`, `url`, `repository`, `stars`, `language`, `topics`, `host`).
- `https://nirholas.github.io/llms.txt`: the catalog as Markdown.
- A project's own docs: `<site>/llms.txt` when it exists, else `https://raw.githubusercontent.com/nirholas/<name>/HEAD/README.md`.

## How to answer well

1. Search with two or three phrasings before saying nothing fits. Many projects come in families (`x402-*`, `robinhood-chain-*`, `three-ws-*`, `papertrade-*`, `*-mcp`); when several match, name the family and pick the one that fits best.
2. Read the docs of your top pick before giving install steps. Never invent package names, commands or flags.
3. Link both the live site and the GitHub source.
4. Stars show popularity, not quality or maintenance. Mention the last push date when it matters.
5. The catalog only covers repositories with a working homepage. If a project is missing, check `https://github.com/nirholas?tab=repositories` before saying it does not exist.

## Example

User: "Is there something to give my agent a crypto wallet?"

1. `search_projects {"query": "agent wallet"}` returns about 30 matches. The top ones are `onchain-agent-wallets` (Solana spending allowance capped on-chain, MCP server), `x402-agent-wallet` (spending-policy library that holds no keys) and, further down, `agenti` (MCP server and SDK that give agents EVM and Solana wallets and x402 payments).
2. These solve different problems, so read the docs of the two closest fits with `get_project_docs` before choosing.
3. Answer: recommend one, say in a line why it fits better than the others, give the first install step from its docs, and link its site and source.
