import { isIP } from 'node:net'
import { check } from '../errors.js'
import ipaddr from 'ipaddr.js'

export const MAX_BYTES = 16 * 1024 * 1024
export const MAX_ITEMS = 350000
export const valid = (ok) => check(ok, '规则集损坏、超限或包含未知的二进制字段')
const utf8 = new TextDecoder('utf-8', { fatal: true })
export class Reader {
  pos = 0
  // One legacy inclusive domain requires two keys, plus the enclosing rule.
  remaining = 2 * MAX_ITEMS + 1024
  constructor(buf) {
    this.buf = buf
  }
  take(n) {
    valid(n >= 0 && this.pos + n <= this.buf.length)
    const start = this.pos
    this.pos += n
    return this.buf.subarray(start, this.pos)
  }
  byte() {
    return this.take(1)[0]
  }
  bit() {
    const b = this.byte()
    valid(b < 2)
    return !!b
  }
  len(wide = false) {
    if (wide) {
      const n = Number(this.take(8).readBigUInt64BE())
      valid(n <= MAX_BYTES)
      return n
    }
    let value = 0
    for (let k = 0; k < 28; k += 7) {
      const b = this.byte()
      value += (b & 127) * 2 ** k
      if (b < 128) {
        valid(value <= MAX_BYTES)
        return value
      }
    }
    valid(false)
  }
  charge(n) {
    this.remaining -= n
    valid(this.remaining >= 0)
  }
  many(fn, wide = false) {
    const n = this.len(wide)
    this.charge(n)
    return Array.from({ length: n }, () => fn())
  }
  string() {
    return utf8.decode(this.take(this.len()))
  }
  done() {
    valid(this.pos === this.buf.length)
  }
}
export class Writer {
  buf = Buffer.alloc(1024)
  pos = 0
  reserve(n) {
    valid(n + this.pos <= MAX_BYTES)
    if (this.pos + n > this.buf.length) {
      const b = Buffer.alloc(Math.min(MAX_BYTES, Math.max(this.pos + n, this.buf.length * 2)))
      this.buf.copy(b)
      this.buf = b
    }
  }
  put(b) {
    this.reserve(b.length)
    this.buf.set(b, this.pos)
    this.pos += b.length
  }
  byte(n) {
    this.reserve(1)
    this.buf[this.pos++] = n
  }
  len(n, wide = false) {
    valid(Number.isSafeInteger(n) && n >= 0 && n <= MAX_BYTES)
    if (wide) {
      this.reserve(8)
      this.buf.writeBigUInt64BE(BigInt(n), this.pos)
      this.pos += 8
      return
    }
    while (n >= 128) {
      this.byte((n & 127) | 128)
      n >>>= 7
    }
    this.byte(n)
  }
  string(s) {
    const b = Buffer.from(s)
    this.len(b.length)
    this.put(b)
  }
  finish() {
    return this.buf.subarray(0, this.pos)
  }
}

// Both formats store a breadth-first trie of reversed keys. Bits are numbered
// from the low end of each big-endian 64-bit word. A one ends a node's children.
const octet = (i) => (i >>> 3) ^ 7
const bit = (a, i) => a[octet(i)] & (1 << (i & 7))
const set = (a, i) => {
  a[octet(i)] |= 1 << (i & 7)
}
const words = (n) => Math.ceil(n / 64)
const reverse = (s) => Array.from(s).reverse().join('')

export function writeTrie(w, keys, mrs = false, legacy = false) {
  const sorted = Array.from(new Set(keys), (s) => Buffer.from(reverse(s))).sort(Buffer.compare)
  const bound = sorted.reduce((a, b) => a + b.length, 1)
  valid(bound <= MAX_BYTES && sorted.length > 0)
  const leaves = Buffer.alloc(words(bound) * 8),
    shape = Buffer.alloc(words(bound * 2) * 8)
  const labels = Buffer.alloc(bound)
  let nodes = 0,
    edges = 0,
    lastLeaf = 0
  let ranges = [0, sorted.length]
  for (let depth = 0; ranges.length; depth++) {
    const next = []
    for (let i = 0; i < ranges.length; i += 2) {
      let j = ranges[i],
        end = ranges[i + 1]
      if (sorted[j].length === depth) {
        set(leaves, nodes)
        lastLeaf = nodes
        j++
      }
      while (j < end) {
        const label = sorted[j][depth]
        labels[edges++] = label
        next.push(j)
        do {
          j++
        } while (j < end && sorted[j][depth] === label)
        next.push(j)
      }
      set(shape, nodes + edges)
      nodes++
    }
    ranges = next
  }
  w.byte(mrs || legacy ? 1 : 0)
  for (const [buf, n] of [
    [leaves, words(lastLeaf + 1)],
    [shape, words(nodes + edges)],
  ]) {
    w.len(n, mrs)
    w.put(buf.subarray(0, n * 8))
  }
  w.len(edges, mrs)
  w.put(labels.subarray(0, edges))
}

