# DM 工坊（DM Gongfang）· 架构与维护说明

本文档面向开发者与维护者，说明 **DM 工坊（V0.3.5）** 的软件层与数据层边界、模块入口、隔离试运行与打包审计方法。使用介绍见 [README.md](README.md)。

---

## 1. 软件层、数据层与扩展边界

- **软件层（本仓库）**：
  - `frontend/`：React + Vite 透明毛玻璃双主题桌面界面（薄荷青 / 雾蓝）。
  - `integration/`：纯 Node.js 原生 HTTP 回环服务、SQLite 存储（`node:sqlite`）、临床隐私出站预检、OOXML Word 表单引擎、知识库 FTS5 索引、MCP 端点与插件宿主。
  - `scripts/`：Windows .NET 桌面启动器（`Launcher.cs`）、打包脚本、源码与发行包审计脚本。
  - `test/`：65 项纯合成数据自动化回归测试（`node --test`）。
- **本机数据层（严禁进入代码仓库）**：
  - 默认设置目录：`%APPDATA%/DMWorkbench/`（保存 `settings.json`、`form-layouts.json`、`local-launchers.json`）。
  - 默认数据根目录：`%LOCALAPPDATA%/DMWorkbench/data`（保存项目数据库 `db/integrated.sqlite`、版本化项目文件、知识库原件、Windows DPAPI 加密连接凭据与校验备份）。
  - 可通过环境变量 `DM_WORKBENCH_DATA` 覆盖数据目录，通过 `DM_WORKBENCH_PORT` 指定回环端口（默认 `3026`）。
- **受控附件与可选组件**：
  - Word 节点附件定位规则由使用者保存在本机 `%APPDATA%/DMWorkbench/form-layouts.json`，空白模板按 SHA-256 指纹匹配，正文意见与签署日期保留人工办理。
  - 可选专业工具包按清单指纹与文件级 SHA-256 校验后在隔离进程中运行，卸载时保留全部项目业务数据。

---

## 2. 模块与源码索引

| 功能域 | 前端入口 | 后端 / 脚本入口 |
| :--- | :--- | :--- |
| 桌面启动与服务入口 | `frontend/index.html`、`frontend/src/main.jsx` | `scripts/Launcher.cs`、`scripts/build-launcher.ps1`、`integration/server.js` |
| 数据根隔离与校验备份 | `frontend/src/backup-panel.jsx` | `integration/data-root.js`、`integration/backup.js` |
| 项目概览、台账与里程碑 | `frontend/src/overview.jsx`、`core.jsx`、`ledger.jsx`、`workflow.jsx`、`workflow-packs.jsx` | `integration/ledger.js`、`workflow.js`、`workflow-presets.js` |
| 文件工作区与版本血缘 | `frontend/src/workspace.jsx`、`artifact-review.jsx` | `integration/workspace.js`、`runs.js` |
| 受控 Word 签字附件预填 | `frontend/src/sop-forms.jsx` | `integration/sop-forms.js`、`test/sop-forms.test.js` |
| 知识库与全文索引 | `frontend/src/resources.jsx`、`knowledge.jsx`、`batch-library.jsx` | `integration/files.js`、`knowledge.js`、`knowledge-adapters.js`、`knowledge-batch.js` |
| 隐私护栏、AI 对话与 MCP | `frontend/src/workspace-chat.jsx`、`api-panel.jsx`、`clinical-safety.jsx`、`review-context.jsx`、`mcp-panel.jsx` | `integration/clinical-policy.js`、`services.js`、`review.js`、`proxy.js`、`mcp.js` |
| 插件宿主与扩展台 | `frontend/src/local-desks.jsx`、`roster-prep.jsx`、`roster-match.js`、`roster-xlsx.js` | `integration/plugin-contract.js`、`plugin-host.js`、`catalog.js`、`job-isolation.js`、`local-desks.js` |
| 源码与发行审计 | — | `scripts/audit-source.mjs`、`scripts/audit-release.mjs`、`scripts/package.ps1` |

---

## 3. 本地开发、测试与隔离运行

基线环境：**Node.js 24.16+**，桌面启动器编译依赖 Windows 自带 `.NET Framework 4` `csc.exe`。

```powershell
npm.cmd ci
npm.cmd test
npm.cmd run build
```

在临时隔离目录中试运行（不读取也不改写本机默认用户目录）：

```powershell
$dmTrial = Join-Path ([IO.Path]::GetTempPath()) ('dm-trial-' + [guid]::NewGuid())
$env:APPDATA = Join-Path $dmTrial 'roaming'
$env:LOCALAPPDATA = Join-Path $dmTrial 'local'
Remove-Item Env:DM_WORKBENCH_DATA -ErrorAction SilentlyContinue
$env:DM_WORKBENCH_PORT = '3326'
npm.cmd start
```

### 常用环境变量

- `DM_WORKBENCH_PORT`：指定回环监听端口（默认 `3026`）。
- `DM_WORKBENCH_DATA`：覆盖数据根目录路径。
- `DM_WORKBENCH_NODE`：显式指定桌面启动器调用的 `node.exe`。
- `DM_COMPONENT_REPO`：覆盖在线组件发布目录仓库（默认 `zzw-1998/dm-gongfang`）。
- `DM_COMPONENT_GITHUB_TOKEN`：访问私有组件仓库时的只读令牌（公开仓库无需设置）。
- `CRF_PYTHON` / `CRF_RSCRIPT` / `CDISC_CORE_BIN`：按需指定可选扩展运行时。

---

## 4. 构建启动器、源码审计与维护约定

- **编译桌面启动器**：运行 `scripts/build-launcher.ps1 -Output <输出路径>` 编译 `DM工坊.exe`，可在隔离目录中用 `DM工坊.exe --check` 验证启动与 `/api/identity` 身份回执。
- **源码白名单与防泄密审计**：运行 `node scripts/audit-source.mjs` 检查所有纳入版本库的文件均在白名单内、无非法二进制、无本机用户路径或密钥片段。新增源码或文档静态资源时，需同步更新 `scripts/audit-source.mjs` 白名单。
- **测试原则**：所有新增测试一律采用纯合成虚拟数据，严禁将真实研究项目、受试者记录、内部 SOP 模板或本地路径写入源码与测试。
