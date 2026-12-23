<p align="center">
  <img src="frontend/public/zongzi.png" alt="DM Gongfang Logo" width="84" />
</p>

<h1 align="center">DM 工坊 (DM Gongfang)</h1>

<p align="center">
  <strong>Local-first desktop toolkit for Clinical Research Data Management (DM) — built with strict software/data isolation, outbound privacy guardrails, deterministic OOXML form filling, and zero-trace AI review.</strong>
</p>

<p align="center">
  <a href="#english">English</a> &nbsp;|&nbsp; <a href="#中文说明">中文说明</a> &nbsp;|&nbsp; <a href="PROJECT_HANDOFF.md">Architecture &amp; Maintenance</a> &nbsp;|&nbsp; <a href="LICENSE">MIT License</a>
</p>

<p align="center">
  <a href="https://github.com/zzw-1998/dm-gongfang/actions/workflows/ci.yml"><img src="https://github.com/zzw-1998/dm-gongfang/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
</p>

<p align="center">
  MIT License · Node.js 24.16+ · local-first · version 0.5.0 (build 20261223.1)
</p>

---

<a id="english"></a>

## English

### Why DM Gongfang?

Clinical Data Managers (DMs) routinely juggle multiple concurrent clinical studies while operating under strict confidentiality, GCP, and audit-trail requirements. **DM Gongfang** was built directly from frontline DM workflow pain points rather than as a generic AI wrapper:

- **Milestone & SOP clarity**: Replace ad-hoc memory checks and manual SOP hunting with structured milestone checklists, repeatable multi-round task logs, contract/enrollment tracking, and one-click pre-filling for controlled Word sign-off forms.
- **Database build preparation**: Keep blank CRF parsing/de-identification, structured Excel dictionaries, DS/ECS drafting, standard checks, and reusable study knowledge local and repeatable via pluggable add-ons.
- **Compliance-safe AI assistance**: Generic desktop AI agents often request broad filesystem permissions and persist sensitive chat logs. DM Gongfang confines AI strictly to a scoped **Project File Workspace**, scans outbound text locally for PHI/PII before sending, requires explicit per-request human confirmation, stores **zero raw conversation transcripts**, and outputs an editable review draft that enters the workspace only when manually approved.

### Core Architecture & Privacy Boundaries

| Layer | Responsibility | Data Boundary |
| :--- | :--- | :--- |
| **Software Layer** (this repo) | React UI (`frontend/`), zero-framework Node.js loopback server (`integration/`), Windows desktop launcher (`scripts/Launcher.cs`), and synthetic automated tests (`test/`). | Contains **zero** study data, **zero** internal SOP templates, and **zero** credentials. |
| **Local Data Layer** (user PC only) | SQLite database, versioned project files, local knowledge base originals, API keys, and verified offline backups. The folder name stays `DMWorkbench` so existing installs keep their data (`%LOCALAPPDATA%/DMWorkbench/data` on Windows). | Never synced to cloud; strictly separated from the software folder. On Windows, API keys are DPAPI blobs. Elsewhere they stay in process memory or come from `DM_GONGFANG_API_KEY`, and are not written to disk. |
| **User Config & Add-ons** | Single-file JSON components (`components/`: `*.workflow.json`, `*.form.json`, `*.addon.json`, plus backward-compatible `form-layouts.json`), account-local launchers (`local-launchers.json`), and SHA-256 verified tool plugins (`plugins/` or legacy `optional/`). | Loaded locally with integrity verification; packaged Team installs separate `app/`, `components/`, `plugins/`, and sibling `data/` so clean packages ship without personal data or knowledge bases. |

### Key Features

1. **Multi-Project Overview, Project Cockpit & Structured DM Workflows**
   - Unified dashboard for active studies, milestone completion, center-level enrollment totals, contract/invoice schedules, and upcoming due reminders.
   - Clickable Project Overview cockpit (4 KPI cards + upcoming milestones + quick actions), card/list view toggle with status filters, global `Ctrl + K` quick-jump palette, toast micro-feedback, and three frosted glass themes (**Mint**, **Blue**, and **Night Mist Dark**).
   - Built-in workflow presets (Randomization, Full DM, Combined) plus single-file JSON `*.workflow.json` packs, sub-checklists, and repeatable multi-round task histories.
