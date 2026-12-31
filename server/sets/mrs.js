import { Zstd } from '@hpcc-js/wasm-zstd'
import {
  Reader,
  Writer,
  MAX_BYTES,
  valid,
  readRanges,
  writeRanges,
  readTrie,
  writeTrie,
} from './binary.js'
import { check } from '../errors.js'
const magic = Buffer.from([77, 82, 83, 1])
export async function readMRS(input) {
  const z = await Zstd.load()
  z.resetDecompression()
  const chunks = []
  let size = 0
  // Keep the shared streaming codec synchronous until this frame has finished.
  for (let i = 0; i < input.length; i += 256) {
    const chunk = z.decompressChunk(input.subarray(i, i + 256))
    size += chunk.length
    valid(size <= MAX_BYTES)
    if (chunk.length) chunks.push(chunk)
  }
  z.decompressEnd()
  const r = new Reader(Buffer.concat(chunks))
  valid(r.take(4).equals(magic))
  const kind = r.byte()
  valid(kind < 2 && r.len(true) > 0)
  r.take(r.len(true))
  let rows
  if (kind === 1) rows = readRanges(r, true)
  else {
    const keys = new Set(readTrie(r, true))
    rows = []
    for (const key of keys) {
      if (key.startsWith('+.')) rows.push(keys.has(key.slice(2)) ? key : key.slice(1))
      else if (!keys.has('+.' + key)) rows.push(key)
    }
  }
  r.done()
  return { rows, behavior: kind ? 'ipcidr' : 'domain' }
}

export async function writeMRS(rows, behavior) {
  check(
    rows.length && ['domain', 'ipcidr'].includes(behavior),
    'MRS 仅支持纯域名或纯 IP，混合集请分别导出两个分组'
  )
  const w = new Writer()
  w.put(magic)
  w.byte(behavior === 'domain' ? 0 : 1)
  w.len(rows.length, true)
  w.len(0, true)
  if (behavior === 'ipcidr') writeRanges(w, rows, true)
  else {
    const keys = []
    for (const key of rows) {
      if (key.startsWith('+.')) keys.push(key.slice(2))
      keys.push(key.startsWith('.') ? '+' + key : key)
    }
    writeTrie(w, keys, true)
  }
  const z = await Zstd.load()
  return Buffer.from(z.compress(w.finish(), 5))
}
