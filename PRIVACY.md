# RepoKin Privacy Policy

**Effective date** December 31, 2026

**Applies to:** RepoKin — Discover & Compare GitHub Repos

RepoKin (formerly OctoLens) is a local-first browser extension maintained by
[DataSwarm Project](https://github.com/dataswarmproject). It helps people
discover, compare, save, and revisit public GitHub repositories while browsing
GitHub.

## The short version

- RepoKin has no developer-operated server, account system, analytics, ads, or
  tracking SDK.
- Your bookmarks, recently viewed GitHub repositories, notes, preferences,
  settings, API cache, and optional GitHub token are stored locally in your
  browser profile.
- RepoKin sends repository identifiers and search queries directly to the
  GitHub API to provide its features. If you add a GitHub token, it is sent only
  to `https://api.github.com` as an authorization credential.
- RepoKin does not sell user data or use it for advertising, creditworthiness,
  lending, or unrelated purposes.

## Data RepoKin handles

### GitHub browsing context

When you open a public GitHub repository page, RepoKin reads the repository
owner and name from the page URL. It uses that identifier to fetch repository
metadata and recommendations and records it in the local **Recent** list. You
can clear this list at any time from the popup.

RepoKin also reads GitHub repository links that are already visible on a page
when you request or trigger a repository hovercard. It does not read page form
entries, passwords, cookies, private messages, or unrelated browsing activity.

### User-provided and preference data

RepoKin stores the following in `chrome.storage.local`:

- Bookmarked repository identifiers and public metadata
- Private notes that you write about repositories
- Recently viewed repository identifiers and public metadata
- Likes, hides, clicks, topic/language/author preferences, and feature settings
- Collections, selected quotes, annotation paths, watch targets, changes, comparison sessions and weights
- Cached public GitHub API responses
- An optional GitHub personal access token, if you choose to provide one

Backups created with **Export data** include bookmarks, history, notes,
preferences, collections, annotations, sessions, watch targets, comparison weights and feature settings. Backups never include the GitHub token or API
cache. Exported files are saved only where you choose on your device.

### Data sent to GitHub

RepoKin sends the current public repository identifier and user-entered public
repository search queries directly to `https://api.github.com`. GitHub returns
public repository metadata used for recommendations, search results, statistics,
and hovercards.

If you provide an optional GitHub token, RepoKin sends it only to GitHub in the
HTTPS `Authorization` header. The token is used to authenticate direct GitHub API
requests and increase the applicable API rate limit. RepoKin does not send the
token to DataSwarm Project or any other service.

GitHub processes these requests under its own
[Privacy Statement](https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement).

### Research and optional local AI

Research fetches public metadata, contributor and commit records, file paths,
README text, selected manifests, releases and issue samples from GitHub.
Derived scores, short README excerpts, file indexes, observed counts and
recommendation feedback remain in browser storage. Enabling a watch permits
periodic requests to GitHub for that public repository while the browser runs.
Removing a watch stops future scheduled checks for that entry.

Annotations, file paths, quotes, collections and saved sessions are included
in version 2 backups. Library exports may contain private notes. Review files
before sharing them.

Connecting to Ollama requests optional loopback access. RepoKin contacts
http://127.0.0.1:11434 for model lists, chat and embeddings. It sends questions
and selected public project evidence, including short README excerpts, or
search terms and public project metadata to this local service. RepoKin
does not attach notes, quotes, tokens or cookies. Use a trusted offline
server and avoid entering secrets. This service has its own settings and
logging. Disconnect revokes loopback access.

## Limited use

RepoKin uses information received from GitHub only to provide and improve
the repository research features you use. It does not use your information
for advertising, lend or sell it, or send it to the publisher for human review.

## Sharing and sale

RepoKin does not sell, rent, trade, or share user data with DataSwarm Project,
advertisers, data brokers, or other third parties. The extension contacts GitHub, an optional local service and links you deliberately open.

## Retention and deletion

Local data remains in the browser profile until you clear it, remove it through
RepoKin controls, clear the extension's storage, or uninstall the extension.
Reports may be shown as snapshots beyond the freshness period. Clearing the API cache removes cached reports. Derived graph evidence, observations and saved research remain separate.

You can:

- Clear recently viewed repositories from the **Recent** tab
- Delete individual bookmarks and notes
- Reset personalization and unhide repositories in **Settings**
- Clear cached GitHub API responses in **Settings**
- Remove the optional GitHub token by clearing the token field and saving
- Remove all extension data by uninstalling RepoKin or clearing its site data

## Security

GitHub requests use HTTPS. The extension requests storage, sidePanel and
alarms permissions, access to https://api.github.com/* and a content script on
https://github.com/*. Optional loopback access supports local inference
over HTTP. The extension bundles all executable code.

The optional token is stored by your browser in the local extension storage area. It
is not included in exports. Device and browser-profile security still matter;
use a fine-grained token with the least privilege required for public repository
access and revoke it in GitHub if you believe it has been exposed.

## Children

RepoKin is a developer utility and is not directed to children under 13. It
does not knowingly collect children's personal information.

## Changes to this policy

Material changes to RepoKin data practices will be disclosed in the extension
interface and store listing before the changed handling begins. This document's
effective date will also be updated.

## Contact

For privacy questions or requests, open an issue in the
[RepoKin issue tracker](https://github.com/dataswarmproject/octolens/issues).