2. **Project QC Zone (`质控区`) & Multi-Round Tracking**
   - Offline per-project QC tracker for CRFs and other deliverables with sequential `QC-001` IDs, multi-round open-item rollover, lightweight slice assignments, inline & batch status pills, batch pasted text parsing, and in-memory `.docx` comment extraction (threaded replies + duplicate detection without touching original files or sending to AI).
3. **Project File Workspace with Version Lineage & Resizable Split**
   - Versioned storage for de-identified CRFs, dictionaries, DS, ECS, protocols, and review outputs with SHA-256 fingerprints, state transitions, value diffing, local Office working copies, and artifact input lineage.
   - Draggable split-pane divider (persisted width), one-click **Focus Right** full-width mode, pinned tool headers, hover quick actions (`Download` / `Review` / `New Version`), recent-tools bar, and expandable AI chat linked to the editable draft pane.
4. **Deterministic OOXML Word Form Pre-Filling**
   - Matches user-supplied blank `.docx` templates by SHA-256 fingerprint, previews every exact change before writing, preserves original header tab alignment, inherited non-bold typography, and aligned checkboxes, while strictly leaving professional opinions and signatures manual.
5. **Zero-Trace Outbound-Guarded AI Review & Local MCP**
   - Works with any OpenAI Chat Completions–compatible endpoint (local Ollama or remote HTTPS with optional CONNECT proxy). Cloud calls stay off until you save a connection. On Windows, API keys are encrypted for the current user with DPAPI. On other systems the key stays in process memory for this run, or is read from `DM_GONGFANG_API_KEY`; it is not written to the data directory.
   - Local preflight scanner strips unsent Office shell metadata in memory (never modifying original files), supports one-click in-memory project/alias placeholder masking, hard-blocks high-risk PII/subject records while requiring explicit human confirmation for advisory warnings, and supports configurable snippet ranges and fenced JSON replies.
   - Responses stay ephemeral in an editable right-hand review draft; saving or clearing wipes the temporary chat session.
   - Includes a scoped, short-lived-token local **MCP** endpoint (`/mcp`, JSON-RPC `2025-11-25`) restricted to explicitly authorized file versions and indexed knowledge entries.
6. **Categorized Local Knowledge Base & Modular Add-On Host**
   - Local SQLite FTS5 full-text search across categorized references (`SOP`, `DS`, `ECS`, `Protocol`, `Standards`) with immutable source locators and conflict indicators.
   - Plug-in host with manifest fingerprint pinning, per-file SHA-256 checks, process isolation, and rollback support; also includes an offline browser-side follow-up roster reconciler.

### Visual Walkthrough *(100% Synthetic Demo Data)*

> **Data Safety Notice:** All screenshots below were captured in an isolated environment using purely synthetic demo studies (`ONC-SIM-2026`, `CARD-SIM-2026`) and contain no real clinical study, sponsor, site, or patient information.

| Dashboard Overview | Structured Milestones & Repeatable Rounds |
| :---: | :---: |
| ![Overview](docs/screenshots/01-overview.png) | ![Milestones](docs/screenshots/02-milestones.png) |

| Outbound Privacy Pre-Check & Human Gate | Zero-Trace Editable AI Review Draft |
| :---: | :---: |
| ![AI Guardrail](docs/screenshots/03-ai-guardrail.png) | ![Draft Review](docs/screenshots/04-draft-review.png) |

| Categorized Local Knowledge Base & Citations | Modular Add-On Architecture & DM Tool Chain |
| :---: | :---: |
| ![Knowledge Base](docs/screenshots/05-knowledge-base.png) | ![Add-ons](docs/screenshots/06-addons.png) |

### Quick Start (From Source)

Requires **Node.js 24.16+** (uses built-in `node:sqlite` and `node:test`). Two commands install dependencies and open a synthetic demo. `npm run demo` builds the UI when `dist/index.html` is missing, writes only under a new directory in the system temp folder, and listens on `http://127.0.0.1:3326`.

```bash
npm ci
npm run demo
```

```powershell
npm.cmd ci
npm.cmd run demo
```

