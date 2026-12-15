# Changelog

## 0.4.0 — 2026-12-15

Public identity is **DM 工坊 / dm-gongfang**. Build `20261215.1`. No Git tag or GitHub Release is part of this change.

- Package name is `dm-gongfang`. `private` is removed. `/api/identity` returns `app: dm-gongfang`, `version: 0.4.0`, `build: 20261215.1`. MCP `serverInfo.name` matches.
- The Windows launcher accepts both `dm-gongfang` and `personal-dm-workbench`, so an older identity response still passes the check. The on-disk directory name stays `DMWorkbench`.
- Refreshing the public component catalog never reads Git credentials. Set `DM_COMPONENT_GITHUB_TOKEN` only if you want a Bearer token. HTTP 401/403/404 without that variable returns a Chinese notice.
- On non-Windows systems, API keys stay in process memory or are read from `DM_GONGFANG_API_KEY`. They are not written to the data directory. Windows still uses DPAPI.
- Folder picker, Office working-copy launch, and registered desktop programs explain the limitation on other systems instead of failing the request.
- `npm run demo` builds the UI when needed and serves synthetic studies `ONC-SIM-2026` and `CARD-SIM-2026` from a new temp directory.
- `fflate`, `saxen`, and `papaparse` moved to `dependencies`. Vite is `8.4.3`. Remaining `exceljs` / `unzipper` audit findings are described in SECURITY.md.
- The empty extension desk states the next step: write `local-launchers.json` (`dm-local-desks-v1`) next to `settings.json`.
- GitHub Actions runs `npm ci`, `npm run build`, `npm test`, and `node scripts/audit-source.mjs` on `ubuntu-latest` and `windows-latest`.
