import fs from 'node:fs'
import path from 'node:path'
import { execFileSync } from 'node:child_process'
import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'

const ROOT = path.dirname(fileURLToPath(import.meta.url))
const PKG_CLI = process.env.PKG_CLI || path.join(ROOT, '..', 'pkg-tools', 'node_modules', '@yao-pkg', 'pkg', 'lib-es5', 'bin.js')

// 1. 把网页界面同步内嵌到 JS，保证单文件 exe 不依赖外部文件
execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'embed-html.mjs')], { stdio: 'inherit' })

// 2. 用 esbuild 将所有依赖打包成单个 CJS 文件（SEA 默认按 CJS 入口执行）
const outDir = path.join(ROOT, 'build')
fs.mkdirSync(outDir, { recursive: true })
const bundle = path.join(outDir, 'bundle.cjs')
await build({
  entryPoints: [path.join(ROOT, 'server.js')],
  outfile: bundle,
  bundle: true,
  platform: 'node',
  target: 'node22',
  format: 'cjs',
  plugins: [{
    name: 'cjs-compat',
    setup (b) {
      // webrtc-polyfill 的顶层 await 不兼容 CJS 打包，改为同步导入
      b.onLoad({ filter: /webrtc-polyfill[\\/]lib[\\/]Blob\.js$/ }, () => ({
        contents: "import { Blob as NodeBlob } from 'node:buffer'; const _Blob = globalThis.Blob || NodeBlob; export default _Blob;",
        loader: 'js'
      }))
    }
  }],
  logLevel: 'info'
})

// 3. 封装为 Windows 单文件可执行程序
execFileSync(process.execPath, [PKG_CLI, bundle, '--sea', '-t', 'node22-win-x64', '--out-path', path.join(ROOT, 'dist')], { stdio: 'inherit' })
const generated = path.join(ROOT, 'dist', 'bundle.exe')
const target = path.join(ROOT, 'dist', 'magnet-player.exe')
if (fs.existsSync(generated)) fs.copyFileSync(generated, target)
console.log('BUILT:', target)
