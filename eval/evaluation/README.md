# VERITAS intelligence evaluation harness

Dataset v2 contains ten clearly labelled synthetic programming examples. Each includes a weighted faculty rubric, objectives, expected concepts/evidence, acceptable question examples, edge cases and an empty independent-rating slot. These cases are **pending faculty review**; no approval or student-data provenance is implied.

The harness compares Ollama, configured primary cloud, configured secondary cloud, hybrid routing and deterministic baseline on the same prompt and cases. Cloud calls are off unless `--allow-cloud` is supplied. It measures latency, schema/source checks, duplicate questions, provider failures/timeouts, fallback, token usage when returned, and an estimated cost only when token usage plus dated prices are configured. Relevance and rubric alignment computed by code are heuristics. Faculty ratings remain the quality authority.

## Run from the project root

```powershell
.venv\Scripts\python.exe eval/evaluation/run_intelligence_eval.py --max-cases 1 --runs 1
```

After provider credentials are configured, explicitly allow the synthetic examples to be sent to cloud providers:

```powershell
.venv\Scripts\python.exe eval/evaluation/run_intelligence_eval.py --allow-cloud --runs 2 --output eval/evaluation/benchmark-results.json
```

Use `--runs 20` or more to receive aggregate P95 latency. Free provider accounts can impose strict request/day caps, so check provider limits before choosing the run count. `--timeout`, `--retries`, `--concurrency`, and `--max-cases` are also configurable.

## Provider selection

If `LLM_LOCAL_ENABLED=true`, the local evaluation defaults to the configured Ollama model and local URL. Override it with `EVAL_LOCAL_PROVIDER`, `EVAL_LOCAL_BASE_URL`, and `EVAL_LOCAL_MODEL` if needed.

Primary cloud defaults to the app's `LLM_PROVIDER`, `LLM_MODEL`, `LLM_API_KEY`, and `LLM_BASE_URL`. Optional overrides are `EVAL_PRIMARY_PROVIDER`, `EVAL_PRIMARY_MODEL`, `EVAL_PRIMARY_API_KEY`, and `EVAL_PRIMARY_BASE_URL`. Secondary cloud defaults to `LLM_SECONDARY_*`; equivalent `EVAL_SECONDARY_*` overrides are supported. Providers include Groq, OpenRouter, OpenAI-compatible, Gemini, and Ollama where applicable.

The hybrid benchmark task is complex viva generation: it tries the eligible primary and secondary cloud providers in order, applying the same schema and source validator, then uses the deterministic baseline. It deliberately does not substitute the small local model for a complex task.

## Faculty ratings

For every evaluated question, a reviewer should independently score relevance, technical correctness, submission grounding, rubric alignment and difficulty appropriateness from 1 to 5. Copy [`faculty_rating_template.json`](faculty_rating_template.json) per reviewer/provider/run. Do not merge reviewers before storing their individual scores. Use [`benchmark_report_template.md`](benchmark_report_template.md) for the report. Compare faculty scores separately from deterministic and heuristic measurements. Do not make a statistically meaningful accuracy claim from this small synthetic dataset.

## Cost and privacy

Providers may return input/output token usage; unsupported usage is `null`/unavailable. Configure optional dated rates with `LLM_INPUT_USD_PER_MILLION_TOKENS`, `LLM_OUTPUT_USD_PER_MILLION_TOKENS`, `LLM_PRICING_SOURCE`, `LLM_PRICING_AS_OF` and matching `LLM_SECONDARY_*` variables. Evaluator overrides use `EVAL_PRIMARY_*` and `EVAL_SECONDARY_*` equivalents. Blank pricing remains unavailable; estimates are not billed totals.

The dataset contains no student data. Never add personal student submissions unless the institution approves a privacy policy, consent and retention process. Provider keys are not included in result files.
