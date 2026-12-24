/**
 * watch-engine.js —— 「看」的统一视频理解层。
 *
 * 底层引擎：Video2Agent 的 Python CLI（video2agent）。这一层只做三件事：
 *   1. 找对 CLI、调用、拿回 JSON（不 import 它的 Python 代码，不 fork 它）；
 *   2. 把时间码/字幕/画面帧整理成会话能用的文本与图像附件；
 *   3. 暴露一个统一入口 watch：watch / find / search / transcript / frames / digest / overview / list / doctor。
 *
 * 约定：所有调用都是本地子进程；VIDEO2AGENT_NO_UPDATE_CHECK=1 关掉它自带的更新检查。
 * 共享库：~/.video2agent（library.db + media），不在本插件目录里写运行数据。
 */
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { basename, extname, join } from 'node:path'
import { homedir, tmpdir } from 'node:os'

const IS_WIN = process.platform === 'win32'
const MAX_TEXT = 24_000
const TOOL_TIMEOUT_MS = 600_000

const ROUTING = `## 看（watch）— 唯一的视频理解入口（底层 Video2Agent）
要看视频/找视频里的画面或时间点时，先用 \`watch\` 工具（本地视频库 ~/.video2agent）：
- 给链接或本地路径问内容：\`watch{action:"watch", source}\` 入库；已入库的用返回的 video_id。
- 字幕/画面文字里找某句：\`watch{action:"search", video_id, query}\`；读某一段：\`watch{action:"transcript", video_id, start, end}\`。
- 画面细节（按钮、图表、小字、动作先后）：\`watch{action:"frames", video_id|source, at:"00:24"} \` 或给 start/end/count/fps/crop，返回带时间码的原帧图。
- 线上找候选（B站/YouTube/抖音）：\`watch{action:"find", query}\`；\`list\` 看本地库；\`digest\` 一次拿转写+关键帧摘要。
- \`bili_*\` 工具仍负责 B 站账号、轻量字幕、评论与互动；凡是要"看画面/核对原帧/看本地视频"都用 watch，不要另起抽帧脚本。
- 实时看屏幕（现在屏幕上是什么）不归 watch，用 whale_eye（「即时看」dsh_whale_eye_live）。
- 结果是证据：回答画面类问题要带时间码；没看过的帧别猜；字幕来自 OCR 时可能有噪声。`

function candidates() {
  const out = []
  const push = (p) => { if (p && !out.includes(p)) out.push(p) }
  push(process.env.VIDEO2AGENT_BIN)
  const local = process.env.LOCALAPPDATA || join(homedir(), 'AppData', 'Local')
  for (const py of ['Python312', 'Python313', 'Python311']) {
    push(join(local, 'Programs', 'Python', py, 'Scripts', IS_WIN ? 'video2agent.exe' : 'video2agent'))
  }
  for (const dir of String(process.env.PATH || '').split(IS_WIN ? ';' : ':')) {
    if (!dir) continue
    push(join(dir.trim().replace(/^"|"$/g, ''), IS_WIN ? 'video2agent.exe' : 'video2agent'))
  }
  return out
}

export function resolveCli() {
  for (const c of candidates()) {
    try { if (existsSync(c)) return c } catch { /* 下一个 */ }
  }
  return IS_WIN ? 'video2agent.exe' : 'video2agent'
}

function runCli(args, timeoutMs = TOOL_TIMEOUT_MS) {
  return new Promise((resolve) => {
    let child
    try {
      child = spawn(resolveCli(), args, {
        windowsHide: true,
        env: {
          ...process.env,
          VIDEO2AGENT_NO_UPDATE_CHECK: '1',
          PYTHONIOENCODING: 'utf-8',
          PYTHONUTF8: '1',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      })
    } catch (e) {
      resolve({ code: -1, stdout: '', stderr: String(e?.message || e) })
      return
    }
    let out = ''
    let err = ''
    let settled = false
    const timer = setTimeout(() => {
      try { child.kill() } catch { /* ignore */ }
      finish({ code: -2, stdout: out, stderr: `${err}\n[watch] video2agent 超时（${Math.round(timeoutMs / 1000)}s）已终止` })
    }, Math.max(1000, timeoutMs))
    const finish = (r) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(r)
    }
    child.stdout.on('data', (d) => { out += d.toString('utf8'); if (out.length > 6_000_000) out = out.slice(-3_000_000) })
    child.stderr.on('data', (d) => { err += d.toString('utf8'); if (err.length > 300_000) err = err.slice(-150_000) })
    child.on('error', (e) => finish({ code: -1, stdout: out, stderr: String(e?.message || e) }))
    child.on('close', (code) => finish({ code: code ?? -1, stdout: out, stderr: err }))
  })
}

