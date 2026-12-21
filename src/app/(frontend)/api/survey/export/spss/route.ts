import { getPayload } from 'payload'
import config from '@payload-config'
import { AnalysisError, parseSurveyID } from '@/survey/analysis-load'
import { exportReceiptHeaders } from '@/survey/export-receipt'
import { loadReportCohort, reportDataset } from '@/survey/report-load'
import { digest } from '@/survey/privacy-crypto'
import { SavError } from '@/survey/sav'
import { exportSpss } from '@/survey/spss'
import { surveyToolsStaff } from '@/survey/survey-tools'

const headers = { 'Cache-Control': 'private, no-store', Vary: 'Cookie, Authorization', 'X-Content-Type-Options': 'nosniff' }
const problem = (error: string, status: number) => Response.json({ error }, { status, headers })

export async function GET(req: Request) {
  try {
    const payload = await getPayload({ config }), { user } = await payload.auth({ headers: req.headers })
    if (!surveyToolsStaff(user)) return problem('Persönlicher Teamzugang erforderlich.', 401)
    const params = new URL(req.url).searchParams
    const id = parseSurveyID(params.get('surveyID'))
    if (!id || ['surveyID', 'dataset', 'variant'].some(key => params.getAll(key).length !== 1)) {
      return problem('Bitte Fragebogen, Datensatz und SPSS-Fassung eindeutig angeben.', 400)
    }
    const dataset = reportDataset(params.get('dataset'))
    const variant = params.get('variant')
    if (!dataset || (variant !== 'statistics' && variant !== 'full')) return problem('Ungültige SPSS-Auswahl.', 400)
    const { definition, records, instruments } = await loadReportCohort(payload, id, user, dataset)
    if (!records.length) return problem('Für diese Auswahl gibt es keine Einsendungen.', 422)
    const now = new Date()
    // Match the CSV revision of each original snapshot even after approved wording edits.
    const rows = variant === 'full' ? records.map((r, i) => ({ ...r, revision: digest(instruments[i]) })) : records
    const file = exportSpss(definition, rows, dataset, variant, now)
    return new Response(file, { headers: {
      ...headers, ...exportReceiptHeaders(now.toISOString(), records.length),
      'Content-Type': 'application/x-spss-sav',
      'Content-Disposition': `attachment; filename="fragebogen-${id}-${dataset}-${variant}.sav"`,
    } })
  } catch (error) {
    if (error instanceof AnalysisError) return problem(error.message, error.status)
    if (error instanceof SavError) return problem(error.message, 422)
    return problem('Die SPSS-Datei konnte nicht erstellt werden.', 500)
  }
}
