# Contributing

DM 工坊 (dm-gongfang) is a local-first clinical data-management toolkit. Issues and pull requests are welcome.

## Setup

- Node.js 24.16 or newer.
- `npm ci`
- `npm test` for the synthetic suite. One desktop-launch test runs only on Windows.
- `npm run build` for the UI.
- `npm run demo` to build if needed and open two synthetic studies in a temp data directory. It does not use an existing `DMWorkbench` folder.

## Data rules

Use synthetic data only. Do not add secrets, real names, institutions, schools, cohort ids, local user paths, or clinical records. Cloud model features stay off unless a person explicitly saves a connection, and tests must not call a real model service.

Run `node scripts/audit-source.mjs` before pushing. New tracked paths have to be added to that allowlist and to `.gitignore`'s explicit keep-list.

## Interface

Liquid-glass styling is only for floating layers. Data areas stay solid. Do not add sidebar modules or entries.

## Reports

Security reports go through GitHub private vulnerability reporting. See [SECURITY.md](SECURITY.md). Do not attach real study data.
