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

## Rebuild

The four files are generated from live GitHub data. Node 20 or newer, no dependencies.

```bash
node build.mjs
# or, with a higher GitHub API rate limit:
GITHUB_TOKEN=$(gh auth token) node build.mjs
```

The script lists the public, non-fork, non-archived repositories of the account, requests every homepage, and keeps only those that answer HTTP 200. For project sites on this host it also checks for a `sitemap.xml` and announces each one it finds in `robots.txt`. Homepages that did not answer 200 are printed at the end so they can be fixed in the repository settings.

Commit the regenerated files and push to `main`. GitHub Pages serves the branch root directly (no build step, `.nojekyll` is present).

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
