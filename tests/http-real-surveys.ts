import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { fromStored, toStored } from '../src/survey/storage'
import { privacyNotice } from '../src/survey/privacy'
import { digest, privacyHash } from '../src/survey/privacy-crypto'
import { testPrivacy } from './privacy-fixture'
import type { Definition } from '../src/survey/types'

// Synthetic contract fixtures only. The fixed open slug is reused by the
// disposable runtime-shutdown check after restarting with the operator flag off.
export const realFixtureSlug = 'synthetic-live-runtime-check'
export async function checkRealSurveysHTTP(base: string, token: string, apiKey: string) {
  const auth = { Authorization: `JWT ${token}` }, machine = { Authorization: `Bearer ${apiKey}` }
  const request = (path: string, init?: RequestInit) => fetch(base + path, init)
  const json = (path: string, data: unknown, method = 'POST', headers: Record<string, string> = auth) => request(path, {
    method, headers: { ...headers, Origin: base, 'Content-Type': 'application/json' }, body: JSON.stringify(data),
  })
  const status = async (pending: Promise<Response>, expected: number, label: string) => {
    const response = await pending
    assert.equal(response.status, expected, label)
    await response.body?.cancel()
  }
  const settings = testPrivacy({ reviewed: true })
  const images = await (await request('/api/media?depth=0&limit=1', { headers: auth })).json() as any
  const imageID = images.docs[0].id as number
  const definition: Definition = { version: realFixtureSlug, introduction: ['Synthetic live-mode contract test.'],
    introContent: [{ blockType: 'image', image: imageID, alt: 'Synthetic fixture image' }],
    sections: [{ id: 'fixture', title: 'Synthetic fixture', questions: [{ id: 'Q1', block: '1', label: 'Optional fictional text', kind: 'text' },
      { id: 'Q2', block: '1', label: 'Synthetic choice', kind: 'single', options: [{ value: 'a', label: 'First option' }, { value: 'b', label: 'Second option' }] }] }] }
  const create = await json('/api/surveys', { title: 'SYNTHETIC LIVE MODE TEST', slug: realFixtureSlug, phase: 'draft', ...toStored(definition) })
  assert.equal(create.status, 201)
  const survey = (await create.json() as any).doc, path = `/api/surveys/${survey.id}`
  await status(json(path, { phase: 'live' }, 'PATCH'), 400, 'live activation requires a complete privacy profile')
  await status(json(path, { phase: 'live', privacy: { ...settings, reviewed: false } }, 'PATCH'), 400, 'complete unreviewed profile cannot activate live')
  await status(json(path, { phase: 'live', privacy: settings }, 'PATCH'), 200, 'operator opt-in and reviewed profile allow an administrator to activate live')
  const page = await request(`/f/${realFixtureSlug}`), html = await page.text()
  assert.equal(page.status, 200)
  assert.ok(html.includes('Teilnahme an einer Erhebung'))
  assert.ok(!html.includes('Dies ist eine Testversion.') && !html.includes('Test- und Prüffassung'))
  const noticePage = await request(`/datenschutz/${realFixtureSlug}`), noticeHTML = await noticePage.text()
  assert.equal(noticePage.status, 200)
  assert.ok(!noticeHTML.includes('Test- und Prüffassung'))
  await status(request(`/f/${realFixtureSlug}/images/${imageID}`), 200, 'live serves only its referenced images')
  await status(request(`/f/${realFixtureSlug}/images/2147483647`), 404, 'foreign live image is unavailable')
  await status(request(`/api/survey/share/${survey.id}`, { headers: auth }), 200, 'team may share an enabled live version')
  const initialSurvey = await (await request(path + '?depth=0', { headers: auth })).json() as Record<string, unknown>
  const initialRevision = digest(fromStored(initialSurvey))
  const earlyCorrection = { title: 'Clarified synthetic title', participantNotice: 'Short synthetic participation notice.' }
  await status(json(path, earlyCorrection, 'PATCH'), 400, 'live correction requires confirmation before the first response')
  await status(json(path, { ...earlyCorrection, editorialCorrection: true, correctionReason: 'Clarify the synthetic title' }, 'PATCH'), 200, 'confirmed live correction before the first response')
  const correctedIntro = await (await request(`/f/${realFixtureSlug}`)).text()
  assert.match(correctedIntro, /<p class="participant-notice">Short synthetic participation notice\.<\/p>/)
  assert.ok(!correctedIntro.includes('Teilnahme an einer Erhebung'))
  const privacy = { noticeHash: privacyHash(privacyNotice(settings)!), consent: true, contactConsent: false }
  const input = { surveyID: survey.id, version: definition.version, submissionID: randomUUID(), confirmParticipation: true,
    durationSeconds: 2, answers: {}, privacy }
  const { confirmParticipation: _confirmation, privacy: _privacy, ...withoutConsent } = input
  await status(json('/api/survey/submit', { ...input, confirmTest: true }, 'POST', {}), 400, 'live rejects mixed confirmation modes')
  await status(json('/api/survey/submit', { ...withoutConsent, privacy, confirmTest: true }, 'POST', {}), 400, 'live rejects fictional confirmation')
  await status(json('/api/survey/submit', { ...withoutConsent, privacy }, 'POST', {}), 400, 'live requires explicit participation confirmation')
  await status(json('/api/survey/submit', { ...input, privacy: undefined }, 'POST', {}), 409, 'live requires a current notice receipt')
  await status(json('/api/survey/submit', { ...input, privacy: { ...privacy, noticeHash: '0'.repeat(64) } }, 'POST', {}), 409, 'live rejects stale notice receipts')
  await status(json('/api/survey/submit', { ...input, privacy: { ...privacy, consent: false } }, 'POST', {}), 400, 'consent basis requires affirmative live consent')
  await status(json('/api/survey/submit', { ...input, contact: { email: 'synthetic@example.org' } }, 'POST', {}), 400, 'live contacts require their own opt-in')
  await status(json('/api/survey/submit', { ...input, evaluationRun: { key: randomUUID(), token: randomUUID() } }, 'POST', {}), 400, 'live cannot join fictional evaluation runs')
  await status(json('/api/survey/submit', { ...input, instrumentRevision: '0'.repeat(64) }, 'POST', {}), 409, 'stale questionnaire content requires a reload')
  const saved = await json('/api/survey/submit', { ...input, instrumentRevision: initialRevision }, 'POST', {})
  assert.equal(saved.status, 201, 'a browser that loaded before the short notice was added can still submit')
  const savedID = (await saved.json() as any).id
  for (const data of [{ phase: 'pretest' }, { title: 'changed' }, { version: 'changed' }, { privacy: { ...settings, purpose: 'changed' } }]) {
    await status(json(path, data, 'PATCH'), 400, 'started live version and privacy remain frozen')
  }

  await status(json('/api/survey/submit', { ...input, durationSeconds: 8 }, 'POST', {}), 200, 'live exact retries are idempotent')
  await status(json('/api/survey/submit', { ...input, answers: { Q1: 'changed' } }, 'POST', {}), 409, 'live retries cannot replace answers')
  const response = await (await request(`/api/responses/${savedID}?depth=0`, { headers: auth })).json() as any
  assert.equal(response.testOnly, false)
  assert.deepEqual(response.answers, {})
  assert.equal(response.privacyReceipt.noticeHash, privacy.noticeHash)
  const contactSaved = await json('/api/survey/submit', { ...input, submissionID: randomUUID(),
    privacy: { ...privacy, contactConsent: true }, contact: { email: 'synthetic@example.org' } }, 'POST', {})
  assert.equal(contactSaved.status, 201, 'live accepts ordinary email domains and an omitted personal name')
  const contactID = (await contactSaved.json() as any).id
  const contacts = await (await request(`/api/response-contacts?where[response][equals]=${contactID}`, { headers: auth })).json() as any
  assert.equal(contacts.docs[0].testOnly, false)
  assert.equal(contacts.docs[0].email, 'synthetic@example.org')
  const csv = await (await request(`/api/survey/export?surveyID=${survey.id}`, { headers: auth })).text()
  assert.match(csv, /"false"/)
  assert.ok(!csv.includes('synthetic@example.org'))
  const sav = await request(`/api/survey/export/spss?surveyID=${survey.id}&dataset=real&variant=full`, { headers: auth })
  assert.equal(sav.status, 200)
  const savData = Buffer.from(await sav.arrayBuffer())
  assert.ok(!savData.includes('synthetic@example.org'))
  const report = await (await request(`/api/survey/analysis?surveyID=${survey.id}`, { headers: auth })).json() as any
  assert.equal(report.dataset, 'real')
  assert.equal(savData.readInt32LE(80), 2, 'two distinct live submissions, excluding retries and pretests')
  assert.equal(report.responses, null, 'the shared report continues to suppress small cohorts')
  // Real persistence path, only in this disposable synthetic installation.
  const originalResponse = structuredClone(response)
  const current = await (await request(path + '?depth=0', { headers: auth })).json() as any
  const sections = structuredClone(current.sections)
  sections[0].questions[0].label = 'Clarified fictional text'
  sections[0].questions[1].options[0].label = 'Clarified first option'
  const corrected = await json(path, { sections, introContent: [{ ...current.introContent[0], alt: 'Clarified synthetic logo' }],
    editorialCorrection: true, correctionReason: 'Synthetic wording and logo correction' }, 'PATCH')
  assert.equal(corrected.status, 200, 'human administrator can correct wording and logo without a new version')
  const correctedDoc = (await corrected.json() as any).doc
  assert.equal(correctedDoc.version, definition.version); assert.equal(correctedDoc.slug, realFixtureSlug)
  assert.equal(correctedDoc.firstRealResponseAt, current.firstRealResponseAt)
  assert.equal(correctedDoc.editorialCorrection, false, 'confirmation is cleared after saving')
  assert.equal(correctedDoc.correctionReason, '')
  const retained = await (await request(`/api/responses/${savedID}?depth=0`, { headers: auth })).json() as any
  assert.deepEqual(retained.instrument, originalResponse.instrument, 'old response keeps its original wording')
  assert.deepEqual(retained.answers, originalResponse.answers)
  const auditPath = `/api/survey-corrections?depth=0&where[survey][equals]=${survey.id}`
  const audits = await (await request(auditPath, { headers: auth })).json() as any
  assert.equal(audits.totalDocs, 2); assert.equal(audits.docs[0].status, 'committed')
  assert.equal(audits.docs[0].after.definition.sections[0].questions[0].label, 'Clarified fictional text')
  await status(request(auditPath), 403, 'anonymous cannot read correction history')
  await status(json(`/api/survey-corrections/${audits.docs[0].id}`, { reason: 'Tamper' }, 'PATCH'), 403, 'audit history cannot be edited')
  await status(json('/api/survey/submit', { ...input, submissionID: randomUUID(), instrumentRevision: initialRevision }, 'POST', {}), 409, 'an open old browser must reload after a correction')
  await status(json('/api/survey/submit', { ...input, submissionID: randomUUID() }, 'POST', {}), 201, 'the same public survey accepts new responses after correction')
  const correctedReport = await request(`/api/survey/analysis?surveyID=${survey.id}`, { headers: auth })
  assert.equal(correctedReport.status, 200, 'approved correction history permits combined analysis of both retained snapshots')
  assert.ok((await correctedReport.text()).includes('Clarified fictional text'))
  await status(json(path, { title: 'Unconfirmed second correction' }, 'PATCH'), 400, 'confirmation must be renewed for every correction')
  const changedCodes = structuredClone(sections); changedCodes[0].questions[1].options[0].value = 'changed'
  await status(json(path, { sections: changedCodes, editorialCorrection: true, correctionReason: 'Invalid structure' }, 'PATCH'), 400, 'correction mode cannot change answer codes')
  const chart = await request(`/auswertung?surveyID=${survey.id}`, { headers: auth })
  assert.ok((await chart.text()).includes('Erhebungsdaten · Teamzugang'))
  for (const endpoint of [`/api/surveys/${survey.id}`, `/api/responses/${savedID}`, '/api/response-contacts', auditPath]) {
    const denied = await request(endpoint, { headers: machine })
    assert.ok([401, 403, 404].includes(denied.status), 'machine keys cannot read real instruments, answers or contacts')
    await denied.body?.cancel()
  }
  // Exercise MCP impersonation itself, not only REST endpoints that reject
  // Bearer keys before the owning team account is considered.
  const callMCP = async (name: string, arguments_: unknown) => {
    const result = await request('/api/mcp', { method: 'POST', headers: { ...machine,
      'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: arguments_ } }) })
    assert.equal(result.status, 200, 'MCP request reaches the registered tool')
    const body = await result.text()
    return JSON.parse(/^data: (.+)$/m.exec(body)?.[1] ?? body)
  }
  const pretests = await (await request('/api/surveys?where[phase][equals]=pretest&limit=1', { headers: auth })).json() as any
  assert.ok(pretests.docs.length, 'fictional control version exists')
  const allowed = await callMCP('findSurveys', { id: String(pretests.docs[0].id) })
  assert.ok(JSON.stringify(allowed).includes(pretests.docs[0].title), 'MCP key can read its permitted pretest control')
  for (const query of [{ id: String(survey.id) },
    { where: JSON.stringify({ id: { equals: survey.id } }) },
    { id: String(survey.id), select: JSON.stringify({ title: true, privacy: true }) }]) {
    const denied = JSON.stringify(await callMCP('findSurveys', query))
    for (const marker of ['SYNTHETIC LIVE MODE TEST', settings.controllerName, settings.purpose, definition.introduction[0]]) {
      assert.ok(!denied.includes(marker), 'actual MCP findSurveys never exposes live instrument or notice')
    }
  }
  const stats = await callMCP('surveyStatistics', { surveyID: survey.id })
  const statsText = JSON.stringify(stats)
  assert.ok(stats.result?.isError || stats.error || /error|nicht|Fehler|not found/i.test(statsText), 'actual MCP live statistics return a denial')
  assert.ok(!statsText.includes('schemaVersion') && !statsText.includes('SYNTHETIC LIVE MODE TEST'), 'MCP does not return a live report')
  // A separate live version exercises closing without losing the open runtime fixture.
  const closeSlug = `synthetic-close-${randomUUID()}`
  const close = await json('/api/surveys', { title: 'SYNTHETIC LIVE CLOSE TEST', slug: closeSlug, phase: 'live', privacy: settings, ...toStored({ ...definition, version: closeSlug }) })
  assert.equal(close.status, 201)
  const closeID = (await close.json() as any).doc.id
  await status(json(`/api/surveys/${closeID}`, { phase: 'closed' }, 'PATCH'), 200, 'live version can close')
  await status(request(`/f/${closeSlug}`), 404, 'closed live form is unavailable')
  await status(json('/api/survey/submit', { ...input, surveyID: closeID, version: closeSlug, submissionID: randomUUID() }, 'POST', {}), 403, 'closed live rejects submissions')
  await status(json(`/api/surveys/${closeID}`, { phase: 'live' }, 'PATCH'), 200, 'a closed survey without real answers can reopen')
  const registrationSlug = `synthetic-live-registration-${randomUUID()}`
  const registrationPrivacy = testPrivacy({ contactMode: 'email-only', reviewed: true })
  const createdRegistration = await json('/api/surveys', {
    title: 'SYNTHETIC LIVE REGISTRATION', slug: registrationSlug, phase: 'live', privacy: registrationPrivacy,
    ...toStored({ version: registrationSlug, introduction: [], sections: [] }),
  })
  assert.equal(createdRegistration.status, 201)
  const { id: registrationID } = (await createdRegistration.json() as { doc: { id: number } }).doc
  const inputRegistration = {
    surveyID: registrationID, version: registrationSlug, submissionID: randomUUID(), confirmParticipation: true,
    durationSeconds: 2, answers: {}, contact: { email: 'synthetic-registration@example.org' },
    privacy: { noticeHash: privacyHash(privacyNotice(registrationPrivacy)!), consent: true, contactConsent: true },
  }
  const savedRegistration = await json('/api/survey/submit', inputRegistration, 'POST', {})
  assert.equal(savedRegistration.status, 201, 'live registration accepts an email on its own')
  const { id: responseID } = await savedRegistration.json() as { id: number }
  const storedContact = await request(`/api/response-contacts?depth=0&where[response][equals]=${responseID}`, { headers: auth })
  assert.equal(storedContact.status, 200)
  const { docs: registrationContacts } = await storedContact.json() as { docs: { email: string; testOnly: boolean }[] }
  assert.equal(registrationContacts[0].email, inputRegistration.contact.email)
  assert.equal(registrationContacts[0].testOnly, false)
  const namedSlug = `synthetic-live-named-registration-${randomUUID()}`
  const namedPrivacy = testPrivacy({ contactMode: 'name-and-email', reviewed: true })
  const createdNamed = await json('/api/surveys', {
    title: 'SYNTHETIC NAMED REGISTRATION', slug: namedSlug, phase: 'live', privacy: namedPrivacy,
    participantLanguage: 'en', ...toStored({ version: namedSlug, introduction: [], participantNotice: 'Synthetic registration contact note.', sections: [] }),
  })
  assert.equal(createdNamed.status, 201)
  const { id: namedID } = (await createdNamed.json() as { doc: { id: number } }).doc
  const namedPage = await request(`/f/${namedSlug}`)
  assert.equal(namedPage.status, 200)
  const namedHTML = await namedPage.text()
  assert.match(namedHTML, /<p class="notice participant-notice">Synthetic registration contact note\.<\/p>/)
  assert.match(namedHTML, /<input(?=[^>]*id="registration-name")(?=[^>]*type="text")[^>]*required/)
  assert.match(namedHTML, /<input(?=[^>]*id="registration-email")(?=[^>]*type="email")[^>]*required/)
  const inputNamed = {
    ...inputRegistration, surveyID: namedID, version: namedSlug, submissionID: randomUUID(),
    privacy: { ...inputRegistration.privacy, noticeHash: privacyHash(privacyNotice(namedPrivacy)!) },
  }
  await status(json('/api/survey/submit', inputNamed, 'POST', {}), 400, 'named registration requires a name even in live mode')
  const savedNamed = await json('/api/survey/submit', {
    ...inputNamed, contact: { ...inputNamed.contact, name: 'Synthetic entrant' },
  }, 'POST', {})
  assert.equal(savedNamed.status, 201)
  const { id: namedResponseID } = await savedNamed.json() as { id: number }
  const namedStored = await request(`/api/response-contacts?depth=0&where[response][equals]=${namedResponseID}`, { headers: auth })
  assert.equal(namedStored.status, 200)
  const { docs: namedContacts } = await namedStored.json() as { docs: { name: string; email: string; testOnly: boolean }[] }
  assert.equal(namedContacts[0].name, 'Synthetic entrant')
  assert.equal(namedContacts[0].email, inputNamed.contact.email)
  assert.equal(namedContacts[0].testOnly, false)
  const namedResponse = await request(`/api/responses/${namedResponseID}?depth=0`, { headers: auth })
  assert.equal(namedResponse.status, 200)
  assert.deepEqual((await namedResponse.json() as { answers: unknown }).answers, {})
  console.log('PASS: synthetic live activation, real consent and contact contracts, protected analysis, immutable versions, closure, mode markers and fictional machine separation.')
}
