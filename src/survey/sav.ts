// Uncompressed UTF-8 SPSS system file. Format reference:
// https://pspp.benpfaff.org/manual/system-file.html
export type SavColumn = {
  name: string
  label: string
  level?: 1 | 2 | 3 // nominal, ordinal, scale
  labels?: Map<number, string>
  missing?: number[]
  text?: boolean
  value: (index: number) => number | string | undefined
}
export type ResponseSet = { label: string; names: string[] }
export class SavError extends Error {}

const encoder = new TextEncoder()
const maxBytes = 16 * 1024 * 1024
const align = (n: number, unit: number) => Math.ceil(n / unit) * unit
const checkSize = (size: number) => {
  if (size > maxBytes) throw new SavError('Die SPSS-Datei ist größer als 16 MiB. Bitte die Statistikfassung oder CSV wählen.')
}

// Only descriptive labels may be shortened. Never cut participant data or UTF-8 sequences.
function caption(value: string, limit: number) {
  const clean = value.replace(/[\u0000-\u001f]+/g, ' ').trim()
  const bytes = encoder.encode(clean)
  if (bytes.length <= limit) return bytes
  let end = limit - 3
  while ((bytes[end] & 0xc0) === 0x80) end--
  return encoder.encode(new TextDecoder().decode(bytes.subarray(0, end)) + '…')
}

class Writer {
  data: Uint8Array
  private view: DataView
  offset = 0
  constructor(size = 4096) {
    this.data = new Uint8Array(size)
    this.view = new DataView(this.data.buffer)
  }
  private reserve(n: number) {
    const start = this.offset
    this.offset += n
    checkSize(this.offset)
    if (this.offset > this.data.length) {
      const next = new Uint8Array(Math.min(maxBytes, Math.max(this.data.length * 2, this.offset)))
      next.set(this.data)
      this.data = next
      this.view = new DataView(next.buffer)
    }
    return start
  }
  int(...values: number[]) {
    const start = this.reserve(values.length * 4)
    values.forEach((value, i) => this.view.setInt32(start + 4 * i, value, true))
  }
  real(value: number) {
    const p = this.reserve(8)
    this.view.setFloat64(p, value, true)
  }
  bytes(value: Uint8Array, width = value.length) {
    if (value.length > width) throw new SavError('Ungültige Feldbreite im SPSS-Export.')
    const p = this.reserve(width)
    this.data.set(value, p)
    this.data.fill(32, p + value.length, p + width)
  }
  text(value: string, width?: number) { this.bytes(encoder.encode(value), width) }
  extension(type: number, value: string) {
    const bytes = encoder.encode(value)
    this.int(7, type, 1, bytes.length)
    this.bytes(bytes)
  }
}

function textWidth(column: SavColumn, count: number) {
  let width = 1
  for (let i = 0; i < count; i++) {
    const value = String(column.value(i) ?? '')
    if (value.includes('\0')) throw new SavError('Ein Text enthält ein für SPSS ungültiges Nullzeichen. Bitte CSV verwenden.')
    width = Math.max(width, encoder.encode(value).length)
  }
  if (width > 32767) throw new SavError('Ein Text ist für SPSS zu lang. Bitte CSV verwenden.')
  return width
}

export function systemFile(columns: SavColumn[], groups: ResponseSet[], count: number, title: string, now: Date) {
  const dict = new Writer()
  const levels: number[] = [], longStrings: string[] = []
  const labels = new Map<string, { entries: Map<number, string>; indices: number[] }>()
  let slots = 0, continuation = 0
  const names = new Set(columns.map(c => c.name))
  const layout = columns.map(column => {
    const width = column.text ? textWidth(column, count) : 0
    // A very long string allocates one segment per 252 bytes, packs 255 per full segment.
    const segments = width > 255 ? Math.ceil(width / 252) : 1
    if (segments > 1) longStrings.push(column.name + '=' + String(width).padStart(5, '0'))
    if (column.labels?.size) {
      const key = JSON.stringify([...column.labels])
      const group = labels.get(key) ?? { entries: column.labels, indices: [] as number[] }
      group.indices.push(slots + 1)
      labels.set(key, group)
    }
    const sizes: number[] = []
    for (let part = 0; part < segments; part++) {
      let name = column.name
      if (part) {
        do { name = 'Z' + String(++continuation).padStart(7, '0') } while (names.has(name))
      }
      const size = part === segments - 1 ? width - 252 * part : 255
      const length = Math.max(8, align(size, 8))
      slots += length / 8
      checkSize(176 + slots * (32 + 8 * count))
      sizes.push(length)
      const format = size ? (1 << 16) + (size << 8) : (5 << 16) + (12 << 8)
      const label = caption(part ? '' : column.label, 255)
      const missing = column.missing ?? []
      dict.int(2, size, Number(!!label.length), missing.length, format, format)
      dict.text(name, 8)
      if (label.length) {
        dict.int(label.length)
        dict.bytes(label, align(label.length, 4))
      }
      for (const code of missing) dict.real(code)
      for (let j = 8; j < length; j += 8) {
        dict.int(2, -1, 0, 0, 0, 0)
        dict.text('', 8)
      }
      levels.push(column.level ?? 1, size ? Math.min(42, Math.max(10, size)) : 12, size ? 0 : 1)
    }
    return { column, sizes }
  })
  for (const { entries, indices } of labels.values()) {
    dict.int(3, entries.size)
    for (const [value, label] of entries) {
      const bytes = caption(label, 120)
      dict.real(value)
      dict.bytes(Uint8Array.of(bytes.length))
      dict.bytes(bytes, align(bytes.length + 1, 8) - 1)
    }
    dict.int(4, indices.length, ...indices)
  }
  dict.int(7, 3, 4, 8, 1, 0, 0, -1, 1, 1, 2, 65001)
  dict.int(7, 4, 8, 3)
  for (const value of [-Number.MAX_VALUE, Number.MAX_VALUE, -Number.MAX_VALUE]) dict.real(value)
  if (groups.length) dict.extension(7, groups.map((group, i) => {
    const label = caption(group.label, 120)
    return '$M' + (i + 1) + '=D1 1 ' + label.length + ' ' + new TextDecoder().decode(label) + ' ' + group.names.join(' ').toLowerCase() + '\n'
  }).join(''))
  dict.int(7, 11, 4, levels.length)
  for (const value of levels) dict.int(value)
  if (longStrings.length) dict.extension(14, longStrings.join('\0\t') + '\0\t')
  dict.extension(20, 'UTF-8')
  dict.int(999, 0)

  const total = 176 + dict.offset + slots * count * 8
  checkSize(total)
  const out = new Writer(total)
  out.text('$FL2')
  out.text('@(#) SPSS DATA FILE - Payload Forms', 60)
  out.int(2, slots, 0, 0, count)
  out.real(100)
  const iso = now.toISOString()
  out.text(iso.slice(8, 10) + ' ' + now.toUTCString().slice(8, 11) + ' ' + iso.slice(2, 4), 9)
  out.text(iso.slice(11, 19), 8)
  out.bytes(caption(title, 64), 64)
  out.text('\0\0\0')
  out.bytes(dict.data.subarray(0, dict.offset))
  for (let i = 0; i < count; i++) {
    for (const { column, sizes } of layout) {
      const value = column.value(i)
      if (column.text) {
        const bytes = encoder.encode(String(value ?? ''))
        sizes.forEach((length, part) => out.bytes(bytes.subarray(255 * part, 255 * (part + 1)), length))
      } else {
        out.real(typeof value === 'number' ? value : -Number.MAX_VALUE)
      }
    }
  }
  return out.data.buffer as ArrayBuffer
}
