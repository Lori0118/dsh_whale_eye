# dsh_whale_eye（看）— DSH 视频整合插件

> **这是一个整合 / 二开项目，不是从零原创。** 它把几个已有的 DSH 插件合并成一个「看」插件，并新增了一个基于 Video2Agent 的统一视频理解入口 `watch`。原有代码的作者与许可保留在下方与 `LICENSE` / `THIRD_PARTY_NOTICES.md` 里。

## 它整合了什么

| 来源 | 在本插件里的位置 | 做了什么 |
|---|---|---|
| [dsh-bili-subagent](https://github.com/Yuuyuko-uu/dsh-bili-subagent) 1.0.7（fork 自 [c1overzz/dsh-bili-scroll](https://github.com/c1overzz/dsh-bili-scroll)，MIT） | 根目录 `index.js` / `client.js` / `lib/` / `vendor/bilibili-mcp/` | 14 个 `bili_*` 工具、谷时定时刷、`/api/bili-duty` 设置页、视频卡片墙；本插件在它的底座上继续改 |
| dsh-bili-whale 0.4.6（MIT） | `vendor/whale/`（lib + tools），由 `index.js` 调用 `whalePlugin.apply(ctx)` | 自主生物钟/夜间窗口、两本日记、评论 / 私信 / 直播监听、分享 @、AI 评论闸；配置仍读 `~/.dsh/bili-whale.config.json`，路由 `/dsh-bili/api/*` |
| [Video2Agent](https://github.com/Harm0ny-AI/Video2Agent) 0.8.x（Apache-2.0，**外部依赖，不打包**） | `lib/watch-engine.js` 通过 `video2agent` CLI 调用 | 统一视频理解入口 `watch`：URL/本地视频入库、字幕/OCR 检索、转写、抽帧、裁剪、回看、原帧证据；共享本地库 `~/.video2agent` |

不包含：实时看屏插件（`whale_eye` / `sense_now`）、`video_index`、`dsh-whale-eye`——这些是另一条「即时看」路线，不在本仓库。

## 功能

- **线上刷视频（B 站）**：`bili_search` / `bili_subtitle` / `bili_comments` / `bili_scan`（派子代理挑视频并写报告）等工具；谷时自动刷；私信 / 评论 / 三连 / 动态。
- **视频理解**：一个 `watch` 工具，动作：
  - `watch`：把 URL 或本地绝对路径入库（Video2Agent `ingest`），返回 `video_id`、标题、时长、字幕预览；
  - `find`：线上找候选（B 站 / YouTube / 抖音）；
  - `search` / `transcript`：在转写与画面文字（OCR）里按关键词搜时间码，或读某段转写；
  - `frames`：按时间点或区间抽原帧（可 `at` / `start` / `end` / `fps` / `count` / `crop` / `scale` / `windows` / `sheet`），通过 DSH attachments 返回图片；
  - `digest` / `overview` / `list` / `doctor`：摘要、元数据、本地库列表、环境自检。
- **本地视频**：`watch{action:"watch", source:"C:\\path\\to\\video.mp4"}` 或 `frames` 直接传本地路径，走同一个引擎。
- **深看接入**：刷 B 站的提示词模板与配置里的 `scanPrompt` / `watchPrompt` 已改为「`bili_subtitle` 轻量扫字幕 → 需要核对画面 / 图表 / 小字 / 没字幕时用 `watch`」。B 站登录态仍走原 `~/.dsh/bili-duty/bili_credential.json`。
- **旧 whale 行为**：`vendor/whale` 里的生物钟 / 两本日记 / 监听 / 分享 仍按原逻辑运行。它的「养鱼」设置页**没有**并入本插件的设置界面；改配置请直接编辑 `~/.dsh/bili-whale.config.json`（或走 `/dsh-bili/api/*`，需要宿主内认证）。

## 安装

要求：

1. DSH 桌面端（本版在 **DSH 0.3.0-rc.4 / Windows 11** 上实测；更早版本未验证）。
2. Node.js ≥ 22（DSH 自带）。
3. Python ≥ 3.11，并安装 Video2Agent CLI：

   ```powershell
   py -3.12 -m pip install --upgrade video2agent
   video2agent doctor
   ```

   如果 `video2agent` 不在 PATH：设置环境变量 `VIDEO2AGENT_BIN` 指向 `video2agent.exe`，或 `VIDEO2AGENT_PYTHON` 指向对应 Python。
4. FFmpeg / ffprobe 在 PATH（Video2Agent 也会在必要时尝试自动下载）。

安装插件（推荐先 link 本地副本再重启 DSH 桌面端）：

```powershell
git clone https://github.com/Lori0118/dsh_whale_eye.git
cd dsh_whale_eye
dsh plugin --profile desktop add "link:<你的克隆目录绝对路径>"
# 重启 DSH 桌面端
```

> 改动 `dsh.profile.bundles` 后需要重启 DSH 桌面端；只改本插件源码 / 提示词通常会被 HMR 热载。

安装后：

- `dsh_whale_eye` 应出现在 DSH 插件表；工具表里出现 `watch` 与 `bili_*`。
- 在 DSH 设置页打开「刷B站」，按提示装依赖 / 扫码登录 B 站；`bili_whoami` 可验登录态。
- `~/.dsh/bili-duty/config.json` 与 `~/.dsh/bili-whale.config.json` 会在首次启动时自动生成默认值。
- 可选：`DSH_WHALE_EYE_SELFTEST=1 node selfcheck.mjs`（跳过 whale 常驻定时器，只验宿主半端与 client 半端）；`WATCH_SMOKE_VIDEO=vid_xxx node test/watch-smoke.mjs` 验 `watch` 的 list/search/transcript/frames。

## 数据与凭据

- 不内置任何账号、Cookie、token、QQ 号或路径；全部运行数据在用户本机。
- B 站登录态：`~/.dsh/bili-duty/bili_credential.json`（扫 B 站码，凭证仅写本机）与 whale 子模块用的 `~/.bili-ai/credentials.json`（两份互不相通，均为原有实现）。
- 刷 B 站配置：`~/.dsh/bili-duty/config.json`；whale 配置：`~/.dsh/bili-whale.config.json`；Video2Agent 库：`~/.video2agent/`。
- 本插件不发送遥测；联网仅来自 B 站 API、Video2Agent 的平台访问 / 组件下载 / 可选云端 ASR-OCR（默认关闭）。正式使用前请自行审阅源码与上游依赖。

## 权限与风险

- `watch` 能读取本机视频/绝对路径、调用 ffmpeg 与 Video2Agent；`bili_*` 能操作你的 B 站账号（评论 / 私信 / 动态等，默认保守设置）。只在你信任的会话与宿主里启用。
- 自动刷 / 监听依赖 `~/.dsh/bili-duty/config.json` 与 `~/.dsh/bili-whale.config.json` 的保守默认值；修改前先读设置页说明与上游文档。
- whale 子模块的常驻定时器在插件加载时启动；做离线自检时用 `DSH_WHALE_EYE_SELFTEST=1` 跳过。
- 许可证：本整合及修改部分 MIT；`vendor/bilibili-mcp` 为 MIT（AGI_Ananas）；`vendor/whale` 来自 MIT 许可的 dsh-bili-whale；Video2Agent 为外部 Apache-2.0 依赖，详见 `THIRD_PARTY_NOTICES.md`。

## 已知限制 / 未做

- 未并入旧 dsh-bili-whale 的「养鱼」设置页（client）；只保留其行为与配置文件/API。
- 实时看屏 / 流式输入不在本仓库；`video_index` 工具已不再注册（长视频理解统一用 `watch`）。
- 视频理解质量取决于 Video2Agent 引擎、是否安装本地 ASR/OCR 组件及字幕情况；B 站未登录时可能走画面硬字幕 OCR，个别段落会有噪声。
- 跨平台：主要在 Windows 11 上实测；macOS / Linux 可能需要自备 FFmpeg 路径与依赖，欢迎反馈。
