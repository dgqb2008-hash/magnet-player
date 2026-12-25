import http from 'node:http'
import { exec, spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import WebTorrent from 'webtorrent'
import parseTorrent from 'parse-torrent'
import EMBEDDED_HTML from './embedded-html.js'

const PORT = Number(process.env.PORT) || 8765
const HOST = '127.0.0.1'
const ROOT = typeof __dirname !== 'undefined' ? __dirname : path.dirname(fileURLToPath(import.meta.url))
const PUBLIC_DIR = path.join(ROOT, 'public')
// 打包为单文件 exe 后，可写目录放在 exe 同目录，静态资源仍从内嵌快照读取
const isPackagedExe = !/^node(\.exe)?$/i.test(path.basename(process.execPath))
const BASE_DIR = isPackagedExe ? path.dirname(process.execPath) : ROOT
// 由 WinForm 托管时，负载运行在临时目录，直接通过环境变量指定主 EXE 同目录的 data
const DATA_DIR = process.env.MAGNET_PLAYER_DATA_DIR || path.join(BASE_DIR, 'data')
fs.mkdirSync(DATA_DIR, { recursive: true })

function loadIndexHtml () {
  const candidates = [path.join(BASE_DIR, 'public', 'index.html'), path.join(PUBLIC_DIR, 'index.html')]
  for (const p of candidates) {
    try { return fs.readFileSync(p) } catch {}
  }
  return Buffer.from(EMBEDDED_HTML, 'utf8')
}

// 公共 Tracker 列表：客户端级配置，自动追加到每个种子的 announce 列表
const PUBLIC_TRACKERS = [
  'udp://tracker.opentrackr.org:1337/announce',
  'udp://open.stealth.si:80/announce',
  'udp://tracker.torrent.eu.org:451/announce',
  'udp://open.tracker.cl:1337/announce',
  'udp://open.demonii.com:1337/announce',
  'udp://exodus.desync.com:6969/announce',
  'udp://tracker.qu.ax:6969/announce',
  'udp://tracker-udp.gbitt.info:80/announce',
  'udp://tracker.theoks.net:6969/announce',
  'udp://tracker.corpscorp.online:80/announce',
  'http://tracker.dler.org:6969/announce',
  'udp://explodie.org:6969/announce',
  'udp://tracker.tiny-vps.com:6969/announce',
  'udp://tracker.dler.com:6969/announce',
  'udp://opentracker.io:6969/announce',
  'udp://tracker.internetwarriors.net:1337/announce',
  'udp://tracker.openbittorrent.com:80/announce',
  'udp://bt1.archive.org:6969/announce',
  'udp://bt2.archive.org:6969/announce',
  'udp://tracker.bittor.pw:1337/announce',
  'udp://tracker.zerobytes.xyz:1337/announce',
  'udp://tracker.fnix.net:6969/announce',
  'udp://tracker1.bt.moack.co.kr:80/announce',
  'http://open.acgnxtracker.com:80/announce'
]

// DHT 引导节点（bootstrap）：路由表从这里出发自动扩展，默认只有 3 个，这里扩到 6 个
const DHT_BOOTSTRAP = [
  'router.bittorrent.com:6881',
  'router.utorrent.com:6881',
  'dht.transmissionbt.com:6881',
  'router.bitcomet.com:6881',
  'dht.libtorrent.org:25401',
  'dht.aelitis.com:6881'
]

const client = new WebTorrent({
  maxConns: 200,
  dht: { bootstrap: DHT_BOOTSTRAP },
  tracker: { announce: PUBLIC_TRACKERS },
  lsd: true,
  // 单文件 EXE 无法内嵌 utp-native 原生模块，显式使用标准 TCP/UDP BT
  utp: false,
  // 本地播放器无需 UPnP / NAT-PMP 端口映射（会调用 wmic 并开放路由器端口）
  natUpnp: false,
  natPmp: false
})

const VIDEO_RE = /\.(mkv|mp4|avi|mov|webm|m4v|ts|m2ts|wmv|flv|ogv|mpg|mpeg|3gp|vob)$/i
const AUDIO_RE = /\.(mp3|flac|m4a|aac|ogg|opus|wav|wma|ape|alac)$/i
const SUB_RE = /\.(srt|ass|ssa|vtt)$/i

const MIME = {
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.webm': 'video/webm',
  '.mkv': 'video/x-matroska', '.avi': 'video/x-msvideo', '.mov': 'video/quicktime',
  '.ogv': 'video/ogg', '.ts': 'video/mp2t', '.wmv': 'video/x-ms-wmv',
  '.flv': 'video/x-flv', '.mpg': 'video/mpeg', '.mpeg': 'video/mpeg',
  '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.aac': 'audio/aac',
  '.flac': 'audio/flac', '.ogg': 'audio/ogg', '.opus': 'audio/opus',
  '.wav': 'audio/wav', '.wma': 'audio/x-ms-wma',
  '.srt': 'text/plain; charset=utf-8', '.vtt': 'text/vtt; charset=utf-8',
  '.ass': 'text/plain; charset=utf-8', '.ssa': 'text/plain; charset=utf-8'
}

let current = null // { magnet, torrent, error }
let loadingMagnet = null
let activeFileIndex = null

// PotPlayer 路径：优先使用用户指定的路径（持久化到 data/potplayer-path.json），否则探测常见安装位置
const POTPLAYER_CONFIG = path.join(DATA_DIR, 'potplayer-path.json')
const POTPLAYER_CANDIDATES = [
  'C:\\Program Files\\DAUM\\PotPlayer\\PotPlayerMini64.exe',
  'C:\\Program Files (x86)\\DAUM\\PotPlayer\\PotPlayerMini.exe',
  'C:\\Program Files\\PotPlayer\\PotPlayerMini64.exe'
]
let customPotPlayer = null
try {
  const saved = JSON.parse(fs.readFileSync(POTPLAYER_CONFIG, 'utf8'))
  if (typeof saved.path === 'string' && saved.path.trim()) customPotPlayer = saved.path.trim()
} catch {}

function isPotPlayerExe (p) {
  try {
    return typeof p === 'string' && /\.exe$/i.test(p) && fs.statSync(p).isFile()
  } catch { return false }
}

function resolvePotPlayer () {
  if (isPotPlayerExe(customPotPlayer)) return customPotPlayer
  return POTPLAYER_CANDIDATES.find(p => { try { return fs.existsSync(p) } catch { return false } }) || null
}

// 浏览器 <input type=file> 不暴露本地完整路径，按文件名在常见目录反查
function scanPotPlayer (fileName) {
  const safe = path.basename(String(fileName || ''))
  if (!/^[^\\/:*?"<>|]+\.exe$/i.test(safe)) return []
  const roots = []
  for (const key of ['ProgramFiles', 'ProgramFiles(x86)', 'LOCALAPPDATA', 'APPDATA', 'USERPROFILE']) {
    if (process.env[key]) roots.push(process.env[key])
  }
  for (const d of ['C:', 'D:', 'E:', 'F:']) roots.push(d + '\\')
  const subDirs = ['DAUM', 'PotPlayer', 'DAUM\\PotPlayer', 'Program Files\\DAUM\\PotPlayer', 'Program Files (x86)\\DAUM\\PotPlayer', 'Programs\\DAUM\\PotPlayer']
  const dirs = new Set()
  for (const root of roots) {
    dirs.add(root)
    for (const sub of subDirs) dirs.add(path.join(root, sub))
    try {
      for (const ent of fs.readdirSync(root, { withFileTypes: true })) {
        if (ent.isDirectory()) dirs.add(path.join(root, ent.name))
      }
    } catch {}
  }
  const found = new Set()
  for (const dir of dirs) {
    const p = path.join(dir, safe)
    if (isPotPlayerExe(p)) found.add(p)
  }
  return [...found].slice(0, 10)
}

function handlePotPlayerConfig (req, res) {
  if (req.method === 'GET') {
    const p = resolvePotPlayer()
    return sendJson(res, 200, { found: !!p, path: p, customPath: isPotPlayerExe(customPotPlayer) ? customPotPlayer : null })
  }
  if (req.method === 'POST') {
    return readBody(req).then(body => {
      let raw = String(body.path || '').trim().replace(/^["']|["']$/g, '').trim()
      if (!raw) {
        customPotPlayer = null
        try { fs.unlinkSync(POTPLAYER_CONFIG) } catch {}
        return sendJson(res, 200, { ok: true, found: !!resolvePotPlayer(), path: resolvePotPlayer() })
      }
      // 规范化路径：兼容从资源管理器/浏览器复制出的正斜杠或重复反斜杠，保留 UNC 开头
      const unc = raw.startsWith('\\\\')
      raw = raw.replace(/\//g, '\\')
      if (!unc) raw = raw.replace(/\\{2,}/g, '\\')
      if (!isPotPlayerExe(raw)) {
        return sendJson(res, 400, { error: '找不到该 PotPlayer 程序，请确认路径指向有效的 .exe 文件', code: 'INVALID_POTPLAYER_PATH' })
      }
      customPotPlayer = raw
      try { fs.writeFileSync(POTPLAYER_CONFIG, JSON.stringify({ path: raw }, null, 2)) } catch {}
      return sendJson(res, 200, { ok: true, found: true, path: raw })
    }).catch(e => sendJson(res, 400, { error: e.message }))
  }
  return sendJson(res, 405, { error: 'Method not allowed' })
}

// DHT 路由表节点列表：bittorrent-dht 的 nodes 是 KBucket，不是普通数组，需要用 toArray() 取出
function dhtNodeList () {
  const dht = client.dht
  if (!dht || !dht.nodes) return []
  try {
    if (typeof dht.nodes.toArray === 'function') return dht.nodes.toArray()
    if (Array.isArray(dht.nodes)) return dht.nodes
    return Object.values(dht.nodes)
  } catch { return [] }
}

// 导出当前连接的 peer 地址与 DHT 路由表（均在内存中，不落盘）
function handlePeers (req, res) {
  const t = current && current.torrent
  const peers = t ? (t.wires || []).map(w => {
    const addr = w.remoteAddress || (w.peerAddress && w.peerAddress.host) || null
    const port = w.remotePort || (w.peerAddress && w.peerAddress.port) || null
    return addr ? { address: addr, port: port || null, downloadSpeed: w.downloadSpeed() || 0, uploaded: w.uploaded || 0, downloaded: w.downloaded || 0 } : null
  }).filter(Boolean) : []
  const dhtNodes = dhtNodeList().map(n => ({ address: n.host || n.address || null, port: n.port || null })).filter(n => n.address)
  return sendJson(res, 200, { torrent: t ? t.name : null, peerCount: peers.length, dhtCount: dhtNodes.length, peers, dhtNodes })
}

function handleOpenPot (req, res, fileId) {
  const exe = resolvePotPlayer()
  if (!exe) return sendJson(res, 404, { error: '未找到 PotPlayer，请安装或指定 PotPlayer.exe 路径', code: 'POTPLAYER_NOT_FOUND' })
  const t = current && current.torrent
  if (!t) return sendJson(res, 400, { error: '当前没有已加载的种子', code: 'NO_TORRENT' })
  const file = t.files[fileId]
  if (!file) return sendJson(res, 404, { error: '没有找到该文件', code: 'NO_FILE' })
  const full = path.join(t.path, file.path)
  if (!fs.existsSync(full)) return sendJson(res, 404, { error: '文件尚未开始下载，本地不存在', code: 'FILE_NOT_READY' })
  try {
    spawn(exe, [full], { detached: true, stdio: 'ignore' }).unref()
    return sendJson(res, 200, { ok: true, path: full, player: exe })
  } catch (err) {
    return sendJson(res, 500, { error: '启动 PotPlayer 失败: ' + err.message })
  }
}

function kindOf (name) {
  if (VIDEO_RE.test(name)) return 'video'
  if (AUDIO_RE.test(name)) return 'audio'
  if (SUB_RE.test(name)) return 'subtitle'
  return 'other'
}

function formatState () {
  if (!current || !current.torrent) {
    if (current && current.error) {
      return { status: 'error', error: current.error, name: null, infoHash: null, progress: 0, downloadSpeed: 0, uploadSpeed: 0, numPeers: 0, files: [] }
    }
    return { status: loadingMagnet ? 'loading-metadata' : 'idle', error: null, name: null, infoHash: null, progress: 0, downloadSpeed: 0, uploadSpeed: 0, numPeers: 0, files: [] }
  }
  const t = current.torrent
  const files = t.files.map((f, index) => ({
    index,
    name: f.name,
    path: f.path,
    length: f.length,
    kind: kindOf(f.name),
    progress: f.length ? Math.round((f.progress || 0) * 1000) / 10 : 0
  }))
  return {
    status: 'ready',
    error: null,
    name: t.name,
    infoHash: t.infoHash,
    progress: Math.round((t.progress || 0) * 1000) / 10,
    downloadSpeed: t.downloadSpeed || 0,
    uploadSpeed: t.uploadSpeed || 0,
    numPeers: t.numPeers || 0,
    dhtNodes: dhtNodeList().length,
    files
  }
}

function removeByMagnet (magnet) {
  try {
    const m = /xt=urn:btih:([a-fA-F0-9]{40})/i.exec(magnet)
    const hex = m ? m[1].toLowerCase() : null
    for (const t of [...client.torrents]) {
      if (hex && typeof t.infoHash === 'string' && t.infoHash.toLowerCase() === hex) client.remove(t)
      else if (t.magnetURI === magnet) client.remove(t)
    }
  } catch {}
}

// 种子元数据获取链路（参照 MagnetSearch 的 TorrentMetadataService）：
//   1) 本地缓存 data/torrents/{hash}.torrent（上次成功过的种子，零网络秒开）
//   2) 本机 BT 客户端缓存目录（qBittorrent / uTorrent / BitTorrent，零网络）
//   3) 种子缓存站并发拉取（10 秒总超时，逐个校验 infoHash 防污染）
//   4) 全部未命中 → 回退 BT DHT/Tracker 元数据交换
// 命中即写回本地缓存，下次零网络秒开。
const TORRENT_CACHE_SOURCES = [
  hex => `https://itorrents.org/torrent/${hex}.torrent`,
  hex => `https://itorrents.net/torrent/${hex}.torrent`,
  hex => `https://btcache.me/torrent/${hex}`
]

const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36'

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
function base32ToHex (s) {
  let bits = 0
  let value = 0
  const bytes = []
  for (const ch of s.toUpperCase()) {
    const idx = B32.indexOf(ch)
    if (idx < 0) return null
    value = (value << 5) | idx
    bits += 5
    if (bits >= 8) {
      bytes.push((value >> (bits - 8)) & 0xff)
      bits -= 8
    }
  }
  return Buffer.from(bytes).toString('hex')
}

function extractInfoHash (magnet) {
  const m = /xt=urn:btih:([a-zA-Z0-9]+)/.exec(magnet)
  if (!m) return null
  const v = m[1]
  if (v.length === 40 && /^[a-fA-F0-9]+$/.test(v)) return v.toLowerCase()
  if (v.length === 32) return base32ToHex(v)
  return null
}

function readTorrentFile (p) {
  try {
    const buf = fs.readFileSync(p)
    if (buf.length > 20 && buf[0] === 0x64) return buf
  } catch {}
  return null
}

function saveTorrentCache (cachePath, buf) {
  try {
    fs.mkdirSync(path.dirname(cachePath), { recursive: true })
    fs.writeFileSync(cachePath, buf)
  } catch {}
}

async function tryParseTorrent (buf, hash) {
  try {
    const parsed = await parseTorrent(buf)
    if (parsed && typeof parsed.infoHash === 'string' && parsed.infoHash.toLowerCase() === hash) return parsed
  } catch {}
  return null
}

function findInBtClientDirs (hash) {
  const dirs = [
    path.join(process.env.LOCALAPPDATA || '', 'qBittorrent', 'BT_backup'),
    path.join(process.env.APPDATA || '', 'qBittorrent', 'BT_backup'),
    path.join(process.env.APPDATA || '', 'uTorrent'),
    path.join(process.env.APPDATA || '', 'BitTorrent')
  ]
  for (const dir of dirs) {
    if (!dir || dir === path.sep || !fs.existsSync(dir)) continue
    for (const name of [hash + '.torrent', hash.toUpperCase() + '.torrent']) {
      const buf = readTorrentFile(path.join(dir, name))
      if (buf) return buf
    }
  }
  return null
}

async function downloadFromCacheSites (hash) {
  const urls = TORRENT_CACHE_SOURCES.map(make => make(hash.toUpperCase()))
  const jobs = urls.map(async url => {
    const ctrl = new AbortController()
    const timer = setTimeout(() => ctrl.abort(), 10000)
    try {
      const r = await fetch(url, { signal: ctrl.signal, headers: { 'User-Agent': BROWSER_UA, Accept: '*/*', Referer: url } })
      if (!r.ok) return null
      const buf = Buffer.from(await r.arrayBuffer())
      if (buf.length < 20 || buf.length > 20 * 1024 * 1024 || buf[0] !== 0x64) return null
      return buf
    } catch {
      return null
    } finally {
      clearTimeout(timer)
    }
  })
  const results = await Promise.all(jobs)
  return results.find(Boolean) || null
}

async function getTorrentBytes (magnet) {
  const hash = extractInfoHash(magnet)
  if (!hash) return null
  const cachePath = path.join(DATA_DIR, 'torrents', hash + '.torrent')

  // 1) 本地缓存
  let buf = readTorrentFile(cachePath)
  if (buf) {
    if (await tryParseTorrent(buf, hash)) {
      console.log('[metadata] 命中本地缓存')
      return buf
    }
    try { fs.unlinkSync(cachePath) } catch {}
  }

  // 2) 本机 BT 客户端缓存目录
  buf = findInBtClientDirs(hash)
  if (buf && await tryParseTorrent(buf, hash)) {
    console.log('[metadata] 命中本机 BT 客户端缓存')
    saveTorrentCache(cachePath, buf)
    return buf
  }

  // 3) 种子缓存站并发拉取
  buf = await downloadFromCacheSites(hash)
  if (buf && await tryParseTorrent(buf, hash)) {
    console.log('[metadata] 命中种子缓存站')
    saveTorrentCache(cachePath, buf)
    return buf
  }
  return null
}

function sendJson (res, code, obj) {
  const body = JSON.stringify(obj)
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body) })
  res.end(body)
}

function readBody (req) {
  return new Promise((resolve, reject) => {
    let data = ''
    req.on('data', chunk => {
      data += chunk
      if (data.length > 64 * 1024) reject(new Error('请求过大'))
    })
    req.on('end', () => {
      try { resolve(JSON.parse(data || '{}')) } catch (e) { reject(new Error('JSON 格式错误')) }
    })
    req.on('error', reject)
  })
}

async function handleAdd (req, res) {
  let body
  try { body = await readBody(req) } catch (e) { return sendJson(res, 400, { error: e.message }) }
  const magnet = String(body.magnet || '').trim()
  if (!/^magnet:\?/i.test(magnet)) {
    return sendJson(res, 400, { error: '请输入以 magnet:? 开头的磁力链接' })
  }
  if (loadingMagnet) return sendJson(res, 409, { error: '正在获取上一个任务的种子信息，请稍候' })
  if (current && current.torrent && current.magnet === magnet) {
    return sendJson(res, 200, formatState())
  }

  // 清理同一 infoHash 的残留任务，避免 WebTorrent 报 duplicate
  removeByMagnet(magnet)

  // Remove previous torrent (keep its downloaded files on disk)
  if (current && current.torrent) {
    try { client.remove(current.torrent) } catch {}
  }
  activeFileIndex = null
  current = { magnet, torrent: null, error: null }
  loadingMagnet = magnet

  try {
    // 先走本地缓存 / BT 客户端缓存 / 种子缓存站（秒出文件列表），失败回退 BT 元数据交换
    const cachedTorrent = await getTorrentBytes(magnet)
    const input = cachedTorrent || magnet
    const torrent = await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('获取种子信息超时（90 秒）：可能无人做种或网络拦截了 BT')), 90000)
      client.add(input, { path: DATA_DIR, deselect: true }, t => {
        clearTimeout(timer)
        resolve(t)
      })
      client.once('error', err => {
        clearTimeout(timer)
        reject(err)
      })
    })
    current.torrent = torrent
    loadingMagnet = null
    sendJson(res, 200, formatState())
  } catch (err) {
    loadingMagnet = null
    removeByMagnet(magnet)
    current = { magnet, torrent: null, error: err.message }
    sendJson(res, 200, formatState())
  }
}

