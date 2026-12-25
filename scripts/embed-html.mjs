// 把 public/index.html 同步成 embedded-html.js，
// 让单文件 EXE 不依赖外部网页文件（server.js 会优先读磁盘上的 public/index.html，读不到时回退到内嵌快照）
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const html = fs.readFileSync(path.join(ROOT, 'public', 'index.html'), 'utf8')
const out = path.join(ROOT, 'embedded-html.js')
fs.writeFileSync(out, 'export default ' + JSON.stringify(html) + '\n', 'utf8')
console.log('[embed] embedded-html.js 已更新 (' + html.length + ' 字符)')