Then open `http://127.0.0.1:3326`. Press `Ctrl+C` to stop. The demo studies are `ONC-SIM-2026` (肿瘤模拟项目) and `CARD-SIM-2026` (心内模拟队列): two active studies, one completed milestone out of eight, and 138 synthetic enrollments. Reminder dates are seven days after the day you start the demo. Cloud AI stays off. The six screenshots above are an earlier synthetic session of those same studies; the header date follows your clock.

```bash
npm test
node scripts/audit-source.mjs
```

The automated suite lives in `test/`. One test launches a registered desktop program and runs only on Windows; other platforms skip it. CI runs `npm ci`, `npm run build`, `npm test`, and `node scripts/audit-source.mjs` on `ubuntu-latest` and `windows-latest`.

### Platform matrix

Checked on Linux with Node.js 24.24.0 while preparing 0.4.0. macOS was not run. Windows DPAPI, `DM工坊.exe`, the native folder picker, and opening Office from the app were not exercised on a Windows desktop; the Windows CI job covers the automated commands only.

| Capability | Linux (checked here) |
| :--- | :--- |
| `npm ci`, `npm test`, `npm run build`, `npm run demo` | Pass. The demo page and `/api/state` show the two synthetic studies. |
| Remote API key | Saved and used in-process. The key is absent from the temp data files. `DM_GONGFANG_API_KEY` works the same way and is not copied into the database. |
| Folder picker | Returns a notice to type the path. The dialog does not fail the request. |
| Office working copy | The copy is created. The response tells you to download it, edit it, and confirm the new version. |
| Registered desktop `.exe` and `scripts/Launcher.cs` | The server returns a notice instead of starting a Windows program. Use `npm run demo` or `npm start`. |

On Windows, API keys still go through DPAPI for the current user. The launcher accepts both `"app":"dm-gongfang"` and the pre-0.4.0 id `"app":"personal-dm-workbench"`.

### Names that stay

The public id is **DM 工坊 / dm-gongfang**. These older strings stay because changing them would hide existing local data:

- Directory `DMWorkbench` (settings, data, and the Edge app profile).
- Workspace file marker `format: "personal-dm"` in `workbench.json` and backups.
- Temporary job locks named `personal-dm-runs-v1` / `personal-dm-task/1`.
- Default catalog repository `zzw-1998/dm-gongfang` (the public GitHub repo) and the MIT copyright line for that account.
- Packaging editions `Core`, `Personal`, and `Team` in `scripts/package.ps1` (`Team` outputs a clean four-layer layout: `DM工坊.exe`, `app/`, `components/`, `plugins/`, with zero `data/`). The core zip name is `dm-gongfang-<version>-windows-x64.zip`.

`DM_COMPONENT_GITHUB_TOKEN` is optional. The public catalog never reads Git credentials. A 401/403/404 without that variable shows a Chinese notice, including when GitHub rate-limits with HTTP 403.

### Extension desk

An empty desk says the account has none registered and tells you to add `local-launchers.json` beside `settings.json` (`dm-local-desks-v1`). Desktop programs open on Windows only. Other systems can register a local Node service, or use **附加组件**.

---

<a id="中文说明"></a>

## 中文说明

### 项目定位

**DM 工坊（DM Gongfang）** 是一款面向临床研究数据管理（DM）一线日常工作的**纯本地桌面工具**。整个项目围绕真实岗位痛点打磨，核心原则是**减少机械重复、严守临床数据合规与保密边界**：

- **里程碑与 SOP 节点清单化**：将分散在 SOP 中的各阶段前置任务、交付物清单与多轮可重复核查任务结构化沉淀，同时集中管理合同开票与各分中心入组进度，不再单纯依赖个人记忆。
- **受控 Word 签字附件确定性预填**：按空白原件 SHA-256 指纹校验本机受控模板，预填项目编号、名称、版本号与业务勾选项，自动处理页眉右对齐防折行、字体继承与复选框对齐，专业审阅意见与签字日期严格保留人工办理。
- **四层物理隔离与单文件 JSON 组件**：仓库仅包含通用的软件层底座；面向日常运行与团队分发提供清晰四层目录（`app/` 软件层、`components/` 单文件 JSON 组件层、`plugins/` 工具插件层、`data/` 个人数据层，含各自标识文件）。发给同事的分发包默认剔除 `data/`（零项目、零知识库、零密钥），同事双击即自动初始化空白 `data/`；增删组件只需放入或删除 `components/` 下的单个 `.workflow.json` / `.form.json` / `.addon.json`。
- **克制的“不留痕”受控 AI 辅助**：针对传统 Agent 权限宽、留痕多的问题，内置临床研究场景指令，将 AI 严格限定在项目文件工作区内；每次外发前先由本机程序扫描敏感信息（红区拦截、存疑人工逐次确认并明示实际发送片段），交互过程不落盘留存敏感原文，仅在右侧输出可实时编辑的审核草稿，经人工确认后才保存到工作区归档。