function parseJson(text) {
  const t = String(text || '').trim()
  if (!t) return null
  const i = t.indexOf('{')
  const j = t.lastIndexOf('}')
  if (i < 0 || j <= i) return null
  try { return JSON.parse(t.slice(i, j + 1)) } catch { return null }
}

function clip(text, max = MAX_TEXT) {
  const s = String(text ?? '')
  return s.length <= max ? s : `${s.slice(0, max)}\n…[已截断，原文 ${s.length} 字符]`
}

function failure(step, r) {
  const detail = clip(`${r.stderr || ''}\n${r.stdout || ''}`.trim(), 1500)
  return { text: `watch 调用 video2agent ${step} 失败（exit ${r.code}）：\n${detail}`, meta: { ok: false, step, exit: r.code } }
}

function attachService(ctx) {
  let svc = null
  try { if (typeof ctx?.get === 'function') svc = ctx.get('attachments') } catch { /* ignore */ }
  if (!svc) { try { svc = ctx?.attachments } catch { /* ignore */ } }
  return svc || null
}

async function attachImages(ctx, paths, { max = 8 } = {}) {
  const svc = attachService(ctx)
  const out = []
  const notes = []
  if (!svc?.saveImage) {
    for (const p of paths.slice(0, max)) notes.push(`（无 attachments 服务，图在本地：${p}）`)
    return { refs: out, notes }
  }
  for (const p of paths.slice(0, max)) {
    try {
      const data = readFileSync(p)
      const ext = extname(p).toLowerCase()
      const mediaType = ext === '.png' ? 'image/png' : 'image/jpeg'
      const ref = await svc.saveImage.call(svc, { data, mediaType, name: `watch-${basename(p)}` })
      out.push(ref)
    } catch (e) {
      notes.push(`（一帧读不到：${basename(p)} — ${e?.message || e}）`)
    }
  }
  return { refs: out, notes }
}

function frameOutDir() {
  const dir = join(tmpdir(), 'dsh-whale-eye-watch-frames', `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`)
  mkdirSync(dir, { recursive: true })
  return dir
}

