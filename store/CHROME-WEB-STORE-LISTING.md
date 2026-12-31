# RepoKin 2.0.0 · Chrome Web Store and Microsoft Edge Add-ons

**RepoKin — Discover & Compare GitHub Repos**

Find related GitHub repositories, compare maintenance and dependencies, save private notes, and track project changes.

- English · Developer Tools · Free · Public
- [Project](https://github.com/dataswarmproject/octolens)
- [Support](https://github.com/dataswarmproject/octolens/issues)
- [Privacy policy](https://github.com/dataswarmproject/octolens/blob/main/PRIVACY.md)
- Search terms for Edge include GitHub, repository comparison, dependencies, project health and repository search.

## Store description

RepoKin helps you choose a GitHub repository for your next project. Open a repository to see related projects, inspect the evidence behind each match, and compare a shortlist without juggling tabs.

FIND ALTERNATIVES
Choose from 11 ranking modes, including Hidden gems, Rising, Lightweight and Self-hosted. Filter by language, open Match details to understand a suggestion, or hide results that don’t fit. Preview repository links and copy clone commands directly on GitHub.

CHECK PROJECT HEALTH
Choose Research, then Analyze. Inspect recent activity, contributor concentration, issue closure, release cadence and documentation. Reports show which evidence is available. Scores are estimates from public samples and can change over time.

COMPARE UP TO SIX PROJECTS
Choose the criteria that matter to you. RepoKin scores only criteria available for every selected project. See whether changing the weights changes the leader, save the comparison for later, or export a report as Markdown, CSV or JSON.

EXPLORE THE CODEBASE
Search the file tree, browse README headings, inspect dependencies and find installation commands. See how projects connect through shared topics, packages and contributors.

KEEP A RESEARCH LIBRARY
Save projects to collections, attach notes to selected text, and track changes to watched repositories. Press Alt+Shift+K on a repository page for commands. Use Alt+Shift+O to collapse the recommendations.

PRIVACY AND OPTIONAL FEATURES
RepoKin stores your library and preferences in your browser profile. It requests repository data and searches directly from GitHub. Public research works without signing in. An optional GitHub token increases the API allowance. One analysis can use up to 13 requests.

Local AI is optional. If you enable it, RepoKin sends your question and public project evidence or your query and public project metadata to your local Ollama server. You supply the model. RepoKin has no analytics service, advertising or developer-operated backend.

RepoKin was previously called OctoLens. You can import your OctoLens backup from Settings. This is an independent open-source extension and is not affiliated with GitHub.

## Single purpose

Help users evaluate public GitHub repositories by finding related projects, comparing evidence and organizing their research.

## Permissions and remote code

### storage

Saves the user’s library, notes, selected quotes, research sessions, watchlist, preferences, recent repository visits, cache and optional GitHub token locally. Temporary session storage passes the selected repository to the research panel.

### sidePanel

Displays the repository report, file index, project comparison and research library next to the GitHub page when the user opens Research.

### alarms

Checks one due repository from the user’s watchlist each hour while the browser runs. Each watched project is normally checked once a day. The results stay in the browser.

### GitHub host access and content script

The content script on github.com identifies the current repository and repository links. It displays related projects, hover previews and commands and lets the user annotate selected text. Access to api.github.com retrieves public metadata, GitHub search results and project evidence directly from GitHub, with optional user-provided authentication.

### Optional loopback host access

Optional access to http://127.0.0.1/* is requested when the user chooses Connect to Ollama. The extension uses only port 11434 for the model list, local chat and embeddings. The user can revoke access with Disconnect.

### Remote executable code

No. All executable JavaScript and CSS ship in the package. GitHub responses and optional local model results are treated as data.

## Data handling

- Authentication information includes the optional token sent only to GitHub.
- Web history includes GitHub repository identifiers and visits.
- User activity includes interactions with recommendations such as clicks, likes and hides.
- Website content includes GitHub metadata, file paths, public README excerpts and selected text.
- User-provided content includes notes, annotations, collections, saved projects, search queries and optional model prompts.

RepoKin uses this data for visible repository research features. It does not operate a data collection server, sell data, use it for advertising or use it to assess creditworthiness. GitHub receives repository requests and searches. Optional local inference sends questions and public evidence to the user's local server. Exports can include private notes and quotes.

## Reviewer instructions

No account, payment, API token or AI service is needed for the main features.

1. Open https://github.com/pmndrs/zustand. Check the Similar repositories strip. Choose a ranking mode, then expand Match details.
2. Select Research and Analyze. Open Files to browse the README and file tree. Reports use public samples and may show missing evidence if GitHub limits requests.
3. Open Compare. Keep pmndrs/zustand, remove unwanted suggestions, then add pmndrs/jotai. Analyze any project without a report. Open Adjust weights and export a report.
4. Press Alt+Shift+K on a repository page for commands. Select a README passage first to test private annotations. Open Library to find it.
5. Use Watch to create a local baseline, Check to refresh it, then Unwatch to stop. This does not change GitHub account settings.
6. Optional only. Ask can use an existing offline Ollama model on 127.0.0.1:11434 after the user grants loopback access. No remote executable code is downloaded. Use Disconnect to revoke access.
