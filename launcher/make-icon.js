// 生成自包含 ICO 图标（16/32/48 为 BMP，256 为 PNG），无外部依赖
// 图案：蓝青渐变圆角方块 + 白色马蹄磁铁（红色磁极）+ 播放三角
import fs from 'node:fs'
import path from 'node:path'
import zlib from 'node:zlib'
import { fileURLToPath } from 'node:url'

const ROOT = path.dirname(fileURLToPath(import.meta.url))

function inTriangle (px, py, ax, ay, bx, by, cx, cy) {
  const s1 = (bx - ax) * (py - ay) - (by - ay) * (px - ax)
  const s2 = (cx - bx) * (py - by) - (cy - by) * (px - bx)
  const s3 = (ax - cx) * (py - cy) - (ay - cy) * (px - cx)
  return (s1 >= 0 && s2 >= 0 && s3 >= 0) || (s1 <= 0 && s2 <= 0 && s3 <= 0)
}

function render (size) {
  const ss = size >= 256 ? 2 : 4
  const rgba = Buffer.alloc(size * size * 4)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0, a = 0
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const px = (x + (sx + 0.5) / ss) / size
          const py = (y + (sy + 0.5) / ss) / size

          // 圆角方形底：中心 (0.5,0.5)，半宽 0.44，圆角 0.20
          const qx = Math.abs(px - 0.5) - 0.24
          const qy = Math.abs(py - 0.5) - 0.24
          const sd = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - 0.20
          if (sd > 0) continue

          // 渐变：左上青蓝 -> 右下靛蓝
          const t = Math.max(0, Math.min(1, (px + (1 - py)) / 2))
          let cr = 14 + (79 - 14) * t
          let cg = 165 + (70 - 165) * t
          let cb = 233 + (229 - 233) * t
          // 顶部轻微高光 + 边缘描边
          if (py < 0.28) {
            const h = (0.28 - py) / 0.28 * 0.16
            cr += (255 - cr) * h; cg += (255 - cg) * h; cb += (255 - cb) * h
          }
          if (sd > -0.018) { cr *= 0.82; cg *= 0.82; cb *= 0.82 }

          // 马蹄形磁铁：下半圆环 + 两条竖直磁极腿（与圆环内外径无缝衔接）
          const dx = px - 0.5
          const dy = py - 0.54
          const rad = Math.hypot(dx, dy)
          const arc = dy >= 0 && rad >= 0.19 && rad <= 0.32
          const leftLeg = px >= 0.18 && px <= 0.31 && py >= 0.26 && py <= 0.54
          const rightLeg = px >= 0.69 && px <= 0.82 && py >= 0.26 && py <= 0.54
          if (arc || leftLeg || rightLeg) {
            // 磁极顶端为红色，其余为白色
            if ((leftLeg || rightLeg) && py < 0.36) {
              cr = 239; cg = 68; cb = 68
            } else {
              cr = 248; cg = 250; cb = 252
            }
          } else if (inTriangle(px, py, 0.44, 0.42, 0.44, 0.66, 0.62, 0.54)) {
            // 磁铁开口内的播放三角
            cr = 255; cg = 255; cb = 255
          }
          r += cr; g += cg; b += cb; a += 255
        }
      }
      const n = a / 255 || 1
      const o = (y * size + x) * 4
      rgba[o] = Math.round(r / n)
      rgba[o + 1] = Math.round(g / n)
      rgba[o + 2] = Math.round(b / n)
      rgba[o + 3] = Math.round(a / (ss * ss))
    }
  }
  return rgba
}

function dib (size) {
  const rgba = render(size)
  const header = Buffer.alloc(40)
  header.writeUInt32LE(40, 0)
  header.writeInt32LE(size, 4)
  header.writeInt32LE(size * 2, 8)
  header.writeUInt16LE(1, 12)
  header.writeUInt16LE(32, 14)
  const xor = Buffer.alloc(size * size * 4)
  for (let y = 0; y < size; y++) {
    rgba.copy(xor, y * size * 4, (size - 1 - y) * size * 4, (size - y) * size * 4)
  }
  const maskRow = Math.ceil(size / 32) * 4
  const andMask = Buffer.alloc(maskRow * size, 0xff)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (rgba[((size - 1 - y) * size + x) * 4 + 3] >= 128) {
        andMask[y * maskRow + (x >> 3)] &= ~(0x80 >> (x & 7))
      }
    }
  }
  return Buffer.concat([header, xor, andMask])
}

// 极简 PNG 编码器（RGBA8）
const CRC_TABLE = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1)
    t[n] = c >>> 0
  }
  return t
})()
function crc32 (buf) {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}
function chunk (type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length, 0)
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data])
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body), 0)
  return Buffer.concat([len, body, crc])
}
function png (size) {
  const rgba = render(size)
  const raw = Buffer.alloc(size * (1 + size * 4))
  for (let y = 0; y < size; y++) {
    const o = y * (1 + size * 4)
    raw[o] = 0
    rgba.copy(raw, o + 1, y * size * 4, (y + 1) * size * 4)
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4)
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0))
  ])
}

const sizes = [256, 48, 32, 16]
const images = sizes.map(s => s === 256 ? png(s) : dib(s))
const header = Buffer.alloc(6 + 16 * sizes.length)
header.writeUInt16LE(0, 0)
header.writeUInt16LE(1, 2)
header.writeUInt16LE(sizes.length, 4)
let offset = header.length
sizes.forEach((s, i) => {
  const o = 6 + i * 16
  header[o] = s === 256 ? 0 : s
  header[o + 1] = s === 256 ? 0 : s
  header.writeUInt16LE(1, o + 4)
  header.writeUInt16LE(32, o + 6)
  header.writeUInt32LE(images[i].length, o + 8)
  header.writeUInt32LE(offset, o + 12)
  offset += images[i].length
})
const out = path.join(ROOT, 'app.ico')
fs.writeFileSync(out, Buffer.concat([header, ...images]))
console.log('ICON:', out, fs.statSync(out).size, 'bytes, sizes:', sizes.join('/'))
