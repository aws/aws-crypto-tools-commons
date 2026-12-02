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
├── code/             # Code: every check's results for one library's code, by folder, file and line
├── test-servers/     # Test servers, Fuzz, Line coverage, Branch coverage and Mutation testing
├── duvet/            # Duvet and Duvet test reach
├── conformance/      # Smithy conformance
├── proofs/           # Proofs: Verus status from aws-crypto-tools-rust's docs/verification-status.json
└── api-examples/     # API types
```

To add a repository, add an entry to `REPOSITORIES` in `config.js`.

## Checks

The Checks section of the sidebar has a page per check, and All checks. Each page shows a grid with a row per library and a column per language; All checks shows every check, a block of rows per library. Each check's cells come from its file in `summaries/`, which the check's page and All checks both use, so they always agree.

`checks.js` lists each library's code in each language, its repository, and the names of the artifacts its CI uploads for each check. To add a language or a check's artifact, change it there.

The Library, Language and PR boxes are shared by every check page. An empty PR box shows main: the newest test server and fuzz runs on commons main, and the newest artifacts on each repository's default branch. A pull request shows what its CI uploaded, for the code it changes and the code whose tests its CI ran, like the ESDK for an MPL change. When it changes only tests, test servers or examples, it shows the code whose folders hold them.

All checks has a column beside the grid that shows only what is wrong. With a PR, it lists what fails and why: each finding its CI wrote, with its line of code, each known bug that skips tests, and each failed check that no finding explains. A "code" link opens the file with each line marked: run by a test or not, branch sides not taken, mutants that survive. With one language picked, or a PR, each repository gets a card of its problems: failed checks on main, daily CI that failed or stopped, and what each library's code still lacks.

## Tests

`.github/workflows/dashboard-tests.yml` runs each page's and each summary's `node --test` file.
