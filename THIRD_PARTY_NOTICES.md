# Third-Party Notices / 来源与致谢

本项目是整合与二次开发，不含以下项目的全部功能，但其代码/设计来自它们：

1. **dsh-bili-subagent 1.0.7** — MIT
   - 上游 fork 自 **c1overzz/dsh-bili-scroll**（MIT，dsh-bili-duty contributors）。
   - 修改 by Yuuyuko-uu；本仓库的根目录 host/client 与 `lib/`、`vendor/bilibili-mcp/` 在其基础上集成 `watch`。
   - 许可全文见根目录 `LICENSE`。

2. **dsh-bili-whale 0.4.6** — MIT（按其 package.json 声明）
   - 位于 `vendor/whale/`（`lib/` + `tools/`，省略了原设置页 client 与文档），作为子模块由根 `index.js` 调用。
   - 功能：自主生物钟、两本日记、评论/私信/直播监听、分享 @、AI 评论闸、bili.mjs 工具链。
   - 原仓库与本机补丁来源：DSH 视频整合内部 fork；按 MIT 许可再分发，保留原版权与许可声明。

3. **bilibili-mcp** — MIT，Copyright (c) 2026 AGI_Ananas
   - 位于 `vendor/bilibili-mcp/`，许可文件随附（`vendor/bilibili-mcp/LICENSE`）。

4. **Video2Agent**（Harm0ny-AI/Video2Agent）— Apache-2.0
   - **外部依赖，不随本仓库分发**。请通过 `pip install video2agent` 或 https://github.com/Harm0ny-AI/Video2Agent 获取。
   - 本仓库 `lib/watch-engine.js` 只是调用它的 CLI（`video2agent`）并整理返回结果。

5. **qrcode**（npm `qrcode@1.5.4`）— MIT，作为运行时依赖声明在 `package.json`，不随仓库分发源码。

6. **DeepSeek Harness (DSH)** — 运行宿主，不在本仓库分发。

## 本整合新增的部分

- `lib/watch-engine.js`：`watch` 工具定义与 Video2Agent CLI 适配（JSON → 文本/时间码/图像附件）。
- 将 dsh-bili-whale 作为 `vendor/whale` 子模块重新挂载，与刷 B 站工具共处一个插件。
- 调整 SCAN / WATCH 提示词，让深看统一走 `watch`。
- 公共发布版清理了个人路径、账号、名称等隐私内容。
