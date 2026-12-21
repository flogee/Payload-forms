import type { Answers, Choice, Count, Definition, Question, Ranking } from './types'
import type { ReportRecord } from './report-types'
import { answerSchema, hasAnswer, questions, visible } from './validation'
import { ratingLabels } from './voting'
import { SavError, systemFile, type ResponseSet, type SavColumn } from './sav'

export type SpssVariant = 'statistics' | 'full'
const yesNo = new Map([[0, 'Nein'], [1, 'Ja']])
const selected = new Map([[0, 'Nicht gewählt'], [1, 'Gewählt']])
const reserved = new Set('ALL AND BY EQ GE GT LE LT NE NOT OR TO WITH'.split(' '))

// Short ASCII names work in both the dictionary and the multiple-response sets.
function allocate(used: Set<string>, raw: string) {
  const clean = raw.toUpperCase().replace(/[^A-Z0-9_]/g, '_').slice(0, 8)
  let name = clean, i = 1
  while (used.has(name) || reserved.has(name)) {
    const suffix = '_' + (++i)
    name = clean.slice(0, 8 - suffix.length) + suffix
  }
  used.add(name)
  return name
}

function categories(q: Question) {
  const codes = new Map<string, number>(), labels = new Map<number, string>()
  const ordered = q.options!.every((o, i) => o.value === String(i + 1) || o.value === 'unknown')
  q.options!.forEach((o, i) => {
    const code = o.value === 'unknown' ? 99 : i + 1
    codes.set(o.value, code)
    labels.set(code, o.label)
  })
  return { code: (value: string) => codes.get(value), fields: {
    level: (ordered ? 2 : 1) as 1 | 2, labels, missing: labels.has(99) ? [99] : [],
  } }
}