export function readTrie(r, mrs = false) {
  const header = r.byte()
  // Old sing-box matchers use 1 with variable-length counts. MRS uses fixed counts.
  valid(header === 1 || (!mrs && header === 0))
  const leaves = r.take(r.len(mrs) * 8),
    shape = r.take(r.len(mrs) * 8),
    labels = r.take(r.len(mrs))
  valid(
    labels.length &&
      shape.length === words(2 * labels.length + 1) * 8 &&
      leaves.length <= words(labels.length + 1) * 8
  )
  const parent = new Uint32Array(labels.length + 1),
    scratch = Buffer.alloc(1024)
  let child = 0,
    expanded = 0
  const keys = []
  for (let node = 0; node <= labels.length; node++) {
    valid(node <= child)
    if (bit(leaves, node)) {
      r.charge(1)
      let k = 0
      for (let p = node; p; p = parent[p]) {
        valid(k < scratch.length && ++expanded <= MAX_BYTES)
        scratch[scratch.length - 1 - k++] = labels[p - 1]
      }
      valid(k > 0)
      keys.push(reverse(utf8.decode(scratch.subarray(scratch.length - k))))
    }
    while (!bit(shape, child + node)) {
      valid(child < labels.length)
      parent[++child] = node
    }
  }
  valid(child === labels.length && keys.length)
  return keys
}

export function address(s) {
  const [ip, bits, ...rest] = s.split('/')
  valid(!rest.length && !ip.includes('%') && isIP(ip) !== 0)
  const data = Buffer.from(ipaddr.parse(ip).toByteArray())
  const width = data.length * 8,
    prefix = bits === undefined ? width : Number(bits)
  valid((bits === undefined || /^\d{1,3}$/.test(bits)) && prefix <= width)
  return { data, width, prefix }
}
const integer = (b) => BigInt('0x' + b.toString('hex'))
const bytes = (x, width) => Buffer.from(x.toString(16).padStart(width / 4, '0'), 'hex')
const mapped = Buffer.from('00000000000000000000ffff', 'hex')
export const ipString = (b) => ipaddr.fromByteArray([...b]).toString()
export function writeRanges(w, cidrs, mrs = false) {
  const sorted = cidrs
    .map((c) => {
      const { data, width, prefix } = address(c)
      const span = 1n << BigInt(width - prefix)
      const from = integer(data) & -span
      return { width, from, to: from + span - 1n }
    })
    .sort((a, b) => a.width - b.width || (a.from < b.from ? -1 : a.from > b.from ? 1 : 0))
  const ranges = []
  for (const cur of sorted) {
    const last = ranges.at(-1)
    if (last && last.width === cur.width && cur.from <= last.to + 1n) {
      if (cur.to > last.to) last.to = cur.to
    } else ranges.push(cur)
  }
  w.byte(1)
  w.len(ranges.length, true)
  for (const { width, from, to } of ranges) {
    for (const n of [from, to]) {
      if (!mrs) w.len(width / 8)
      else if (width === 32) w.put(mapped)
      w.put(bytes(n, width))
    }
  }
}

export function readRanges(r, mrs = false) {
  valid(r.byte() === 1)
  const count = r.len(true),
    list = []
  valid(count > 0 && count <= MAX_ITEMS)
  function endpoint() {
    const b = r.take(mrs ? 16 : r.len())
    valid(b.length === 4 || b.length === 16)
    return mrs && b.subarray(0, 12).equals(mapped) ? b.subarray(12) : b
  }
  for (let i = 0; i < count; i++) {
    const a = endpoint(),
      b = endpoint()
    valid(a.length === b.length)
    const width = a.length * 8,
      stop = integer(b)
    let x = integer(a)
    valid(x <= stop)
    while (x <= stop) {
      r.charge(1)
      let span = x === 0n ? 1n << BigInt(width) : x & -x
      while (x + span - 1n > stop) span >>= 1n
      list.push(ipString(bytes(x, width)) + '/' + (width - span.toString(2).length + 1))
      x += span
    }
  }
  return list
}
