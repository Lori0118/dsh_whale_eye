/**
 * watch-engine 的离线冒烟：假 ctx + 真 Video2Agent CLI。
 * 用法: node test/watch-smoke.mjs [video_id]
 * 不触网：只用本地已入库的库 / 已存在帧。
 */
import { registerWatch, resolveCli } from '../lib/watch-engine.js'

const videoId = process.argv[2] || process.env.WATCH_SMOKE_VIDEO || ''
let captured = null
const messages = []
const fakeCtx = {
  tools: { register(t) { captured = t; return () => {} } },
  systemPrompt: { section(s) { messages.push(s.name) } },
  logger: { info: () => {} },
  get(name) { return name === 'attachments' ? null : null },
}
registerWatch(fakeCtx, (t) => t)
if (!videoId) { console.log('SKIP: 先用 watch{action:"watch"} 入库一条视频，再把 video_id 通过 WATCH_SMOKE_VIDEO 或参数传入。'); process.exit(0) }
if (!captured) throw new Error('tool not registered')
if (captured.name !== 'watch') throw new Error('unexpected tool name ' + captured.name)
if (!messages.includes('watch:routing')) throw new Error('routing prompt not registered')
console.log('cli:', resolveCli())

const list = await captured.execute({ action: 'list', limit: 5 })
console.log('list ok:', list.meta?.ok, 'chars:', list.text.length)
if (!list.meta?.ok) { console.error(list.text); process.exit(1) }

const search = await captured.execute({ action: 'search', video_id: videoId, query: 'video_read', limit: 2 })
console.log('search ok:', search.meta?.ok, 'contains video_read:', /video_read/i.test(search.text))
if (!search.meta?.ok || !/video_read/i.test(search.text)) process.exit(1)

const tr = await captured.execute({ action: 'transcript', video_id: videoId, start: '00:02:20', end: '00:02:32', max_chars: 400 })
console.log('transcript ok:', tr.meta?.ok, 'has 2:21:', /02:21/.test(tr.text))
if (!tr.meta?.ok || !/02:21/.test(tr.text)) process.exit(1)

const fr = await captured.execute({ action: 'frames', video_id: videoId, at: '00:00:24', count: 1 })
console.log('frames ok:', fr.meta?.ok, 'frames:', fr.meta?.frames, 'text:', fr.text.split('\n')[0])
if (!fr.meta?.ok || fr.meta?.frames !== 1) { console.error(fr.text); process.exit(1) }
console.log('ALL OK')
