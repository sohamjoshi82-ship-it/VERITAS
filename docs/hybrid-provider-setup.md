# VERITAS provider configuration and integration

The API uses the existing `LLM_PROVIDER`, `LLM_MODEL`, and `LLM_BASE_URL` values for the primary provider, `LLM_SECONDARY_*` for failover, and `LLM_LOCAL_*` for Ollama. Keys are read by FastAPI only. Do not add them to `NEXT_PUBLIC_*` variables.

## Provider defaults

- **Groq primary:** `openai/gpt-oss-20b`, selected as a coding/reasoning model with JSON output support. Model identifiers are configurable. Confirm account access and current availability on [Groq's supported-model page](https://console.groq.com/docs/models) and [GPT-OSS 20B model page](https://console.groq.com/docs/model/openai/gpt-oss-20b).
- **OpenRouter secondary:** `z-ai/glm-5.3:free` at `https://openrouter.ai/api/v1`. It is OpenAI-compatible and documents structured output support. Free variants have provider/account rate limits; see [the model page](https://openrouter.ai/z-ai/glm-5.3-20260816%3Afree) and [rate-limit documentation](https://openrouter.ai/docs/api_reference/limits).
- **Local Ollama:** `qwen3:1.7b`. In Compose, the API container uses `http://host.docker.internal:11434`; when running FastAPI directly on Windows, set `LLM_LOCAL_BASE_URL=http://127.0.0.1:11434`. The Ollama server is not published by VERITAS.

The Groq and OpenRouter model IDs are defaults, not promises of account entitlement or uptime. Change IDs in `.env` without source edits when provider catalogs change.

## Add credentials to the existing root `.env`

The root `.env` already exists. Edit it in place in PowerShell:

```powershell
notepad .env
```

Set these provider entries (keep the key values private):

```env
LLM_DEPLOYMENT_MODE=auto
LLM_PROVIDER=groq
LLM_API_KEY=PASTE_YOUR_GROQ_KEY_HERE
LLM_MODEL=openai/gpt-oss-20b
LLM_BASE_URL=https://api.groq.com/openai/v1
LLM_TIMEOUT_SECONDS=30

LLM_SECONDARY_PROVIDER=openrouter
LLM_SECONDARY_API_KEY=PASTE_YOUR_OPENROUTER_KEY_HERE
LLM_SECONDARY_MODEL=z-ai/glm-5.3:free
LLM_SECONDARY_BASE_URL=https://openrouter.ai/api/v1
LLM_SECONDARY_TIMEOUT_SECONDS=30

LLM_LOCAL_ENABLED=true
LLM_LOCAL_BASE_URL=http://host.docker.internal:11434
LLM_LOCAL_MODEL=qwen3:1.7b
LLM_LOCAL_TIMEOUT_SECONDS=12
LLM_LOCAL_MAX_CONCURRENCY=1
```

Do not replace unrelated existing settings. `.env.example` contains blank key placeholders only. `.gitignore` ignores `.env` and other `.env.*` files while allowing `.env.example`.

Cloud keys by themselves do not authorize sending student submissions to cloud models. Keep `LLM_CLOUD_STUDENT_DATA_ALLOWED=false` unless the institution permits it; when enabled, each relevant submission still needs recorded student consent. Synthetic fixtures in the evaluation dataset are explicitly labelled as pending faculty review and contain no student data.

## Start local services

```powershell
ollama pull qwen3:1.7b
docker compose up -d --build
Invoke-RestMethod http://localhost:8000/health | ConvertTo-Json -Depth 8
```

For API access from outside this Compose project, explicitly configure an HTTPS inference URL and an API key. Do not port-forward an unauthenticated Ollama listener to the public internet.

## Provider smoke tests

Automated live provider tests are opt-in and use only a tiny non-sensitive JSON prompt. They are not included in the routine suite and must not be run until the keys are present.

```powershell
$env:RUN_LLM_INTEGRATION_TESTS = "true"
.venv\Scripts\python.exe -m pytest apps/api/tests/test_provider_integration.py::test_primary_provider_integration_smoke -q
.venv\Scripts\python.exe -m pytest apps/api/tests/test_provider_integration.py::test_secondary_provider_integration_smoke -q
.venv\Scripts\python.exe -m pytest apps/api/tests/test_provider_integration.py::test_local_ollama_integration_smoke -q
Remove-Item Env:RUN_LLM_INTEGRATION_TESTS
```

The primary test uses `LLM_PROVIDER`; set it to `groq` for Groq. The secondary test uses `LLM_SECONDARY_*`. The local test uses `LLM_LOCAL_*`. The test reports only success/failure and never prints credentials.

## Benchmark run

The evaluator uses the same approved/synthetic code and question-generation prompt for each configured provider. Calls to cloud providers require an explicit `--allow-cloud` flag. Start with a small run to check credentials and quotas, then run the full set:

```powershell
.venv\Scripts\python.exe eval/evaluation/run_intelligence_eval.py --max-cases 1 --runs 1
.venv\Scripts\python.exe eval/evaluation/run_intelligence_eval.py --allow-cloud --runs 2 --output eval/evaluation/benchmark-results.json
```

Set `--runs 20` or higher for a P95 latency sample in aggregate summaries; account limits may make that unsuitable for free endpoints. The report compares local, configured primary, configured secondary, and the hybrid chain. For this complex viva task, hybrid tries eligible cloud providers in order and then the deterministic baseline; local Ollama is intentionally not substituted for a complex task. Reports distinguish schema/source checks and heuristic metrics from faculty ratings. Use `faculty_rating_template.json` and `benchmark_report_template.md` for independent faculty review.

The evaluator accepts optional, role-specific pricing variables such as `EVAL_PRIMARY_INPUT_USD_PER_MILLION_TOKENS`, `EVAL_PRIMARY_OUTPUT_USD_PER_MILLION_TOKENS`, `EVAL_PRIMARY_PRICING_SOURCE`, and `EVAL_PRIMARY_PRICING_AS_OF` (same names with `SECONDARY`). App metrics can use corresponding `LLM_*` and `LLM_SECONDARY_*` variables. Leave rates blank unless you have checked the provider's current price page and record its source/date. Estimates are not billed totals; missing provider token usage leaves cost unavailable.

## Offline/local-only use

No cloud key is required for deterministic checks, sandbox execution, or local Ollama. For a local-only policy set `LLM_DEPLOYMENT_MODE=local`, `LLM_PROVIDER=ollama`, `LLM_MODEL=qwen3:1.7b`, and `LLM_BASE_URL=http://host.docker.internal:11434/v1` in Compose. Lightweight tasks may use Ollama; complex tasks use deterministic fallback if no eligible cloud provider is configured.
