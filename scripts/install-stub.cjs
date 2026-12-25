// Replaces the optional native node-datachannel addon with a no-op stub when
// its prebuilt binary is unavailable. This app uses standard TCP/UDP BitTorrent,
// not WebRTC, so the native addon is not needed.
const fs = require('node:fs')
const path = require('node:path')

const root = path.resolve(__dirname, '..')
const dir = path.join(root, 'node_modules', 'node-datachannel')
const native = path.join(dir, 'build', 'Release', 'node_datachannel.node')

if (fs.existsSync(native)) {
  console.log('[stub] native node-datachannel found, keeping it')
  process.exit(0)
}

const pkg = JSON.stringify({
  name: 'node-datachannel',
  version: '0.32.3',
  type: 'module',
  main: 'index.js',
  exports: { '.': './index.js' }
}, null, 2)

const code = [
  '// WebRTC intentionally disabled: standard BitTorrent TCP/UDP only.',
  'export class PeerConnection { constructor () { throw new Error("WebRTC peer is disabled") } }',
  'export class RtcpReceivingSession {}',
  'export class Video {}',
  'export class Audio {}',
  'export function cleanup () {}',
  'export default { PeerConnection, RtcpReceivingSession, Video, Audio, cleanup }',
  ''
].join('\n')

fs.mkdirSync(dir, { recursive: true })
fs.writeFileSync(path.join(dir, 'package.json'), pkg)
fs.writeFileSync(path.join(dir, 'index.js'), code)
console.log('[stub] installed WebRTC-free node-datachannel stub')
