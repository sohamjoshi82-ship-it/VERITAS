# VERITAS — Code Understanding & Practical Verification Platform

**Core philosophy:** *Verify understanding through evidence, not AI detection.*

VERITAS is an academic assessment platform that evaluates whether a student genuinely
understands the code they submitted. It combines a deterministic Python-AST analysis
engine, an AI viva (question-and-answer) session, a Dockerized practical-verification
sandbox, and an evidence-based rubric report — and it produces a complete assessment
with optional deterministic, local Ollama, and hosted AI layers routed by task.
Core code evidence and rubric decisions remain deterministic; model output is
validated before use.

> **Maintaining this file:** `README.md` is the single, authoritative project README.
> Detailed, per-task change history is kept in [`IMPLEMENTATION_REPORT.md`](file:///d:/techfiesta/IMPLEMENTATION_REPORT.md).

---

## 1. What the platform does

1. **Upload & analyze** — a faculty member creates an assessment (with a weighted rubric);
   a student uploads a `.py` submission, which is parsed with the standard-library `ast`
   module (never executed).
2. **AI Viva** — the engine generates exactly 5 grounded questions from the student's real
   code (functions, loops, edge cases, complexity). The student answers; weak answers get
   **at most one** follow-up question.
3. **Practical verification** — the engine generates a code-modification task with tests,
   validates those tests against a reference solution, then runs the student's solution in
   an isolated Docker sandbox.
4. **Evidence report** — a **4-layer** evidence synthesis (Code Analysis, Viva, Practical,
   Evidence Report) mapped onto each rubric criterion, with cross-verification and
   confidence scoring. Faculty review remains authoritative.
5. **Student performance surfaces** — once the evidence is in, the student gets an
   evidence-backed **Performance** dashboard (`/student/performance`), an **Assessment History**
   view (`/student/history`) and a **Learning Portfolio** (`/student/portfolio`). Every figure is
   derived from real viva answers, practical runs and faculty decisions — concepts that were never
   assessed are labelled *Insufficient evidence*, never scored. The same snapshot is exposed to
   faculty through `GET /analytics/student/by-identifier` for review and comparison.
6. **Faculty analytics & comparison** — faculty get per-assessment cohort analytics
   (`/faculty/analytics`: student counts, completion / viva / practical rates, most challenging
   concepts, common weak rubric criteria, and students requiring attention) and an evidence-based
   side-by-side **Student Comparison** (`/faculty/compare`). Concepts a student was never assessed
   on are shown as *Insufficient evidence* rather than being ranked.

---

## 2. Monorepo structure

```
techfiesta/
├── apps/
│   ├── api/                     # FastAPI backend
│   │   └── app/
│   │       ├── core/            # config, database, deps, errors, security
│   │       ├── routers/         # auth, assessments, submissions, viva, practical, evidence, analytics, demo, health
│   │       ├── schemas/         # Pydantic v2 request/response models
│   │       ├── services/        # AST analyzer, rule engine, LLM service, sandbox, evidence
│   │       │   └── providers/   # gemini | openai-compatible | ollama
│   │       └── utils/           # access control, ObjectId helpers
│   └── web/                     # Next.js (App Router) frontend
│       ├── app/                 # routes: login, register, activate, account, faculty, student/*, status, submissions/*
│       ├── components/          # app-shell, header-actions (global search + notifications), submission-nav, ui primitives
│       └── lib/                 # api client, shared types
├── packages/
│   └── prompts/                 # versioned prompt templates (question_generation, viva_followup,
│                                #   evidence_generation, concept_extraction, practical_generation)
├── eval/
│   ├── samples/                 # seeded demo submissions (binary_search_range, lru_cache, dijkstra_router)
│   └── evaluation/              # demo cache and synthetic multi-provider evaluation harness
├── docs/
│   └── hybrid-intelligence.md   # routing, privacy, deployment and evaluation
├── docker-compose.yml
└── .env.example
```

---

## 3. Tech stack

| Layer | Technology |
|-------|-----------|
| Frontend | Next.js (App Router), React, TypeScript, Tailwind CSS, Monaco Editor |
| Backend | FastAPI, Pydantic v2, Motor (async MongoDB) |
| Intelligence | Python `ast` analyzer + deterministic rule engine (12 categories), optional LLM providers |
| Persistence | MongoDB |
| Sandbox | Docker (`python:3.11-slim`, no network, memory/CPU/PID limits) |
| Auth | JWT, roles: `student` / `faculty` / `admin` |

---

## 4. Quick start

### 4.1 Configure environment

```bash
cp .env.example .env
```

The stack runs **fully offline by default** — no LLM key is required. See [section 6](#6-key-environment-variables) to enable an optional provider.

### 4.2 Docker Compose (recommended)

```bash
docker compose up --build
```

- Frontend: http://localhost:3000
- API + OpenAPI docs: http://localhost:8000/docs

> Code changes are baked into the images, so rebuild the affected service after edits, e.g.
> `docker compose up --build -d web` or `docker compose up --build -d api`.

### 4.3 Local development

**Backend (`apps/api`):**

```bash
cd apps/api
python -m venv .venv
.venv\Scripts\activate            # Windows  (source .venv/bin/activate on macOS/Linux)
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```

**Frontend (`apps/web`):**

```bash
cd apps/web
npm install
npm run dev                       # http://localhost:3000
```

---

## 5. Default accounts & onboarding

| Role | How to obtain |
|------|---------------|
| Admin | Seeded (when `SEED_DEFAULT_ADMIN=true`): `admin@university.edu` / `Admin@12345` |
| Faculty | Admin issues an activation token from the Faculty Console; faculty completes registration at `/activate` |
| Student | Self-register at `/register` |

- The demo invite token (`FACULTY_INVITE_TOKEN`, default `faculty-activation-demo-token`) is single-use — issue a fresh invitation per faculty account.
- **Demo data:** an admin or faculty member can call `POST /demo/seed` (Faculty Console → *Seed Demo*)
  to load two published assessments ("CS201: Algorithms & Data Structures", "CS202: Data Structures")
  and three sample student personas with contrasting AI-assistance levels. Seeding is **idempotent**
  and can be disabled in real deployments by setting `DEMO_SEED_ENABLED=false` (the endpoint then
  returns `403 DEMO_SEED_DISABLED`).

**Demo accounts created by `POST /demo/seed`** (never use these in production):

| Role | Email | Password |
|------|-------|----------|
| Faculty | `faculty@university.edu` | `Faculty@12345` |
| Student | `alex.chen@university.edu` | `Student@12345` |
| Student | `priya.nair@university.edu` | `Student@12345` |
| Student | `jordan.lee@university.edu` | `Student@12345` |

The seeding call itself requires a privileged session — sign in as the seeded admin
(`admin@university.edu` / `Admin@12345`) and use *Seed Demo* on the Faculty Overview.

---

## 6. Key environment variables

| Variable | Default | Purpose |
|----------|---------|---------|
| `MONGODB_URI` | `mongodb://localhost:27017` | MongoDB connection |
| `MONGODB_DB_NAME` | `veritas` | Database name |
| `CORS_ORIGINS` | `http://localhost:3000` | Allowed frontend origins |
| `NEXT_PUBLIC_API_URL` | `http://localhost:8000` | API base URL used by the frontend |
| `SECRET_KEY` | dev value | JWT signing key — **change in production** |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` | see defaults | Bootstrap admin credentials |
| `FACULTY_INVITE_TOKEN` | `faculty-activation-demo-token` | Single-use faculty invitation |
| `DEMO_SEED_ENABLED` | `true` | Allow `POST /demo/seed` (set `false` in production) |
| `LLM_PROVIDER` | `groq` in `.env.example` | `groq` \| `openrouter` \| `openai` \| `gemini` \| `ollama` |
| `LLM_API_KEY` | *(empty)* | Backend-only primary provider key (omit for local-only use) |
| `LLM_MODEL` | `openai/gpt-oss-20b` in `.env.example` | Configurable model ID |
| `LLM_BASE_URL` | Groq OpenAI-compatible endpoint | Primary provider API base |
| `LLM_SECONDARY_PROVIDER` | `openrouter` in `.env.example` | Optional independent failover provider |
| `LLM_SECONDARY_API_KEY` | *(empty)* | Backend-only secondary provider key |
| `LLM_SECONDARY_MODEL` | `z-ai/glm-5.3:free` in `.env.example` | Configurable secondary model ID |
| `LLM_LOCAL_MODEL` | `qwen3:1.7b` in `.env.example` | Local Ollama model for lightweight tasks |
| `LLM_ENHANCEMENT_ENABLED` | `true` | Toggle optional live LLM enhancement |
| `LLM_ENHANCEMENT_TIMEOUT_SECONDS` | `4.0` | Hard ceiling before falling back to rule-based results |
| `LLM_HEALTH_COOLDOWN_SECONDS` | `60` | Provider skip window after a failure |
| `LLM_MAX_CONCURRENCY` | `1` | Max simultaneous inference requests |
| `LLM_DEMO_CACHE_ENABLED` | `true` | Serve curated demo responses offline |
| `LLM_*_PRICING_*` | *(empty)* | Optional dated token pricing used only for estimates when provider usage is available |
| `SANDBOX_*` | see `.env.example` | Docker sandbox image, timeout, memory, CPU, PID and output limits |

---

## 7. The evidence report (how it is built)

The report renders **one card per rubric criterion** defined on the assessment (the number of
cards equals the number of rubric criteria, e.g. 3 or 4). Each card contains **three evidence
columns** — Code, Viva, Practical — and per-criterion `status`, `evaluation_source` and
`confidence`:

- **Deterministic baseline (always available):** [`evidence_service.py`](file:///d:/techfiesta/apps/api/app/services/evidence_service.py)
  classifies each criterion name into an evidence profile (`logic` / `complexity` / `clarity` /
  `practical`) and builds **criterion-specific** evidence:
  - *Code* — control-flow facts for logic, complexity indicators for complexity, structure/naming
    for clarity, modification candidates for practical.
  - *Viva* — only the viva questions whose `question_type` is relevant to that criterion
    (e.g. `complexity_tradeoff`/`design_choice` → complexity); falls back to the overall ratio
    when no criterion-specific questions exist.
  - *Practical* — populated only for the practical criterion (sandbox pass/fail).
  - `status` ∈ `Supported` / `Partial` / `Needs review`; `confidence` folds the relevant answer
    ratio with the presence of real code, and is capped (≤ 0.45) for `Needs review`.
- **Optional LLM enhancement:** when a provider is configured *and* `LLM_ENHANCEMENT_ENABLED=true`,
  a prompt-driven pass can replace the baseline; demo submissions use the cached responses in
  `eval/evaluation/`. Enhancement timeout/failure silently keeps the rule-based baseline.
- **Role rules:** faculty/admin can regenerate the report and record overrides; students see a
  **read-only** report (no regenerate/override controls).
- **Design invariant:** unvalidated practical tests (failing against the reference solution) are
  marked *advisory / not auto-graded* so students are never penalised by a bad generated test.

---

## 8. Proctoring & anti-cheating

While a student is on a proctored surface the browser watches for window/tab switching and
records every occurrence:

- **Surfaces:** Submit Code (`/student/submit`), AI Viva (only while a session is `in_progress`),
  and the Practical sandbox (only once a task exists).
- **Detection:** the Page Visibility API (`document.visibilitychange`) plus the window `blur`
  event, de-duplicated with a short cooldown so a single switch counts once.
- **Benign blur is ignored:** on the submission form the OS file picker legitimately blurs the
  window, so the guard suppresses the signal while the picker is open (`suppressRef`) — choosing a
  file is never counted as a violation.
- **Fullscreen lock:** the AI Viva and Practical sandboxes require fullscreen. Entering is attempted
  automatically and, if the browser blocks it (no user gesture), a "Fullscreen Required" overlay
  asks the student to enter; leaving fullscreen (e.g. pressing `Esc`) is itself recorded as a
  violation. Unsupported browsers skip the fullscreen gate instead of dead-ending the student.
  The submission form (`/student/submit`) is *not* fullscreen-gated — the OS file picker takes the
  window out of fullscreen during upload — but it still detects tab switches.
- **Response:** a blocking acknowledgement overlay ("Focus lost — recorded as violation #N of 5")
  appears when the student returns; the event is stored with a server-side timestamp.
- **Warning count:** each proctored surface shows a live `Warnings: N/5` counter next to the
  proctoring notice.
- **Mark penalty:** every violation deducts `PROCTORING_MARK_PENALTY` (default **5**) marks from a
  *provisional* 0–100 mark. VERITAS stores rubric statuses rather than numeric marks, so the mark is
  computed as `Σ(weight × status_factor)` (Supported = 100, Partial = 60, Needs review = 20) minus
  the penalty, floored at zero. It is shown on the Evidence Report and always requires faculty
  confirmation.
- **Suspension:** once the count reaches `PROCTORING_SUSPENSION_THRESHOLD` (default **5**), the
  submission is suspended — a non-dismissible overlay locks the student's surface and the API
  blocks further work (`POST /viva/{session_id}/answer` and `POST /practical/{task_id}/run` return
  `403 SUBMISSION_SUSPENDED`) pending faculty review.
- **Persistence:** violations live on the submission (`proctoring_violation_count` +
  `proctoring_events`). Once the count reaches `PROCTORING_FLAG_THRESHOLD` (default **3**), the
  submission is flagged for faculty review.
- **Faculty visibility:** the Evidence Report shows the violation count, the provisional mark and
  penalty, a suspension badge, and a timestamped event list.

> **Limitation (by design):** a browser cannot truly *block* tab/window switching. VERITAS therefore
> uses a **detect → warn → log → flag** model plus a fullscreen gate, rather than a hard lockout
> (which would require kiosk mode, an Electron wrapper, or an OS-level lock). The guard is
> centralized in
> [`proctoring-guard.tsx`](file:///d:/techfiesta/apps/web/components/proctoring-guard.tsx).

> **Applying frontend changes:** the `web` container serves a compiled production build, so any edit
> under `apps/web/` requires `docker compose up --build -d web` and a hard browser refresh
> (`Ctrl+Shift+R`).

---

## 9. API overview

All routes are under the backend root (default `http://localhost:8000`).

| Group | Selected endpoints |
|-------|--------------------|
| Health | `GET /health` (returns `mongodb`, `docker_sandbox`, `llm_provider`, `sandbox_image`, `checked_at`) |
| Auth | `POST /auth/login`, `POST /auth/logout`, `GET /auth/me`, `POST /auth/register`, `POST /auth/activate`, `GET /auth/universities`, `PATCH /auth/profile`, `POST /auth/change-password` |
| Assessments | `POST /assessments`, `GET /assessments`, `GET /assessments/{id}`, `PATCH /assessments/{id}`, `DELETE /assessments/{id}` |
| Submissions | `POST /submissions`, `GET /submissions`, `GET /submissions/{id}`, `POST /submissions/{id}/analyze`, `POST /submissions/{id}/proctoring` |
| Viva | `GET /viva/{submission_id}`, `POST /viva/{submission_id}/start`, `POST /viva/{session_id}/answer` |
| Practical | `GET /practical/{submission_id}`, `POST /practical/{submission_id}/generate`, `POST /practical/{task_id}/run`, `GET /practical/{task_id}/runs` |
| Evidence | `GET /evidence/{submission_id}`, `POST /evidence/{submission_id}/generate`, `PATCH /evidence/{submission_id}/review` |
| Analytics | `GET /analytics/student/me` (student self), `GET /analytics/student/by-identifier?student_identifier=` (faculty/admin), `GET /analytics/assessment/{assessment_id}` (faculty/admin), `GET /analytics/compare?student_identifier=` (faculty/admin) |
| Students | `GET /students?q=&status=` (faculty/admin roster, university-scoped), `POST /students/bulk`, `PATCH /students/{id}/status` |
| Intelligence | `GET /intelligence/questions?assessment_id=` (faculty/admin question bank with quality indicator) |
| Demo | `POST /demo/seed` |

Interactive docs: http://localhost:8000/docs

---

## 10. Testing

**Backend (pytest):**

```bash
cd apps/api
.venv\Scripts\python.exe -m pytest -q          # Windows
# source .venv/bin/activate && pytest -q       # macOS/Linux
```

Current result: **128 passed, 1 skipped**.

**Frontend type-check & production build:**

```bash
cd apps/web
npx tsc --noEmit -p tsconfig.json
npm run build
```

**End-to-end (Playwright, against the running Docker stack):**

```bash
cd apps/web
npm install                 # installs @playwright/test
npx playwright install chromium
npm run test:e2e            # or: npx playwright test
```

The suite seeds demo data itself (global setup) and covers authentication, role-based navigation,
the student/faculty journeys, access control, error resilience and the 1440/1280/768/375 px
responsive layouts — **29 tests**. Set `E2E_BASE_URL` / `E2E_API_URL` to point at a different
deployment.

**Offline intelligence benchmark:**

```bash
cd apps/api
.venv\Scripts\python.exe -m scripts.benchmark_intelligence
```

See [`IMPLEMENTATION_REPORT.md`](file:///d:/techfiesta/IMPLEMENTATION_REPORT.md) for the latest
recorded pass/skip counts, the full final report and benchmark figures.

---

## 11. Navigation & access control

- **Role-based route guards:** the workspace shell
  ([`app-shell.tsx`](file:///d:/techfiesta/apps/web/components/app-shell.tsx)) enforces which roles may
  open which route prefixes. `/faculty` and `/status` are faculty/admin only; `/student` is
  student-only; unlisted routes such as `/account` are open to any authenticated user. Typing an
  out-of-role URL (e.g. a student opening `/faculty`) redirects to the caller's own home
  (`/student` or `/faculty`).
- **Backend authorization** is the source of truth: every submission-scoped route calls
  `ensure_submission_access(user, submission)` (privileged users or the owning student) and mutating
  assessment/evidence routes use `require_roles(...)`. Students only ever receive **published**
  assessments and cannot submit to a draft (`403 ASSESSMENT_NOT_PUBLISHED`).
- **Global search** (top bar) queries the assessments and submissions the signed-in user can already
  see and links straight to the relevant result; the **notifications** panel derives its items from
  real submission state (pending reviews, proctoring flags, released results). Neither is decorative.

---

## 12. Project conventions

- **Hard constraints:** rubric weights must total exactly 100%; student submissions are limited to
  100 KB `.py` files; AI Viva is limited to 5 grounded questions with a single-follow-up rule;
  optional AI must never block the assessment workflow.
- **Light theme only** (derived from the design reference) — avoid dark-mode utilities on light backgrounds.
- **Provider diagnostics** are never shown to students; they are mapped to clean status codes.
- **Change log:** record every task's changes in [`IMPLEMENTATION_REPORT.md`](file:///d:/techfiesta/IMPLEMENTATION_REPORT.md).
