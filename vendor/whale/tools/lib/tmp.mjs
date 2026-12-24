// 临时目录：受限沙箱里 %TEMP% 可能不可写（EPERM），按顺序回退到别处。
// 2026-10-29 更新包声称修了这个问题，但包里没带 dsh-bili-whale，这里按同样思路补上。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export function makeTempDir(prefix) {
  const cands = [
    os.tmpdir(),
    process.env.DSH_TMP,
    process.env.DSH_HOME,
    path.join(process.env.USERPROFILE || process.env.HOME || os.homedir(), '.dsh'),
    process.cwd(),
  ]
  for (const base of cands) {
    if (!base) continue
    try {
      fs.mkdirSync(base, { recursive: true })
      return fs.mkdtempSync(path.join(base, prefix))
    } catch { /* 试下一个 */ }
  }
  throw new Error('[bili-whale] 找不到可写的临时目录（%TEMP% / DSH_HOME / ~/.dsh / 当前目录 都失败）')
}
