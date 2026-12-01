# AWS Crypto Tools Dashboard

A static page that shows pull requests, issues, and daily CI across the Crypto Tools repos, plus a page for each check that CI runs on the libraries.

The page calls the GitHub API from your browser. Paste a classic GitHub token (`repo` scope, SSO-authorized for the `aws` org) on the Settings page. The token stays in your browser's localStorage, and every tab uses it.

`.github/workflows/dashboard-pages.yml` publishes this folder to GitHub Pages on every push to `main` that changes it.

## Files

```
├── index.html        # Main dashboard page and its sidebar
├── config.js         # Repository list and token storage
├── dashboard.js      # Dashboard functionality
├── styles.css        # Styling of the main page
├── checks.css        # The look every check page shares
├── checks.js         # The libraries, each language's code and artifacts, and the grid's cells
├── summaries/        # How each check reads and counts one library's results
├── all-checks/       # All checks: every check for every library and language
├── pr-review/        # PR Review: one pull request, line by line
├── test-servers/     # Test servers, Fuzz, Coverage and Mutation testing
├── duvet/            # Duvet
├── proofs/           # Proofs: Verus status from aws-crypto-tools-rust's docs/verification-status.json
└── api-examples/     # API types
```

To add a repository, add an entry to `REPOSITORIES` in `config.js`.

## Checks

The Checks section of the sidebar has a page per check, and All checks. Each page shows a grid with a row per library and a column per language; All checks shows every check, a block of rows per library. Each check's cells come from its file in `summaries/`, which the check's page and All checks both use, so they always agree.

`checks.js` lists each library's code in each language, its repository, and the names of the artifacts its CI uploads for each check. To add a language or a check's artifact, change it there.

The Library box and the PR box are shared by every check page. An empty PR box shows main: the newest test server and fuzz runs on commons main, and the newest artifacts on each repository's default branch. A pull request shows what its CI uploaded; a commons PR also shows the language PRs its `Test-Server-Override` line names.

## PR Review

`?pr=owner/repo#N#pr-review` on the dashboard opens one pull request on the PR Review page.

The page lists only what needs a look: failed checks, changed lines no test runs, branches no test takes, mutants no test catches, duvet tests that miss their code, failed test server cases, open Smithy conformance findings, and API changes. Below that it shows those lines, with two lines around each; GitHub shows the whole diff. The line box, or `&line=<file>:<line>` in the link, opens any other line of the head commit.

It reads the artifacts that the PR's CI runs upload: `mutation-results-*`, `local-coverage-*`, `per-test-coverage-*`, `*-test-server-reports`, `duvet-test-reach-*` and `smithy-conformance-*`. For an aws-crypto-tools-rust PR, its CI also uploads `api-types-rust` and `api-types-rust-base`, the API at the head commit and at the merge base, which the page compares.

A repository whose CI runs `test-server-common/tools/pr_findings.py` gets the same findings as review comments on each pull request. Its `pr-findings` artifact holds them as `findings.json`, and when a PR has one, the page's flags are those findings. A 👎 on a findings comment, or the page's Not useful button, marks it not useful.

A click on a line opens its side pane, where a review comment posts to GitHub as you. That needs a token that can write pull requests.

## Tests

`.github/workflows/dashboard-tests.yml` runs each page's and each summary's `node --test` file.