async function execute(ctx, args = {}) {
  const action = String(args.action || 'watch').trim().toLowerCase()
  const vid = args.video_id ? String(args.video_id) : ''
  const timeout = action === 'watch' ? 540_000 : TOOL_TIMEOUT_MS

  if (action === 'watch') {
    const source = String(args.source || '').trim()
    if (!source) return { text: 'watch 需要 source：视频 URL 或本地文件的绝对路径。', meta: { ok: false } }
    const cliArgs = ['ingest', source, '--json', '--profile', String(args.profile || 'auto')]
    if (args.language) cliArgs.push('--language', String(args.language))
    if (args.force) cliArgs.push('--force')
    const r = await runCli(cliArgs, timeout)
    const data = parseJson(r.stdout)
    if (r.code !== 0 || !data) return failure('ingest', r)
    const vidOut = data.video_id || data.id || ''
    const text = clip(JSON.stringify(data, null, 2))
    return { text: `已入库/已存在（video_id=${vidOut}）。\n${text}`, meta: { ok: true, action, video_id: vidOut } }
  }

  if (action === 'find') {
    const query = String(args.query || '').trim()
    if (!query) return { text: 'watch find 需要 query（关键词或 UID/space URL）。', meta: { ok: false } }
    const cliArgs = ['discover', query, '--json', '--platform', String(args.platform || 'auto'), '--limit', String(Math.max(1, Math.min(30, Number(args.limit) || 8)))]
    if (args.creator) cliArgs.push('--creator', String(args.creator))
    const r = await runCli(cliArgs, timeout)
    const data = parseJson(r.stdout)
    if (r.code !== 0 || !data) return failure('discover', r)
    return { text: clip(JSON.stringify(data).slice(0, MAX_TEXT)), meta: { ok: true, action } }
  }

  if (action === 'search') {
    const query = String(args.query || '').trim()
    if (!query) return { text: 'watch search 需要 query。', meta: { ok: false } }
    const cliArgs = ['search', query, '--json', '--compact', '--limit', String(Math.max(1, Math.min(30, Number(args.limit) || 8)))]
    if (vid) cliArgs.push('--video', vid)
    if (args.start) cliArgs.push('--start', String(args.start))
    if (args.end) cliArgs.push('--end', String(args.end))
    const r = await runCli(cliArgs, timeout)
    const data = parseJson(r.stdout)
    if (r.code !== 0 || !data) return failure('search', r)
    return { text: clip(JSON.stringify(data).slice(0, MAX_TEXT)), meta: { ok: true, action } }
  }

  if (action === 'transcript') {
    if (!vid) return { text: 'watch transcript 需要 video_id（先用 watch 入库）。', meta: { ok: false } }
    const cliArgs = ['transcript', vid, '--json', '--compact', '--max-chars', String(Math.max(200, Math.min(20000, Number(args.max_chars) || 6000)))]
    if (args.start) cliArgs.push('--start', String(args.start))
    if (args.end) cliArgs.push('--end', String(args.end))
    const r = await runCli(cliArgs, timeout)
    const data = parseJson(r.stdout)
    if (r.code !== 0 || !data) return failure('transcript', r)
    return { text: clip(JSON.stringify(data).slice(0, MAX_TEXT)), meta: { ok: true, action } }
  }

  if (action === 'digest') {
    if (!vid) return { text: 'watch digest 需要 video_id。', meta: { ok: false } }
    const cliArgs = ['digest', vid, '--json', '--max-chars', String(Math.max(200, Math.min(20000, Number(args.max_chars) || 6000))), '--frames', String(Math.max(1, Math.min(16, Number(args.count) || 6)))]
    const r = await runCli(cliArgs, timeout)
    const data = parseJson(r.stdout)
    if (r.code !== 0 || !data) return failure('digest', r)
    return { text: clip(JSON.stringify(data).slice(0, MAX_TEXT)), meta: { ok: true, action } }
  }

  if (action === 'overview') {
    if (!vid) return { text: 'watch overview 需要 video_id。', meta: { ok: false } }
    const r = await runCli(['overview', vid, '--json'], timeout)
    const data = parseJson(r.stdout)
    if (r.code !== 0 || !data) return failure('overview', r)
    return { text: clip(JSON.stringify(data).slice(0, MAX_TEXT)), meta: { ok: true, action } }
  }

  if (action === 'list') {
    const r = await runCli(['list', '--json', '--limit', String(Math.max(1, Math.min(100, Number(args.limit) || 20)))], timeout)
    const data = parseJson(r.stdout)
    if (r.code !== 0 || !data) return failure('list', r)
    return { text: clip(JSON.stringify(data).slice(0, MAX_TEXT)), meta: { ok: true, action } }
  }

  if (action === 'doctor') {
    const r = await runCli(['doctor'], timeout)
    return { text: clip(`${r.stdout || ''}\n${r.stderr || ''}`.trim(), 6000), meta: { ok: r.code === 0, action } }
  }

  if (action === 'frames') {
    const target = vid || String(args.source || '').trim()
    if (!target) return { text: 'watch frames 需要 video_id（已入库）或 source（本地绝对路径）。', meta: { ok: false } }
    const outDir = frameOutDir()
    const cliArgs = ['frames', target, '--json', '--out', outDir]
    if (args.at) cliArgs.push('--at', String(args.at))
    if (args.around) cliArgs.push('--around', String(args.around))
    if (args.start) cliArgs.push('--start', String(args.start))
    if (args.end) cliArgs.push('--end', String(args.end))
    if (args.fps) cliArgs.push('--fps', String(args.fps))
    if (args.count) cliArgs.push('--count', String(args.count))
    if (args.max) cliArgs.push('--max', String(args.max))
    if (args.mode) cliArgs.push('--mode', String(args.mode))
    if (args.crop) cliArgs.push('--crop', String(args.crop))
    if (args.scale) cliArgs.push('--scale', String(args.scale))
    if (args.windows) cliArgs.push('--windows', String(args.windows))
    if (args.width) cliArgs.push('--width', String(args.width))
    if (args.sheet === true) cliArgs.push('--sheet')
    const r = await runCli(cliArgs, timeout)
    const data = parseJson(r.stdout)
    if (r.code !== 0 || !data) return failure('frames', r)
    const imgs = Array.isArray(data.images) ? data.images : []
    const paths = imgs.map((x) => x?.path).filter(Boolean)
    const { refs, notes } = await attachImages(ctx, paths)
    const lines = imgs.map((x) => `- ${x.timecode || `${x.t_ms}ms`}: ${x.path}`)
    let text = imgs.length
      ? `取到 ${imgs.length} 帧（${target}）：\n${lines.join('\n')}`
      : `没有取到帧：${clip(JSON.stringify(data), 800)}`
    if (notes.length) text += `\n${notes.join('\n')}`
    if (data.warnings?.length) text += `\nwarnings: ${JSON.stringify(data.warnings).slice(0, 400)}`
    return { text: clip(text, 6000), images: refs, meta: { ok: true, action, frames: imgs.length, dir: outDir } }
  }

  return { text: `未知 action: ${action}（可用 watch / find / search / transcript / frames / digest / overview / list / doctor）`, meta: { ok: false } }
}

