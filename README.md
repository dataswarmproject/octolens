# RepoKin 2.0

Previously called OctoLens. The project still lives at `dataswarmproject/octolens` and imports OctoLens backups.

Find alternatives to a GitHub project, check how it’s maintained, and compare your shortlist without leaving the repository page.

**[Download RepoKin source for Edge and Chrome](https://github.com/dataswarmproject/octolens/archive/refs/heads/main.zip)** · [Installation](#installation) · [Original OctoLens 2.0 release](https://github.com/dataswarmproject/octolens/releases/tag/v2.0.0) · [Privacy](PRIVACY.md)

![RepoKin on the Zustand GitHub page, showing three related repositories, their match scores, language filters and clone shortcuts](assets/screenshots/discovery.png)

## Start with a repository

Open a public repository such as [Zustand](https://github.com/pmndrs/zustand). The **Similar repositories** strip uses GitHub’s theme and sits above the file list. Expand **Match details** to see why a result appeared. Filter by language, hide irrelevant suggestions, or use **Compare** for a quick side-by-side view.

Choose a ranking mode based on the question you’re asking.

| Goal | Modes |
| --- | --- |
| Find a substitute or integration | Best match, Alternatives, Complementary |
| Check activity and growth | Active, Rising |
| Discover less familiar projects | Explore, Hidden gems |
| Evaluate adoption and deployment | Production candidates, Lightweight, Self-hosted |
| Find examples and tutorials | Learning |

Modes reorder the current GitHub search results. **Rising** uses observed star growth when available and can use age-adjusted popularity as a proxy. **Production candidates** uses maintenance, licensing and available health data. Always check the license and suitability for your own use.

## Research a project

Click **Research → Analyze**. The sidebar collects public evidence on demand. Choose **Open in tab** for a wider view. If the browser can’t open a sidebar, RepoKin opens a tab.

| Overview | Files | Graph |
| --- | --- | --- |
| ![Dark overview of Zustand with six health signals and a 12-week commit chart](assets/screenshots/health.png) | ![Files view filtered to workflows, manifests and documentation in Zustand](assets/screenshots/tree.png) | ![Knowledge graph showing Zustand and related projects with shared topics, dependencies and contributors](assets/screenshots/graph.png) |
| Review activity, contributor concentration, issue closure and release cadence. | Search paths, jump to README headings, inspect dependencies and compare branches or tags on GitHub. | Select a project to see which packages, contributors and topics connect it to the others. |

The file browser also detects Docker files, platform mentions and common install commands. Review copied commands before running them. Platform mentions are clues and repository size is only a rough download estimate.

## Compare up to six projects

1. Open **Compare** in Research. Add repositories by owner/name or remove suggestions you don’t need.
2. Select **Analyze** for each project. Only criteria with evidence for every project and a positive weight contribute to the ranking.
3. Open **Adjust weights**. For example, increase the weight of release cadence if you depend on frequent releases. **Sensitivity** checks whether changing one weight at a time by ±25% would change the leader or produce a tie.
4. Save the session to resume it from **Library**, or export the comparison as Markdown, CSV or JSON. Use **Print** for a printable report.

![Weighted comparison of Zustand and Jotai with seven criteria, evidence coverage, sensitivity analysis and export controls](assets/screenshots/scores.png)

*The screenshots show public repository data captured on December 31, 2026. Scores change with new evidence and your chosen weights.*

## Keep your research together

- **Library** searches bookmarks, recent projects, packages, private notes and annotations. Open **Organize** to create collections. Language, topic and Docker groups update automatically. Possible duplicates are flagged for review.
- **Annotations** attach a private note to a file or README. Select text on GitHub, press **Alt+Shift+K**, then choose **Annotate selection**. RepoKin saves the link and up to 400 characters. Highlighting depends on an exact text match.
- **Watchlist** tracks pushes, star changes, open issue and pull request counts, and archival status for up to 20 projects. The first check establishes a baseline. An hourly alarm checks one due project while the browser is running. Use **Check** for a manual refresh.
- **Ask** searches the library locally or sends a query to GitHub when you choose **Search GitHub**. Optional local models can summarize the selected reports, discuss architecture and integration, or rank up to 80 library projects by embedding similarity.

<details>
<summary><strong>Toolbar popup and keyboard shortcuts</strong></summary>

<p><img src="assets/screenshots/popup.png" width="422" alt="RepoKin toolbar popup with search, saved repositories, recent visits, notes and settings"></p>

| Shortcut | Action |
| --- | --- |
| **Alt+Shift+K** | Search RepoKin commands on repository and file pages |
| **Alt+Shift+O** | Collapse or expand the recommendation strip |

The popup also provides GitHub search, recent visits, private notes, saved repositories and backup controls. Use the repository strip to copy clone commands or open a project in an editor.

</details>

## Installation

1. [Download the source ZIP](https://github.com/dataswarmproject/octolens/archive/refs/heads/main.zip) and extract it to a folder you’ll keep. The **octolens-main** folder contains the complete unpacked extension. No compilation is required.
2. In a current version of Edge or Chrome, open **edge://extensions** or **chrome://extensions**. The manifest requires Chromium 116 or newer.
3. Enable **Developer mode**, choose **Load unpacked** and select the extracted folder containing **manifest.json**.
4. Refresh open GitHub tabs. Visit a public repository and select **Research**.

**Upgrading an unpacked copy** — Export a backup from the popup’s **Settings**. Replace the package files in the same folder and click **Reload** on the RepoKin or OctoLens extension card. Refresh GitHub tabs. Version 2 imports version 1 backups and adds collections, annotations, watch targets, saved sessions and comparison weights to new backups.

## Privacy and optional AI

RepoKin stores your library, preferences, reports and optional GitHub token in the local browser profile. Public repository requests and GitHub searches go directly to GitHub. There is no RepoKin account or analytics service. Backups exclude the GitHub token and API cache. Exported files may contain private notes and quotes. See the [privacy policy](PRIVACY.md).

**Optional Ollama setup** — Run a trusted local Ollama server at `http://127.0.0.1:11434` with an installed offline model. In **Ask**, choose **Connect to Ollama** and grant loopback access. Select a chat model for questions or an embedding model for library search. Use **Disconnect** to revoke access.

The extension sends your question and public project evidence or search terms and public metadata to that local server. It skips models marked remote or named with “cloud”. Check the server’s own logging and network configuration. RepoKin doesn’t install models. Review generated advice against the project source.

## How the scores work

**Recommendation points** combine GitHub search positions, shared topics, words, sparse semantic similarity, activity and user feedback. The ranking can also use shared contributors and dependencies from analyzed projects. Explore balances known preferences with less frequently shown topics. Near duplicates lose points.

**Health** uses available evidence from maintenance, contributor diversity, issue closure, stable release cadence, documentation coverage and commit momentum. It needs at least two signals, except that archived projects score zero. **Comparison** can also include footprint. A dash means the evidence is missing. Inactivity risk and release-note flags are heuristics.

<details>
<summary><strong>Sampling, caching and request limits</strong></summary>

An analysis uses up to 13 GitHub API requests and may stop early to conserve quota. A full report is fresh for 12 hours and a partial report for one hour. Older snapshots may remain visible until refreshed or evicted. Check the timestamp and any missing evidence.

| Evidence | Sample |
| --- | --- |
| Activity and concentration | Up to 100 commits and 50 contributors |
| Release history | Up to 20 releases, with stable releases used for cadence |
| Issue response | Up to 50 issue records before excluding pull requests, plus replies on up to three issues |
| Files and packages | Up to 5,000 paths and two root dependency manifests |
| Graph | Up to eight neighbors, with one point per shared topic, two per package and three per contributor |

</details>

## Development

Run these commands from the repository root with a recent Node.js version and PowerShell.

```powershell
node scripts/test-sw.mjs
node scripts/test-sw.mjs --live
./scripts/package-extension.ps1
```

The offline suite exercises the service worker with simulated GitHub and browser APIs. Live mode also checks public GitHub data. The packaging script creates the extension ZIP in `dist/` from `manifest.json`, `src/` and `icons/`.

[Ranking](src/background/ranking.js) · [Research worker](src/background/research.js) · [Scoring model](src/research/model.js) · [Changelog](CHANGELOG.md) · [AGPL-3.0 license](LICENSE)