// 每个文件只探测一次：解析 MP4 box 结构，找到 moov（浏览器起播必需的索引）位置并优先下载
const moovProbed = new Set()

async function probeMoovAndCritical (t, file, index) {
  const key = `${t.infoHash}:${index}`
  if (moovProbed.has(key)) return
  moovProbed.add(key)
  try {
    const pieceLength = t.pieceLength || 262144
    const lastPiece = t.pieces.length - 1
    const mark = (byteOffset, span) => {
      const p = Math.floor((file.offset + byteOffset) / pieceLength)
      const spanPieces = Math.ceil((span || 512 * 1024) / pieceLength)
      t.critical(p, Math.min(p + spanPieces, lastPiece))
    }
    // 等文件头部若干字节到达后解析 box 链（ftyp → free/mdat → moov ...）
    let buf = Buffer.alloc(0)
    await new Promise(resolve => {
      const s = file.createReadStream({ start: 0, end: 262144 - 1 })
      s.on('data', d => { buf = Buffer.concat([buf, d]) })
      s.on('end', resolve)
      s.on('error', resolve)
      setTimeout(resolve, 25000)
    })
    let off = 0
    for (let i = 0; i < 16 && off + 8 <= buf.length; i++) {
      const size = buf.readUInt32BE(off)
      const type = buf.toString('latin1', off + 4, off + 8)
      if (type === 'moov') { mark(off, size); return }
      if (type === 'mdat') {
        // mdat size=0 表示延伸到文件尾，moov 位置无法从前部推断（靠已有尾部 critical 兜底）
        if (size === 0) return
        off += size
        continue
      }
      if (size < 8) return
      off += size
    }
  } catch {}
}

