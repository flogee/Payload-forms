const generatedAtHeader = 'x-forms-export-generated-at'
const responseCountHeader = 'x-forms-export-response-count'
const suppressedSeriesHeader = 'x-forms-export-suppressed-series'

export function exportReceiptHeaders(generatedAt: string, responses: number | null, suppressedSeries?: number) {
  const headers: Record<string, string> = { [generatedAtHeader]: generatedAt }
  if (responses !== null) headers[responseCountHeader] = String(responses)
  if (suppressedSeries !== undefined) headers[suppressedSeriesHeader] = String(suppressedSeries)
  return headers
}

const dateTime = new Intl.DateTimeFormat('de-AT', {
  dateStyle: 'medium', timeStyle: 'medium', timeZone: 'Europe/Vienna',
})
const number = new Intl.NumberFormat('de-AT')

export function exportReceiptText(headers: Headers) {
  const generatedAt = headers.get(generatedAtHeader)
  if (!generatedAt || !Number.isFinite(Date.parse(generatedAt))) return undefined

  const responses = headers.get(responseCountHeader)
  const suppressed = headers.get(suppressedSeriesHeader)
  const count = responses === null
    ? 'Gesamtzahl aus Datenschutzgründen ausgeblendet'
    : `${number.format(Number(responses))} ${responses === '1' ? 'Einsendung' : 'Einsendungen'}`
  const saved = `Erstellt am ${dateTime.format(new Date(generatedAt))} Uhr (Wien) · ${count}`
  return suppressed === null ? saved : `${saved} · ${number.format(Number(suppressed))} ${suppressed === '1' ? 'Auswertungsreihe' : 'Auswertungsreihen'} ausgeblendet`
}
