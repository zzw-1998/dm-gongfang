# DM 工坊（DM Gongfang）· 架构与维护说明

本文档面向开发者与维护者，说明 **DM 工坊（dm-gongfang，V0.5.0，build 20261223.1）** 的四层目录边界、模块入口、隔离试运行与打包审计方法。使用介绍见 [README.md](README.md)。

---

## 1. 软件层、数据层与扩展边界

- **软件层（本仓库 / 运行态 `app/`）**：
  - `frontend/`：React + Vite 透明毛玻璃三主题桌面界面（淡青绿 / 淡蓝 / 夜雾深色）。
  - `integration/`：纯 Node.js 原生 HTTP 回环服务、四层目录解析（`layout.js`）、单文件组件存储（`components.js`）、SQLite 存储（`node:sqlite`）、临床隐私出站预检、OOXML Word 表单引擎、知识库 FTS5 索引、MCP 端点与插件宿主。
  - `scripts/`：Windows .NET 桌面启动器（`Launcher.cs`，同时兼容扁平开发目录与四层 `app/` 布局）、打包脚本（`Core` / `Personal` / `Team`）、源码与发行包审计脚本。
  - `test/`：纯合成数据自动化回归测试（`node --test`）。其中一项已登记桌面入口测试只在 Windows 上运行。
- **组件层与插件层（运行态 `components/` 与 `plugins/`）**：
  - `components/` 带 `components.json` 标识，采用「一文件一组件」：`*.workflow.json`（流程包）、`*.form.json`（受控表单定位规则）、`*.addon.json`（其他组件清单），并向后兼容旧版 `%APPDATA%/DMWorkbench/form-layouts.json` 与库内记录。
  - `plugins/` 带 `plugins.json` 标识，按清单指纹与文件级 SHA-256 校验后在隔离进程中运行（优先于旧版 `optional/`），卸载时保留全部项目业务数据。
- **本机数据层（严禁进入代码仓库与 Team 安装包）**：
  - 扁平/开发安装默认数据目录名保持 `DMWorkbench`（`%LOCALAPPDATA%/DMWorkbench/data`）；四层打包布局默认在 `app/` 同级自动生成独立 `data/`（带 `workbench.json` 标识），物理上与 `app/` 互不包含。
  - 默认设置目录：`%APPDATA%/DMWorkbench/`（保存 `settings.json`、`local-launchers.json` 及兼容读取旧版 `form-layouts.json`）。Windows 上的 API 密钥以当前账户 DPAPI 密文存放；其他系统仅驻留进程内存或读取 `DM_GONGFANG_API_KEY`，不落盘。
  - 可通过环境变量 `DM_WORKBENCH_HOME`、`DM_WORKBENCH_COMPONENTS`、`DM_WORKBENCH_PLUGINS`、`DM_WORKBENCH_DATA` 与 `DM_WORKBENCH_PORT`（默认 `3026`）灵活覆盖各层路径。

---

## 2. 模块与源码索引

| 功能域 | 前端入口 | 后端 / 脚本入口 |
| :--- | :--- | :--- |
| 桌面启动与四层目录入口 | `frontend/index.html`、`frontend/src/main.jsx` | `scripts/Launcher.cs`、`scripts/build-launcher.ps1`、`integration/server.js`、`integration/layout.js`、`integration/components.js` |
| 数据根隔离与校验备份 | `frontend/src/backup-panel.jsx` | `integration/data-root.js`、`integration/backup.js` |
| 项目概览、台账、里程碑与质控区 | `frontend/src/overview.jsx`、`core.jsx`、`ledger.jsx`、`workflow.jsx`、`workflow-packs.jsx`、`qc.jsx` | `integration/ledger.js`、`workflow.js`、`workflow-presets.js`、`qc.js` |
| 文件工作区与版本血缘 | `frontend/src/workspace.jsx`、`artifact-review.jsx` | `integration/workspace.js`、`runs.js` |
| 受控 Word 签字附件预填 | `frontend/src/sop-forms.jsx` | `integration/sop-forms.js`、`test/sop-forms.test.js` |
| 知识库与全文索引 | `frontend/src/resources.jsx`、`knowledge.jsx`、`batch-library.jsx` | `integration/files.js`、`knowledge.js`、`knowledge-adapters.js`、`knowledge-batch.js` |
| 隐私护栏、AI 对话与 MCP | `frontend/src/workspace-chat.jsx`、`api-panel.jsx`、`clinical-safety.jsx`、`review-context.jsx`、`mcp-panel.jsx` | `integration/clinical-policy.js`、`services.js`、`review.js`、`proxy.js`、`mcp.js` |
| 插件宿主与扩展台 | `frontend/src/local-desks.jsx`、`roster-prep.jsx`、`roster-match.js`、`roster-xlsx.js` | `integration/plugin-contract.js`、`plugin-host.js`、`catalog.js`、`job-isolation.js`、`local-desks.js` |
| 源码与发行审计 | — | `scripts/audit-source.mjs`、`scripts/audit-release.mjs`、`scripts/package.ps1` |

