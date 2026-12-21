import assert from 'node:assert/strict'
import test from 'node:test'
import { exportSpss } from '../src/survey/spss'
import { SavError, systemFile } from '../src/survey/sav'
import type { Definition, Question } from '../src/survey/types'

const item = (id: string, kind: Question['kind'], more: Partial<Question> = {}): Question =>
  ({ id, kind, block: 'B', label: 'Größe', ...more })
const form = (...questions: Question[]): Definition =>
  ({ version: 'v1', introduction: [], sections: [{ id: 'B', title: 'Beispiel', questions }] })
const options = [{ value: 'blue', label: 'Blau' }, { value: 'other', label: 'Andere' }]
const missing = -Number.MAX_VALUE

// Read the uncompressed records using the on-disk dictionary, including string padding.
function inspect(file: ArrayBuffer) {
  const b = Buffer.from(file)
  assert.equal(b.toString('ascii', 0, 4), '$FL2')
  assert.equal(b.readInt32LE(72), 0)
  const stride = b.readInt32LE(68) * 8, count = b.readInt32LE(80)
  const start = b.length - count * stride
  assert.equal(b.readInt32LE(start - 8), 999)
  const names: string[] = [], columns = new Map<string, number[]>()
  let pos = 176
  for (let offset = 0; offset < stride; offset += 8) {
    assert.equal(b.readInt32LE(pos), 2)
    const type = b.readInt32LE(pos + 4)
    if (type !== -1) {
      const name = b.toString('ascii', pos + 24, pos + 32).trim()
      assert.match(name, /^[A-Z][A-Z0-9_]{0,7}$/)
      assert.ok(!names.includes(name))
      names.push(name)
      if (!type) columns.set(name, Array.from({ length: count }, (_, i) => b.readDoubleLE(start + stride * i + offset)))
    }
    const label = b.readInt32LE(pos + 8), codes = b.readInt32LE(pos + 12)
    pos += 32
    if (label) pos += 4 + 4 * Math.ceil(b.readInt32LE(pos) / 4)
    pos += codes * 8
  }
  return { names, columns, b, start, stride }
}

test('SPSS numeric export distinguishes zero, missing, skipped, unknown and unselected answers', () => {
  const def = form(
    item('Q', 'single', { options }),
    item('M', 'multiple', { options }),
    item('N', 'count', { allowNA: true }),
    item('Rows', 'counts', { rows: [{ key: 'A', label: 'Äpfel' }] }),
    item('Mat', 'matrix', { options: [{ value: '1', label: 'Ja' }, { value: 'unknown', label: 'Weiß nicht' }], rows: [{ key: 'A', label: 'Test' }] }),
    item('Sort', 'ranking', { options }), item('Slide', 'slider'), item('Stars', 'stars'), item('Mood', 'smiley'),
    item('Follow', 'single', { options, showIf: { field: 'Q', values: ['other'] } }),
    item('Text', 'text', { showIf: { field: 'Follow', values: ['blue'] } }), item('List', 'committees'),
  )
  const records = [
    { id: 'unique-id', answers: {
      Q: { choice: 'blue' }, M: { choice: ['other'], other: 'hidden detail' }, N: { status: 'value' as const, value: 0 },
      Rows: { A: { status: 'unknown' as const, note: 'hidden note' } }, Mat: { A: 'unknown' },
      Sort: { order: ['other', 'blue'] }, Slide: 0, Stars: 2, Mood: 3,
      Follow: { choice: 'blue' }, Text: 'stale text', List: [{ body: 'hidden body', volume: 'a' }],
    } },
    { id: 2, answers: { M: { choice: [] as string[] }, N: { status: 'na' as const } } },
    { id: 3, answers: { Q: { choice: 'other' }, M: { choice: ['blue', 'other'] } } },
  ]
  const { columns, b, names } = inspect(exportSpss(def, records, 'test', 'statistics'))
  assert.deepEqual(Object.fromEntries(columns), {
    FALL: [1, 2, 3], PRETEST: [1, 1, 1], Q: [1, missing, 2], M_1: [0, missing, 1], M_2: [1, missing, 1],
    N: [0, -2, missing], ROWS_A: [-1, missing, missing], MAT_A: [99, missing, missing],
    SORT_R1: [2, missing, missing], SORT_R2: [1, missing, missing], SLIDE: [0, missing, missing],
    STARS: [2, missing, missing], MOOD: [3, missing, missing], FOLLOW_V: [0, 0, 1], FOLLOW: [missing, missing, missing],
    TEXT_VIS: [0, 0, 0], HAS_TEXT: [missing, missing, missing], HAS_LIST: [1, 0, 0],
  })
  assert.equal(columns.size, names.length)
  assert.ok(b.includes('Weiß nicht') && b.includes('$M1=D1 1 11 M / Größe m_1 m_2\n'))
  const full = inspect(exportSpss(def, records, 'test', 'full'))
  assert.deepEqual(full.names.slice(0, names.length), names)
  for (const text of ['unique-id', 'hidden detail', 'hidden body', 'hidden note']) {
    assert.ok(!b.includes(text) && full.b.includes(text))
  }
  assert.ok(!full.b.includes('stale text'))
})

