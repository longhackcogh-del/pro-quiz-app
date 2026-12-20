# PRO QUIZ APP

A personal study platform: import learning documents, organize question sets, practice, and revisit incorrect answers. Built with vanilla JavaScript, Express and PostgreSQL. The application interface is in Vietnamese.

[![CI](https://github.com/longhackcogh-del/pro-quiz-app/actions/workflows/ci.yml/badge.svg)](https://github.com/longhackcogh-del/pro-quiz-app/actions/workflows/ci.yml)

**[Live application](https://pro-quiz-app-bsf3.onrender.com)** · [Architecture](docs/ARCHITECTURE.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md)

> The demo uses Render Free and may take time to wake after inactivity. Google sign-in is required for a personal question library. Use sample material rather than confidential documents when evaluating the app.

## Try the workflow

1. Sign in and create a folder for a subject or topic.
2. Create a question set; upload TXT, DOCX or a text-based PDF, or paste questions.
3. Review extracted questions and answer evidence. Optionally request AI suggestions for unresolved questions.
4. Edit and confirm eligible answers individually or in bulk, then save or practice immediately.
5. Resume unfinished sessions and review incorrect answers by folder or question set.
6. Share a set or folder by link. Recipients confirm the import into their own library before practicing.

Standard import remains available independently of smart import. AI suggestions are never automatically confirmed.

## Screenshots

Captured from the running application on December 20, 2026 using an isolated local SQLite database, a synthetic account and sample questions. Desktop captures use a 1440 × 1000 viewport; mobile captures use 390 × 844. The sample data is created through the application's APIs. Google identity is simulated locally for this capture session.

### Study Focus

A dark purple workspace with an illustrated study banner, dashboard statistics, folders and recent question sets.

![Study Focus dashboard](docs/screenshots/study-focus-dashboard.png)

### Pastel

A light lavender workspace with the same study illustration and library. The Pastel/Focus switch updates the theme without reloading the page.

![Pastel dashboard](docs/screenshots/pastel-dashboard.png)

### Question library

Organize subjects into folders, open the sets inside each folder, and select sets to move or delete. Sets and folders can be shared by link.

![Current question library](docs/screenshots/question-bank.png)

<details>
<summary>Inside a folder and sharing by link</summary>

![Question sets inside a folder](docs/screenshots/folder-library.png)

![Folder sharing dialog](docs/screenshots/folder-sharing.png)

</details>

### Practice and incorrect-answer review

Answer feedback appears in the current question. Continue using the next-question button or Enter. Incorrect-answer history can be filtered by folder and set, with a separate action to reset the history.

![Practice with saved answer feedback](docs/screenshots/practice-feedback.png)

<details>
<summary>Incorrect-answer history with folder and set filters</summary>

![Scoped incorrect-answer history](docs/screenshots/wrong-answer-history.png)

</details>

### Mobile layouts

| Study Focus | Pastel |
| --- | --- |
| <img src="docs/screenshots/mobile-bank.png" alt="Study Focus on mobile" width="300"> | <img src="docs/screenshots/pastel-mobile.png" alt="Pastel on mobile" width="300"> |

## Features

| Area | Implemented behavior |
| --- | --- |
| Accounts | Google OAuth authorization-code flow with PKCE, server-side sessions and account-scoped data |
| Library | Named folders and question sets, bulk selection, moving questions and practice across selected sets |
| Sharing | Revocable links for sets and folders; recipients confirm independent copies in their own library |
| Documents | TXT/DOCX/text-based PDF import, editable preview, original text retained for comparison |
| Smart import | Source-answer evidence, optional AI cleanup/inference, bounded batches, partial results and bulk confirmation |
| Practice | Scoring, saved progress, Enter to continue, and repeat practice for remaining mistakes or the full scope |
| Incorrect answers | History grouped by set, folder/set filters, scoped TXT export and account-scoped reset |
| UI | Pastel/Focus themes, Sakuga interactions, responsive layouts, optional sounds and floating Mochi AI chat |
| Administration | Restricted Google administrator accounts, deletion previews and confirmed removal of selected users and their data |
| Formulas | KaTeX and mhchem for supported LaTeX text, without model calls |

## Engineering decisions

- **One deployable application:** Express serves the UI and APIs. Vanilla JavaScript preserves the existing application; smart import is isolated under `server/quiz-ai/`.
- **Server-owned authorization:** Google identity determines ownership. Client-supplied resource IDs do not grant access to another account's records.
- **Transactional imports:** Save the destination set and questions together. Smart-import idempotency prevents duplicate saves when a request is retried.
- **Rules before AI:** Extract source answers first; use AI for semantic cleanup and unresolved answers. Backend validators merge results while preserving source evidence and user edits.
- **Bounded processing:** Upload limits, isolated document readers, concurrency controls, cancellation and bounded retries constrain expensive work.

## Stack

| Layer | Technology |
| --- | --- |
| Frontend | HTML, CSS, vanilla JavaScript, KaTeX, Web Audio |
| Backend | Node.js 24, Express 5, CommonJS |
| Database | PostgreSQL in production; SQLite through `node:sqlite` for local development |
| Integrations | Google OAuth; server-side Gemini |
| Delivery | GitHub Actions, Render, Neon PostgreSQL |

## Run locally

Requires **Node.js 24.x** and npm.

```sh
git clone https://github.com/longhackcogh-del/pro-quiz-app.git
cd pro-quiz-app
npm ci
```

Copy `.env.example` to `.env`: `Copy-Item .env.example .env` in PowerShell, or `cp .env.example .env` in a POSIX shell.

1. Leave `DATABASE_DRIVER=sqlite` for local development.
2. Configure Google credentials and register `http://localhost:3000/auth/google/callback` using [Google login setup](GOOGLE-LOGIN-SETUP.md).
3. Optionally configure Gemini using [AI setup](GEMINI-API-SETUP.md). Standard import and practice do not require an AI key.

```sh
npm start
# Alternatively, during development:
npm run dev
```

Open **http://localhost:3000**. Without OAuth configuration, the interface can be viewed but the private library is unavailable. Never commit `.env`, uploads or database files.

## Tests and evidence

```sh
npm test
# Resource-constrained environments / same ordering as CI:
node --test --test-concurrency=1 tests/*.test.js
```

The code release `442fc41`, which introduced scoped incorrect-answer review and history reset, passed [CI run 50320068124](https://github.com/longhackcogh-del/pro-quiz-app/actions/runs/50320068124). The CI badge above reports the current main-branch status.

Tests cover account isolation, API security, imports, practice, answer resolution, partial failures and browser interactions. Synthetic large-document cases include 300, 501 and 1,000 questions; these are correctness tests, not production load benchmarks.

Tests use temporary databases and simulated Google/AI providers. They do not measure real-model accuracy or call paid AI APIs. PostgreSQL tests need an isolated `TEST_DATABASE_URL`; CI supplies a disposable PostgreSQL service. Browser tests need Chrome/Edge; set `PRO_QUIZ_TEST_BROWSER` when required. Never use a production database for tests.

## Repository map

```text
public/                    Browser UI, themes and interactions
server/app.js              Express application and existing API flows
server/google-auth.js      Identity and server-side sessions
server/ownership.js        Account ownership checks
server/question-sets.js    Question-set management
server/question-folders.js Folder management
server/sharing.js          Shared links and confirmed private copies
server/admin.js            Restricted administrator operations
server/database*.js        Database selection and drivers
server/schema-postgres.sql PostgreSQL schema
server/parser.js           Standard question parser
server/quiz-ai/            Smart document processing and review pipeline
tests/                     API, document and browser regression tests
scripts/                   Migration, diagnostics and evaluation utilities
docs/                      Architecture and screenshots
.github/workflows/         CI and uptime monitoring
```

## Deployment and limits

See [Render setup](DEPLOY-RENDER.md) and [render.yaml](render.yaml). Production uses external PostgreSQL so records persist across application restarts. Register the deployed HTTPS OAuth callback. Automatic deployment requires the Render service to be configured to deploy after successful GitHub checks.

- Sessions and smart-import queues are in memory. Restarting ends sessions and does not resume pending tasks. Multiple instances need shared state.
- No OCR for scanned PDFs. Word equations, images and complex PDF layouts can lose information during extraction. Missing formulas are not reconstructed automatically.
- Formatting is evidence, not proof. AI can fail or propose incorrect answers; confirmation remains a user action.
- No published production load benchmark or independent security audit. Process-local rate guards are not network-level DDoS protection.
- No billing or paid-plan quotas. This is a self-study platform, not a proctored examination system.
- The separate third-party PDF assistant requires its own hosting and is outside this deployment.

## Development transparency

AI-assisted tools were used during development. Decisions, tests and limitations are documented so the implementation can be evaluated through its code and behavior. No percentage of AI-generated code is claimed. Runtime AI is optional; authentication, storage, parsing, review and practice are implemented in application code.

Report bugs through the issue templates; follow [SECURITY.md](SECURITY.md) for vulnerabilities. No project-wide license is declared here; check ownership of reference assets and third-party components before redistribution.