---

## 3. 本地开发、测试与隔离运行

基线环境：**Node.js 24.16+**，桌面启动器编译依赖 Windows 自带 `.NET Framework 4` `csc.exe`。

```bash
npm ci
npm test
npm run build
npm run demo
```

`npm run demo` 自己创建临时数据目录并启动 `http://127.0.0.1:3326`，不会改写本机 `DMWorkbench`。需要手动指定隔离目录时，把 `APPDATA`、`LOCALAPPDATA` 指到临时文件夹并去掉 `DM_WORKBENCH_DATA`，再执行 `npm start`。

### 常用环境变量

- `DM_WORKBENCH_PORT`：指定回环监听端口（默认 `3026`）。
- `DM_WORKBENCH_HOME` / `DM_WORKBENCH_COMPONENTS` / `DM_WORKBENCH_PLUGINS`：覆盖四层目录总根、组件目录与插件目录。
- `DM_WORKBENCH_DATA`：覆盖数据根目录路径。
- `DM_WORKBENCH_NODE`：显式指定桌面启动器调用的 `node.exe`。
- `DM_COMPONENT_REPO`：覆盖在线组件发布目录（默认是公开仓库 `zzw-1998/dm-gongfang`）。
- `DM_COMPONENT_GITHUB_TOKEN`：可选。只有设置了它，刷新公开目录才会带 Bearer 令牌。未设置时不会读取本机 Git 凭据；HTTP 403（含 GitHub 限流）会返回中文说明。
- `DM_GONGFANG_API_KEY`：非 Windows 上为远程模型连接提供密钥。进程只在调用时读取，不写入数据目录。Windows 仍使用 DPAPI，不读取这个变量代替 DPAPI。
- `DM_GONGFANG_DEMO_PORT`：`npm run demo` 的端口（默认同 `DM_WORKBENCH_PORT`，都未设置时为 `3326`）。
- `CRF_PYTHON` / `CRF_RSCRIPT` / `CDISC_CORE_BIN`：按需指定可选扩展运行时。

---

## 4. 构建启动器、源码审计与维护约定

- **编译桌面启动器**（仅 Windows）：运行 `scripts/build-launcher.ps1 -Output <输出路径>` 编译 `DM工坊.exe`，可在隔离目录中用 `DM工坊.exe --check` 验证启动与 `/api/identity` 身份回执。校验同时接受 `dm-gongfang` 与 0.4.0 之前的 `personal-dm-workbench`。非 Windows 请使用 `npm start` 或 `npm run demo`。
- **源码白名单与防泄密审计**：运行 `node scripts/audit-source.mjs` 检查所有纳入版本库的文件均在白名单内、无非法二进制、无本机用户路径或密钥片段。新增源码或文档静态资源时，需同步更新 `scripts/audit-source.mjs` 白名单。
- **测试原则**：所有新增测试一律采用纯合成虚拟数据，严禁将真实研究项目、受试者记录、内部 SOP 模板或本地路径写入源码与测试。
