# Architecture

PRO QUIZ APP is one Express application serving a vanilla JavaScript frontend and account-scoped APIs. This describes the current implementation, not a planned microservice system.

```mermaid
flowchart TD
    UI[Browser UI] --> API[Express API and ownership checks]
    Google[Google OAuth] --> Session[Server-side sessions]
    Session --> API
    API --> DB[(PostgreSQL production / SQLite local)]
    API --> Reader[Bounded document reader]
    Reader --> Evidence[Questions and source-answer evidence]
    Evidence --> Routing[Smart routing and batch planner]
    Routing --> Queue[In-memory bounded task queue]
    Queue --> AI[AI provider when needed]
    AI --> Validation[Validation and answer resolution]
    Evidence --> Validation
    Validation --> Review[User review and confirmation]
    Review --> Save[Transactional smart-import save]
    Save --> DB
```

## Boundaries

- `server/app.js` hosts existing import, practice, scoring and AI flows. `public/` contains browser behavior; secrets stay at the backend.
- `server/google-auth.js` owns OAuth and sessions. `server/ownership.js` and resource routes enforce data ownership before database access.
- `server/database.js` selects SQLite or PostgreSQL. Production data lives outside Render's ephemeral filesystem.
- `server/quiz-ai/import-routes.js` and `import-tasks.js` connect smart import to the app. Standard import keeps its separate parser.

## Smart-import pipeline

1. Validate and read the upload using size, archive and timeout protections.
2. Preserve extracted original text, source locations and supported formatting evidence. Extracted text does not replace document layout or images.
3. Detect questions and options; keep incomplete or conflicting material visible for review.
4. Extract source answers and evaluate formatting patterns before routing remaining work to AI.
5. Plan bounded batches without splitting questions, preserving shared reading context. Queue work with cancellation and bounded retries for eligible failures.
6. Use an answer-only contract (`id`, `answer`, `reason`) for inference and a separate cleanup contract. Backend validation verifies IDs, choices and content constraints; it cannot prove every answer correct.
7. Merge in source order. Failure of AI cleanup must not erase valid source evidence or another batch's result. Preserve manual edits.
8. Auto-selected checkboxes mean selected for confirmation. Only explicit user confirmation changes the confirmed state.
9. Save eligible questions to the selected destination. Smart-import idempotency prevents duplicate saves on retry; unfinished material stays available for review.

Detailed contracts and historical stage reports are indexed in [module documentation](../server/quiz-ai/README.md). Earlier reports describe their scope at the time, not necessarily the current website.

## Tradeoffs and verification

API tests exercise authorization and persistence; browser tests exercise interactions. Mock-provider tests exercise routing and failures without external cost, not real AI accuracy. See [CI](../.github/workflows/ci.yml).

Sessions, rate guards and task queues are process-local. Restart recovery and coordination across replicas require shared state. Before scaling, measure database queries, throughput and memory, and add durable tasks and operational monitoring. No throughput or uptime guarantee is asserted.