### 主要功能模块

1. **多项目概览、项目驾驶舱与三套主题**：在研项目汇总、项目概况四卡 KPI 驾驶舱与即将进行提醒、我的项目卡片/列表视图切换、`Ctrl + K` 全局快捷跳转，提供淡青绿 / 淡蓝 / 夜雾深色三套毛玻璃主题与细腻微动效。
2. **项目里程碑与单文件流程包**：支持通用四节点及三类内置 DM 流程预设（单纯随机化、完整数据管理、随机化 + 数据管理），支持 Excel/CSV 批量导入任务步骤、可重复多轮记录及 `components/*.workflow.json` 单文件流程包管理。
3. **项目质控区（离线留痕）**：按项目与交付物维护多轮质控台账（自动 `QC-001` 编号、轮次滚存、轻量切片分工、行内与批量状态切换），支持纯内存提取 `.docx` 批注（自动合并嵌套回复与去重，不落盘、不改原件、不接入 AI）及批量粘贴文本拆条。
4. **项目文件工作区与可拖拽分栏**：统一管理方案、已脱敏 CRF、数据字典、DS、ECS、审阅报告与签字附件副本，支持版本演进、SHA-256 指纹、差异对比、来源血缘追溯与本机 Office 副本编辑；支持拖拽调节左右栏宽、「专注右侧」全宽模式、文件悬停快捷操作与最近使用工具栏。
5. **本机分类知识库与检索**：按 `SOP` / `DS` / `ECS` / `方案` / `标准` 等分类管理本机资料，基于 SQLite FTS5 建立可溯源全文索引，支持批量导入、版本冲突提示与原文定位。
6. **受控 AI 对话、固定审阅与本机 MCP**：支持兼容 OpenAI Chat Completions 的本机或远程 HTTPS 接口。云端调用默认关闭。Windows 上密钥经当前账户 DPAPI 加密；其他系统只放在本次进程内存，或从环境变量 `DM_GONGFANG_API_KEY` 读取，不写入数据目录。内置本机只读短时令牌 MCP 端点（`/mcp`）。
7. **扩展台与离线预检**：支持按 SHA-256 登记本机桌面工具入口，并内置全离线浏览器端随访名单预检与标准名单导出工具。
8. **本机校验备份与隔离恢复**：支持在「设置 → 备份与恢复」中生成含完整性校验的快照并恢复至独立空目录。

### 源码运行与测试

环境要求：**Node.js 24.16 及以上**（直接使用内置 `node:sqlite` 与 `node:test`）。

```bash
npm ci
npm run demo
```

```powershell
npm.cmd ci
npm.cmd run demo
```

`npm run demo` 会在缺少 `dist/index.html` 时先构建界面，再在系统临时目录里写入合成项目（`ONC-SIM-2026` / `CARD-SIM-2026`）并启动服务。它不会读写本机已有的 `DMWorkbench` 数据目录。浏览器打开 `http://127.0.0.1:3326`。`Ctrl+C` 停止。云端 AI 保持关闭。

数据目录名仍是 `DMWorkbench`，已有安装不用迁移。平台差异、保留的旧标识和扩展台登记方式见上方英文说明。自动化测试用 `npm test`（其中一项桌面启动测试只在 Windows 上运行）。更多模块与环境变量见 [架构与维护说明](PROJECT_HANDOFF.md)。安全报告见 [SECURITY.md](SECURITY.md)。

### 开源协议

本项目基于 [MIT License](LICENSE) 开源。
