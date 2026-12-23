# Changelog

## [0.5.0] - 2026-12-23

Build `20261223.1`.

- Finalized UI: hover float, sidebar icon micro-zoom, Night Mist dark theme, `Ctrl+K` command palette, project cockpit, and a resizable workspace split.
- Four-layer directories: `app/` (software), `components/` (JSON components), `plugins/` (verified plugins), and `data/` (local workbench, created on first launch).
- Single-file JSON components: one `*.workflow.json`, `*.form.json`, or `*.addon.json` file is one component.
- Team distribution packaging stages that four-layer layout and does not include `data/`.

## 0.4.1 — 2026-12-21

Build `20261221.1`. Focuses on offline multi-round CRF/deliverable QC tracking and usable in-memory outbound guardrails for fixed AI reviews.

- **Project QC Zone (`质控区`)**: New per-project offline QC tracker supporting multiple review topics (`CRF` / `DS` / `ECS` / `DMP` / `锁库包` / `其他`), multi-round rollover (`R1`, `R2`, … with optional links to workspace file versions), collapsible slice assignment table, inline status pills (`待处理` / `已修改` / `待外部确认` / `已处理` / `不采纳`), and batch status updates.
- **In-memory `.docx` comment & batch text import**: Extract Word comments (`word/comments.xml`, threaded replies in `commentsExtended.xml`, anchored excerpts and heading hints) strictly in memory without writing to disk or workspace, with duplicate fingerprint detection; also supports batch pasted text splitting and manual entry. QC data stays local in SQLite and is never auto-sent to AI or MCP.
- **Lightweight Fixed AI Review Guardrails (`准备专业审阅`)**: Extracts visible static text in memory (skipping `customXml`, author metadata, comments, deleted revisions, hidden text, fields, and images) without altering original workspace files; keeps hard-red PII/subject-record blocks while moving shell-metadata and connection notices to explicit one-click review confirmations; adds optional in-memory project/alias placeholder masking, expanded snippet range (`start` / `limit`, up to 120 items / 32,000 chars), fenced ```` ```json ```` reply parsing, and optional save metadata.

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
