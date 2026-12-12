// Uploads a placeholder receipt image for every seeded proof of payment, so
// the Review screen has something to show. Local stack only.
//   node scripts/seed-proofs.mjs
import { deflateSync } from 'node:zlib'
import { createClient } from '@supabase/supabase-js'
import { config } from 'dotenv'

config({ path: '.env.local' })
const url = process.env.NEXT_PUBLIC_SUPABASE_URL
if (!url?.includes('127.0.0.1') && !url?.includes('localhost')) {
  console.error('Refusing to run against a non-local project:', url)
  process.exit(1)
}

/** A 480×640 PNG that looks vaguely like a bank slip: grey bars on white. */
function receipt(seed) {
  const w = 480, h = 640
  const raw = Buffer.alloc((w * 3 + 1) * h, 255)
  const bar = (x0, y0, x1, y1, shade) => {
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) raw.fill(shade, y * (w * 3 + 1) + 1 + x * 3, y * (w * 3 + 1) + 4 + x * 3)
  }
  for (let y = 0; y < h; y++) raw[y * (w * 3 + 1)] = 0
  bar(0, 0, w, 72, 40)
  for (let i = 0; i < 9; i++) bar(40, 120 + i * 50, 40 + 120 + ((seed * 37 + i * 53) % 260), 136 + i * 50, 170)
  bar(40, 580, 440, 600, 90)
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length)
    const td = Buffer.concat([Buffer.from(type), data])
    let c = ~0
    for (const b of td) { c ^= b; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)) }
    const crc = Buffer.alloc(4); crc.writeUInt32BE(~c >>> 0)
    return Buffer.concat([len, td, crc])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 2
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))])
}

const admin = createClient(url, process.env.SUPABASE_SECRET_KEY, { auth: { persistSession: false } })
const { data, error } = await admin.from('proofs').select('storage_path')
if (error) throw error
let n = 0
for (const { storage_path } of data) {
  const { error: e } = await admin.storage.from('pop').upload(storage_path, receipt(n), { contentType: 'image/png', upsert: true })
  if (e) console.error(storage_path, e.message)
  else n++
}
console.log(`Uploaded ${n} of ${data.length} proof images.`)
