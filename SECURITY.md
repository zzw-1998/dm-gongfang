# Security policy

## Reporting a vulnerability

Please use [GitHub private vulnerability reporting](https://github.com/zzw-1998/dm-gongfang/security/advisories/new) for this repository.

Do not include real clinical records, secrets, local paths, or personal data in the report. A synthetic description and the version (`0.4.0`, build `20261215.1`) are enough.

This project does not publish a security contact email.

## Scope

DM 工坊 is a local-first desktop tool. The repository must not contain study data or credentials. Cloud model calls stay off until someone saves a connection, and outbound text is scanned on the machine first.

The on-disk data directory is still named `DMWorkbench`. That name is compatibility for existing installs, not a second product.

## Dependencies

`npm audit` on the 0.4.0 lockfile reports 2 high and 6 moderate issues. Re-run `npm audit` after changing dependencies; do not treat this paragraph as a live count.

High issues that remain:

- `exceljs` `4.4.0` (direct devDependency) and its transitive dependency `unzipper` `<=0.12.4` ([GHSA-2756-j7rr-9464](https://github.com/advisories/GHSA-2756-j7rr-9464), Zip Slip arbitrary file write). `npm audit` offers `exceljs@1.7.0`, which is a downgrade and a semver-major change, so it was not applied.
- Runtime impact on the desktop app is none. `integration/` does not import `exceljs` or `unzipper`. `exceljs` is used by `scripts/step-template.mjs` to write a blank task-step workbook during `npm run build`, and by tests that build workbooks in memory. Those paths do not extract an untrusted archive.

`vite` is a devDependency, pinned at `8.4.3`, which clears the earlier `vite` 8.2.0–8.2.2 high advisory. The production server does not ship the Vite dev server.

`fflate`, `saxen`, and `papaparse` are runtime dependencies because `integration/knowledge-codecs.js` imports them when the server starts.
