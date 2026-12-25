// 构建单文件 magnet-player.exe：内嵌 Node 服务 + WinForm 控制窗口 + 图标
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { execFileSync } from 'node:child_process'
import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const LAUNCHER_DIR = path.join(ROOT, 'launcher')
const DIST = path.join(ROOT, 'dist')
const BUILD = path.join(ROOT, 'build')
const PKG_CLI = process.env.PKG_CLI || path.join(ROOT, '..', 'pkg-tools', 'node_modules', '@yao-pkg', 'pkg', 'lib-es5', 'bin.js')
const CSC = process.env.CSC || 'C:\\Windows\\Microsoft.NET\\Framework64\\v4.0.30319\\csc.exe'
fs.mkdirSync(DIST, { recursive: true })
fs.mkdirSync(BUILD, { recursive: true })

// 1. 生成图标并同步内嵌网页
execFileSync(process.execPath, [path.join(LAUNCHER_DIR, 'make-icon.js')], { stdio: 'inherit' })
execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'embed-html.mjs')], { stdio: 'inherit' })

// 2. 压缩打包服务端（含 Node 运行时所需的全部依赖）
const bundle = path.join(BUILD, 'bundle.cjs')
await build({
  entryPoints: [path.join(ROOT, 'server.js')],
  outfile: bundle,
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  minify: true,
  legalComments: 'none',
  plugins: [{
    name: 'cjs-compat',
    setup (b) {
      b.onLoad({ filter: /webrtc-polyfill[\\/]lib[\\/]Blob\.js$/ }, () => ({
        contents: "import { Blob as NodeBlob } from 'node:buffer'; const _Blob = globalThis.Blob || NodeBlob; export default _Blob;",
        loader: 'js'
      }))
      // 单文件 SEA 无法携带 utp-native 原生 .node 模块，直接禁用 uTP（走标准 TCP/UDP BT）
      b.onLoad({ filter: /webtorrent[\\/]lib[\\/]utp\.cjs$/ }, () => ({
        contents: 'export default {}',
        loader: 'js'
      }))
    }
  }],
  logLevel: 'info'
})

// 3. 生成自包含 Node SEA 服务程序（无需外部 Node）
const seaExe = path.join(DIST, '_service.exe')
execFileSync(process.execPath, [PKG_CLI, bundle, '--sea', '-t', 'node22-win-x64', '--out-path', DIST], { stdio: 'inherit' })
const built = path.join(DIST, 'bundle.exe')
if (!fs.existsSync(built)) throw new Error('SEA 构建未产出 bundle.exe')
fs.renameSync(built, seaExe)

// 4. 压缩服务程序作为 WinForm 内嵌资源
const raw = fs.readFileSync(seaExe)
const compressed = zlib.deflateRawSync(raw, { level: 9 })
const payload = path.join(LAUNCHER_DIR, 'payload.bin')
fs.writeFileSync(payload, compressed)
console.log('[size] SEA:', (raw.length / 1048576).toFixed(1), 'MB -> deflate:', (compressed.length / 1048576).toFixed(1), 'MB')

// 5. 编译 WinForm 启动器（GUI 子系统，无控制台黑框，嵌入图标与资源）
const target = path.join(DIST, 'magnet-player.exe')
try { fs.unlinkSync(target) } catch {}
execFileSync(CSC, [
  '/nologo', '/target:winexe', '/optimize+',
  '/out:' + target,
  '/win32icon:' + path.join(LAUNCHER_DIR, 'app.ico'),
  '/resource:' + payload + ',magnet_player_payload',
  '/resource:' + path.join(LAUNCHER_DIR, 'app.ico') + ',app_icon',
  '/r:System.Windows.Forms.dll',
  '/r:System.Drawing.dll',
  path.join(LAUNCHER_DIR, 'Launcher.cs')
], { stdio: 'inherit' })

// 6. 清理中间产物，dist 中只留单个 EXE
for (const f of [payload, seaExe]) { try { fs.unlinkSync(f) } catch {} }
console.log('BUILT:', target, (fs.statSync(target).size / 1048576).toFixed(1), 'MB')