export function exportSpss(definition: Definition, records: (ReportRecord & { revision?: string })[], dataset: 'real' | 'test', variant: SpssVariant, now = new Date()) {
  const full = variant === 'full'
  const columns: SavColumn[] = [], groups: ResponseSet[] = [], used = new Set<string>()
  const add = (name: string, label: string, value: SavColumn['value'], options: Partial<SavColumn> = {}) => {
    if (columns.length >= 2048) throw new SavError('Zu viele Variablen für den SPSS-Export. Bitte CSV verwenden.')
    const key = allocate(used, name)
    columns.push({ name: key, label, value, ...options })
    return key
  }
  // Allocate the same names in both variants before appending confidential columns.
  const extras: SavColumn[] = []
  const extra = (name: string, label: string, value: SavColumn['value'], options: Partial<SavColumn>) => {
    if (full) extras.push({ name, label, value, ...options })
  }
  add('FALL', 'Laufende Nummer im Export', i => i + 1)
  add('PRETEST', 'Pretest', () => Number(dataset === 'test'), { labels: yesNo })
  if (full) {
    extra('FORM_ID', 'Kennung der Einsendung', i => String(records[i].id), { text: true })
    extra('EINGANG', 'Zeitpunkt der Einsendung (ISO 8601)', i => records[i].createdAt, { text: true })
    extra('DAUER', 'Bearbeitungszeit in Sekunden', i => records[i].durationSeconds, { level: 3 })
    extra('VERSION', 'Fragebogenfassung', () => definition.version, { text: true })
    extra('REVISION', 'Gespeicherter Fragebogenstand (CSV instrument_revision)', i => records[i].revision, { text: true })
  }
  const items = questions(definition)
  const ids = new Set(items.map(q => q.id))
  const active = records.map(({ answers, testOnly }) => {
    if ((testOnly !== undefined && testOnly !== (dataset === 'test')) || !answers || typeof answers !== 'object'
        || Array.isArray(answers) || Object.keys(answers).some(id => !ids.has(id))) {
      throw new SavError('Eine Einsendung passt nicht zur Auswahl oder zur gespeicherten Fragebogenfassung.')
    }
    return Object.create(null) as Answers
  })
  for (const q of items) {
    const schema = answerSchema(q)
    const shown = active.map(answers => visible(q, answers))
    const values = records.map(({ answers }, i) => {
      if (!shown[i] || !Object.hasOwn(answers, q.id)) return undefined
      const value = answers[q.id]
      if (value == null || value === '') return undefined
      const parsed = schema.safeParse(value)
      if (!parsed.success) throw new SavError('Eine Antwort passt nicht zum gespeicherten Fragebogen. Bitte die Einzelantworten prüfen.')
      // A stale answer to a hidden question must never open a later branch.
      active[i][q.id] = parsed.data
      return parsed.data as unknown
    })
    const label = q.id + ' / ' + q.label
    if (q.showIf) add(q.id + '_VIS', 'Frage eingeblendet / ' + label, i => Number(shown[i]), { labels: yesNo })
    if (q.kind === 'single' || q.kind === 'multiple') {
      const answers = values as (Choice | undefined)[]
      if (q.kind === 'single') {
        const { code, fields } = categories(q)
        add(q.id, label, i => code(answers[i]?.choice as string), fields)
      } else {
        const names = q.options!.map((o, j) => add(q.id + '_' + (j + 1), q.id + ' / ' + o.label, i => {
          const picked = answers[i]?.choice as string[] | undefined
          return picked?.length ? Number(picked.includes(o.value)) : undefined
        }, { labels: selected }))
        if (names.length >= 2) groups.push({ label, names })
      }
      if (q.options!.some(o => o.value === 'other')) extra(q.id + '_TXT', 'Ergänzung / ' + label, i => answers[i]?.other, { text: true })
    } else if (q.kind === 'matrix') {
      const { code, fields } = categories(q)
      for (const row of q.rows!) {
        add(q.id + '_' + row.key, q.id + ' / ' + row.label, i => code((values[i] as Record<string, string>)?.[row.key]), fields)
      }
    } else if (q.kind === 'count' || q.kind === 'counts') {
      for (const row of q.kind === 'counts' ? q.rows! : [{ key: '', label: '' }]) {
        const get = (i: number) => row.key ? (values[i] as Record<string, Count>)?.[row.key] : values[i] as Count
        const base = row.key ? q.id + '_' + row.key : q.id
        const description = row.key ? q.id + ' / ' + row.label : label
        add(base, description, i => {
          const x = get(i)
          return x?.status === 'unknown' ? -1 : x?.status === 'na' ? -2 : x?.value
        }, { level: 3, missing: [-1, -2], labels: new Map([[-1, 'Unbekannt'], [-2, 'Nicht zutreffend']]) })
        extra(base + '_TXT', 'Anmerkung / ' + description, i => get(i)?.note, { text: true })
      }
    } else if (q.kind === 'ranking') {
      for (const [j, o] of q.options!.entries()) {
        add(q.id + '_R' + (j + 1), 'Rang / ' + q.id + ' / ' + o.label, i => {
          const ranking = values[i] as Ranking
          return ranking ? ranking.order.indexOf(o.value) + 1 : undefined
        }, { level: 2 })
      }
    } else if (q.kind === 'slider' || q.kind === 'stars' || q.kind === 'smiley') {
      const labels = q.kind === 'slider'
        ? new Map([[q.min ?? 0, q.lowLabel], [q.max ?? 10, q.highLabel]].filter(([, v]) => !!v) as [number, string][])
        : new Map(ratingLabels(q).map((text, j) => [j + 1, text]))
      add(q.id, label, i => values[i] as number, { level: q.kind === 'slider' ? 3 : 2, labels })
    } else {
      add('HAS_' + q.id, 'Antwort vorhanden / ' + label, i => shown[i] ? Number(hasAnswer(values[i])) : undefined, { labels: yesNo })
      extra(q.id, label, i => q.kind === 'committees' ? JSON.stringify(values[i]) : values[i] as string, { text: true })
    }
  }
  for (const { name, label, value, ...options } of extras) add(name, label, value, options)
  return systemFile(columns, groups, records.length,
    (dataset === 'real' ? 'Erhebung' : 'Pretest') + (full ? ' / Vertraulich / ' : ' / Statistik / ') + definition.version, now)
}