export function registerWatch(ctx, defineTool) {
  if (typeof defineTool !== 'function') throw new Error('defineTool is unavailable')
  const toolObj = {
    name: 'watch',
    description:
      '「看」的统一视频入口（唯一视频理解引擎，底层 Video2Agent）。\n'
      + '动作：\n'
      + '- watch：把视频 URL 或本地绝对路径入库（返回 video_id、标题、时长、转写预览）。\n'
      + '- find：线上找候选视频（B站/YouTube/抖音关键词或 UID）。\n'
      + '- search：在已入库视频的转写/画面文字里搜时间码；transcript：读某段/全文转写。\n'
      + '- frames：按时间点或区间抽原帧，返回带时间码的图片（可 crop 放大看小字）；本地路径可跳过入库直接看。\n'
      + '- digest：一次拿转写、OCR 和关键帧的结构；overview/list/doctor：元数据、本地库、环境自检。\n'
      + '先粗看再按时间码回看；回答画面类问题要带时间码，没看过的帧别猜。实时看屏幕不归它管。',
    parameters: {
      action: { type: 'string', description: 'watch（默认）| find | search | transcript | frames | digest | overview | list | doctor' },
      source: { type: 'string', description: 'watch 的视频 URL 或本地绝对路径；frames 也可直接传本地路径' },
      video_id: { type: 'string', description: '已入库视频的 ID（如 vid_...）' },
      query: { type: 'string', description: 'find 的关键词/UID，或 search 的检索词' },
      platform: { type: 'string', description: 'find 用：auto（默认）| bilibili | youtube | douyin | all' },
      creator: { type: 'string', description: 'find 用：B 站 UID 或 space URL（列该 UP 主投稿）' },
      at: { type: 'string', description: 'frames 用：时间点，HH:MM:SS 或秒；可逗号分隔多个' },
      around: { type: 'number', description: 'frames 用：每个 at 前后各看几秒（0.1–30）' },
      start: { type: 'string', description: '区间起点（秒或 HH:MM:SS）' },
      end: { type: 'string', description: '区间终点' },
      fps: { type: 'number', description: 'frames 区间抽帧帧率（1–8）' },
      count: { type: 'number', description: 'frames：区间帧数上限或时间点取帧数；digest：关键帧数' },
      max: { type: 'number', description: 'frames 帧数上限' },
      mode: { type: 'string', description: 'frames 用：uniform | change | survey（survey 配 start/end 定位短事件）' },
      crop: { type: 'string', description: 'frames 裁剪：归一化 x,y,w,h（0–1），例如 0.1,0.1,0.5,0.3' },
      scale: { type: 'number', description: 'frames 裁剪放大倍数 1–3' },
      width: { type: 'number', description: 'frames 输出宽度（像素）' },
      windows: { type: 'number', description: 'frames 把 start/end 切成 N 个窗口' },
      sheet: { type: 'boolean', description: 'frames 是否拼成一张九宫格图' },
      max_chars: { type: 'number', description: 'transcript/digest 文本预算' },
      limit: { type: 'number', description: 'find/search/list 返回条数' },
      language: { type: 'string', description: 'watch 用：语言提示（zh/en/...）' },
      profile: { type: 'string', description: 'watch 用：auto（默认）| fast | standard | deep | source_only' },
      force: { type: 'boolean', description: 'watch 强制重建索引' },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          text: { type: 'string', required: true },
          images: { type: 'array', items: { type: 'json' } },
          meta: { type: 'json' },
        },
      },
      render(_args, value) {
        return [
          ...(value.images ?? []).map((attachment) => ({ type: 'image', attachment })),
          { type: 'text', text: value.text },
        ]
      },
    },
    timeoutMs: TOOL_TIMEOUT_MS,
    async execute(a) {
      const value = await execute(ctx, a || {})
      // 宿主只吃无损 JSON（函数 / 类实例会让整条调用作废）
      return JSON.parse(JSON.stringify(value))
    },
  }
  const dispose = ctx.tools.register(defineTool(toolObj))
  try {
    if (typeof ctx.effect === 'function' && dispose) ctx.effect(() => dispose, 'watch: 工具卸载')
  } catch { /* dispose 失败最多影响卸载 */ }

  if (ctx.systemPrompt && typeof ctx.systemPrompt.section === 'function') {
    try {
      ctx.systemPrompt.section({ name: 'watch:routing', order: 1940, text: () => ROUTING })
    } catch (e) { try { ctx.logger?.info?.('[watch] routing prompt skipped: ' + (e?.message || e)) } catch { /* ignore */ } }
  }
  try { ctx.logger?.info?.('[watch] 视频理解入口已注册（引擎 CLI: ' + resolveCli() + '）') } catch { /* ignore */ }
  return dispose
}

export const __test = { parseJson, clip, resolveCli }