function handleStream (req, res, index) {
  if (!current || !current.torrent) {
    res.writeHead(404); return res.end('没有已加载的种子')
  }
  const file = current.torrent.files[index]
  if (!file) {
    res.writeHead(404); return res.end('文件不存在')
  }
  const size = file.length
  const ext = path.extname(file.name).toLowerCase()
  const contentType = MIME[ext] || 'application/octet-stream'
  const rangeHeader = req.headers.range

  let start = 0
  let end = size - 1
  let status = 200

  if (rangeHeader) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim())
    if (!m) {
      res.writeHead(416, { 'Content-Range': `bytes */${size}` }); return res.end()
    }
    if (m[1] === '' && m[2] === '') {
      res.writeHead(416, { 'Content-Range': `bytes */${size}` }); return res.end()
    }
    if (m[1] === '') {
      // suffix range: bytes=-500
      const suffix = Number(m[2])
      start = Math.max(0, size - suffix)
      end = size - 1
    } else {
      start = Number(m[1])
      end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1)
    }
    if (start > end || start >= size) {
      res.writeHead(416, { 'Content-Range': `bytes */${size}` }); return res.end()
    }
    status = 206
  }

  // 只优先下载正在播放的文件，并提前请求首尾分片（MP4 索引常在末尾）
  try {
    const t = current.torrent
    const lastPieceIndex = t.pieces.length - 1
    if (activeFileIndex !== index) {
      if (activeFileIndex !== null && t.files[activeFileIndex]) {
        try { t.files[activeFileIndex].deselect() } catch {}
      }
      activeFileIndex = index
      file.select(1)
      // 主动定位 moov 并优先下载，让点播放后几百 KB 就能起播（不等浏览器先跳到中部再回头请求）
      if (/\.(mp4|m4v|mov)$/i.test(file.name)) probeMoovAndCritical(t, file, index)
    }
    const pieceLength = t.pieceLength || 262144
    const firstPiece = Math.max(0, Math.min(lastPieceIndex, Math.floor((file.offset + start) / pieceLength)))
    t.critical(firstPiece, Math.min(firstPiece + 2, lastPieceIndex))
    if (/\.(mp4|m4v|mov)$/i.test(file.name)) {
      const tailPiece = Math.max(0, Math.min(lastPieceIndex, Math.floor((file.offset + size - 1) / pieceLength)))
      t.critical(Math.max(0, tailPiece - 4), tailPiece)
    }
  } catch (err) {
    console.error('[priority error]', err.message)
  }

  const headers = {
    'Content-Type': contentType,
    'Accept-Ranges': 'bytes',
    'Content-Length': end - start + 1,
    'Cache-Control': 'no-store'
  }
  if (status === 206) headers['Content-Range'] = `bytes ${start}-${end}/${size}`
  res.writeHead(status, headers)

  if (req.method === 'HEAD') { res.end(); return }

  const stream = file.createReadStream({ start, end })
  let clientClosed = false
  req.on('close', () => {
    clientClosed = true
    stream.destroy()
  })
  stream.on('error', err => {
    // 浏览器缓冲够/拖动进度条时会主动掐断连接，属正常行为，不当作错误
    if (clientClosed || res.writableEnded || res.destroyed) return
    console.error('[stream error]', file.name, err.message)
    if (!res.headersSent) res.writeHead(500)
    res.end()
  })
  stream.pipe(res)
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${HOST}:${PORT}`)
  try {
    if (url.pathname === '/' || url.pathname === '/index.html') {
      const html = loadIndexHtml()
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      return res.end(html)
    }
    if (url.pathname === '/api/state' && req.method === 'GET') {
      return sendJson(res, 200, formatState())
    }
    if (url.pathname === '/api/add' && req.method === 'POST') {
      return await handleAdd(req, res)
    }
    if (url.pathname === '/api/remove' && req.method === 'POST') {
      if (current && current.torrent) {
        try { client.remove(current.torrent) } catch {}
      }
      current = null
      loadingMagnet = null
      activeFileIndex = null
      return sendJson(res, 200, { ok: true })
    }
    const m = /^\/stream\/(\d+)$/.exec(url.pathname)
    if (m && (req.method === 'GET' || req.method === 'HEAD')) {
      return handleStream(req, res, Number(m[1]))
    }
    if (url.pathname === '/api/openpot' && req.method === 'POST') {
      return handleOpenPot(req, res, Number(url.searchParams.get('fileId')))
    }
    if (url.pathname === '/api/potplayer') {
      return handlePotPlayerConfig(req, res)
    }
    if (url.pathname === '/api/potplayer/scan' && req.method === 'POST') {
      let body
      try { body = await readBody(req) } catch (e) { return sendJson(res, 400, { error: e.message }) }
      return sendJson(res, 200, { matches: scanPotPlayer(body.name) })
    }
    if (url.pathname === '/api/peers' && req.method === 'GET') {
      return handlePeers(req, res)
    }
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
    res.end('Not found')
  } catch (err) {
    console.error('[server error]', err)
    if (!res.headersSent) sendJson(res, 500, { error: err.message })
    else res.end()
  }
})

server.on('error', err => {
  if (err.code === 'EADDRINUSE') {
    console.log(`\n  端口 ${HOST}:${PORT} 已被占用，说明服务可能已经在运行。`)
    console.log(`  直接打开 http://${HOST}:${PORT} 即可；若占用者不是本程序，请结束对应进程后重试。\n`)
  } else {
    console.error('[server listen error]', err)
  }
  process.exit(1)
})

server.listen(PORT, HOST, () => {
  console.log(`\n  磁力网页播放器已启动： http://${HOST}:${PORT}`)
  console.log(`  下载缓存目录： ${DATA_DIR}`)
  console.log('  按 Ctrl+C 退出\n')
  if (isPackagedExe && process.env.MAGNET_PLAYER_NO_BROWSER !== '1') {
    try { exec(`start "" "http://${HOST}:${PORT}"`, { shell: true }) } catch {}
  }
})

process.on('SIGINT', () => {
  client.destroy(() => server.close(() => process.exit(0)))
})
