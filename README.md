# Payload Forms

An MIT-licensed, self-hosted questionnaire application built with Payload CMS, Next.js, and Cloudflare Workers. Maintained by Florian Bauernfeind (Entribe).

Create versioned questionnaires, share a participation link or QR code, and review responses in a protected administration area. The participant interface is currently German. Fictional-data pretests are enabled by default. Operators can explicitly enable real surveys; each live version additionally requires complete, reviewed privacy settings and activation by an administrator.

## MCP questionnaire editing contract

Match the participation URL `/f/<slug>` to its survey ID, version and phase using
`findSurveys`. The connected server's tool list and schema describe its installed capabilities.
`updateSurveyDraft` replaces the full definition of that ID in either draft or
pretest phase. Set the optional `hideQuestionCodes` argument to control whether
participants see question codes. The editor exposes the same setting under
**Veröffentlichen**. The setting affects presentation only. The optional
`participantLanguage` setting selects German (`de`, default) or English
(`en`) for participant controls and standard UI messages. It does not alter
the language of the questionnaire text or privacy copy supplied by editors. Keep the existing pretest ID, slug and version to update the same
participation link. Updating a separate draft changes only that draft. Test
responses do not freeze a pretest. The tool cannot activate a survey, update
live or closed surveys, or edit a survey after its first real response.

A human administrator can make a meaning-preserving correction to a running
live survey in the Forms editor. Every save that changes instrument content
requires fresh confirmation and a reason, including before the first real response.
The audit records the before/after versions. Existing answers retain their original
instrument. Structural changes require a new version.

The optional rich-text field `definition.thankYouContent` is shown below the
save confirmation. It supports the same formatted text and links as section text.
An omitted field preserves existing content on update; explicit `null` clears
it. An installation must apply the additive nullable-column migration before
running this version. Existing surveys start with the standard confirmation.

## What is included

- Twelve response formats: single and multiple choice, short and long text, numbers, numeric rows, responsive Likert matrices, repeatable lists, sliders, stars, smileys, and ranking. Matrices use clickable radio scales on wide screens and labeled choices under each statement on narrow screens; each row can be cleared independently.
- A section-based editor with rich text, image blocks, and per-questionnaire header branding.
- Participation links without login with protected team administration, individual responses, exports, and analysis.
- Readable individual responses using the questionnaire snapshot saved at submission, with a print / save-as-PDF button. Open a response from the protected response list; technical records remain available in a collapsed section. Printed reports contain the answer content and metadata, without separate contact records or administration controls.
- A human-team-only overall report with question-level frequencies, five-step matrix distributions, numeric summaries and expandable original text answers. Open it through **Auswertungen** in the administration navigation. Real and pretest responses remain separate. Print or save the complete report as PDF, with an option to omit open answers. ReUI-derived chart primitives reuse the existing Recharts dependency.
- Versioned privacy notices, separate contact records, retention reminders, questionnaire duplication and JSON/Markdown/CSV downloads.
- Charts and SVG downloads, plus limited MCP tools for drafts and reduced statistical reports.
- Atomic usage budgets, rate limits, bounded uploads and request bodies, and bounded operational warnings.

## SPSS downloads

In the saved questionnaire, open **Veröffentlichen → Downloads und Kopie → SPSS-Export (.sav)**.
Choose real responses or pretests. A personal team login is required. The download receipt shows the number of cases and the creation time.

- The default file has one row per response and numeric variables only. Text and repeatable lists have an answer-present indicator. Responses can still be identifying in combination. Keep both versions restricted.
- **Mit Freitexten und Kennungen** adds response IDs, timestamps, duration, questionnaire version and original CSV revision, free text, notes and repeatable lists (JSON). Neither version reads separate contact records.
- Variable labels identify the original question or row. Short names use up to eight ASCII characters with collision suffixes. `FALL` numbers rows within this download only. Use value labels when comparing different questionnaires or previous recodes.
- Single choices and matrix rows use one-based option positions. The option key `unknown` is coded 99. Counts use −1 for unknown and −2 for not applicable. These codes are declared missing. Unanswered numeric items are system-missing. For conditional questions an extra indicator reports whether the question was shown.
- Multiple choices have a 0/1 column per option, grouped as a multiple-response set when there are at least two options. An unanswered group stays missing throughout. Ranking columns contain each option's position. Sliders and five-point ratings retain their numeric values.
- The UTF-8 download requires compatible stored questionnaire versions. Limits are 1,000 cases, 2,048 variables, 32,767 bytes per string and 16 MiB per file. Long descriptive labels may be abbreviated. Incompatible or oversized exports fail without returning a partial file. The CSV download is unchanged.

## Try it locally

```sh
npm ci
npm run postinstall
npm run setup:local
npm run dev
```

Setup generates a new local-only application secret and refuses to overwrite an existing environment. Keep `.env.local` private. Open `http://127.0.0.1:3212/admin`, create the first local account, then create your own fictional questionnaire. No account or questionnaire is silently provisioned by this local setup. Tests and the optional Cloudflare bootstrap use the fictional fixture in `src/survey/sample.ts`. The explicit postinstall command also works when npm lifecycle scripts are disabled globally.

Read [INSTALL.md](INSTALL.md) for supported versions, precise setup commands, an agent installation brief, Cloudflare prerequisites, validation, and recovery. Remote deployment is never performed automatically by local setup.

## Development

```sh
npm test
npm run typecheck
npm run test:ci
```

The last command runs a fresh database, development HTTP tests, and a native Worker build and HTTP suite in disposable directories. It does not use a live deployment. See [CONTRIBUTING.md](CONTRIBUTING.md), [AGENTS.md](AGENTS.md), and the [development and release policy](DEVELOPMENT.md) for change ownership, compatibility and private installation updates.

The optional [evaluation-run prototype](EVALUATION-RUNS.md) reuses one frozen
questionnaire for independent fictional runs and scoped aggregate reports.
It is not a deployed LMS integration or a production trainer permission system.

## Deployment and privacy

Each operator supplies their own account, domains, database, private image bucket, Access policies, mail verification and warning recipient. Installation configuration and secrets remain outside version control. This repository contains no hosted service credentials, operational history, original research questionnaire, respondent records, or original deployment configuration.

Workers/D1/R2/Access bindings are required for the documented Cloudflare deployment. Running the Next.js development server on a laptop is not a standalone production server. General Docker/VPS production support is future work.

Usage limits reduce specific application operations; they are not an account-wide spending cap. Other projects, direct provider access, rejected requests, and database checks can still incur provider usage. Real collection requires `FORMS_REAL_SURVEYS_ENABLED=1` in the selected installation configuration; see [the activation and consent contract](INSTALL.md#real-surveys). Disabling the flag stops real participation without changing stored data. QA/evaluation runs and machine access remain fictional only. Participation without login is not a promise of anonymity. Privacy notices and retention reminders require operator configuration; automatic anonymization is not implemented. See [SECURITY.md](SECURITY.md).

## License and attribution

Copyright (c) 2026 Florian Bauernfeind (Entribe). [MIT License](LICENSE): commercial use, modification, redistribution and forks are welcome. Retain the copyright and license notice in redistributed copies or substantial portions. A visible UI credit is appreciated but is not an additional license condition.

See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) for the vendored Payload authentication compatibility code and adapted ReUI chart primitives. This project is independent and is not endorsed by Payload CMS, ReUI or OpenAI.