test('SPSS preserves UTF-8 across very long string segments, padding and case boundaries', () => {
  const text = 'a'.repeat(254) + '🙂' + 'ö'.repeat(160) + '\nEnde'
  const { b, start, stride } = inspect(systemFile([
    { name: 'TEXT', label: 'ä'.repeat(200), value: i => i ? 'kurz' : text, text: true },
    { name: 'NEXT', label: 'Wert', value: i => i + 1 },
  ], [], 2, 'Probe', new Date()))
  assert.ok(b.includes('TEXT=00583\0\t'))
  assert.equal(Buffer.concat([b.subarray(start, start + 255), b.subarray(start + 256, start + 511),
    b.subarray(start + 512, start + 585)]).toString('utf8'), text)
  assert.equal(b.readDoubleLE(start + stride - 8), 1)
  assert.equal(b.readDoubleLE(b.length - 8), 2)
  assert.equal(b.toString('utf8', start + stride, start + stride + 4), 'kurz')
})

test('SPSS short names stay unique across reserved words, flags, metadata and variants', () => {
  const def = form(item('description', 'textarea'), item('description2', 'textarea'),
    item('AND', 'slider'), item('VERSION', 'slider'), item('Fall', 'stars'))
  const rows = [{ id: 12, answers: { description: 'Öffnen' } }]
  const stats = inspect(exportSpss(def, rows, 'real', 'statistics'))
  const full = inspect(exportSpss(def, rows, 'real', 'full'))
  assert.deepEqual(full.names.slice(0, stats.names.length), stats.names)
  assert.ok(!stats.names.includes('AND') && full.names.includes('DESCRIPT'))
  assert.ok(!stats.b.includes('Öffnen') && full.b.includes('Öffnen'))
  assert.deepEqual(stats.columns.get('PRETEST'), [0])
})

test('SPSS refuses incompatible responses, mixed cohorts and unrepresentable files', () => {
  const def = form(item('A', 'single', { options }))
  assert.throws(() => exportSpss(def, [{ id: 1, answers: { A: { choice: 'absent' } } }], 'real', 'full'), SavError)
  assert.throws(() => exportSpss(def, [{ id: 1, testOnly: true, answers: {} }], 'real', 'full'), SavError)
  assert.throws(() => exportSpss(def, [{ id: 1, answers: { stale: 'value' } }], 'real', 'full'), SavError)
  for (const [size, text] of [[1, '\0'], [1, 'ü'.repeat(17000)], [1000, 'ü'.repeat(9300)]] as const) {
    assert.throws(() => systemFile([{ name: 'T', label: 'Text', text: true, value: () => text }], [], size, 'Test', new Date()), SavError)
  }
})
