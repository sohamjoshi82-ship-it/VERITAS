# VERITAS hybrid intelligence

VERITAS runs deterministic assessment logic first. Optional model calls are
task-routed and cannot replace AST findings, sandbox verdicts, rubric statuses,
or evidence aggregation. A model response is usable only after schema and
task-specific grounding checks pass.

## Routing

| Task | Default complexity | Route |
| --- | --- | --- |
| Python AST and static analysis | deterministic | Local Python parser and rules |
| Rubric evaluation and evidence verification | deterministic | Rule engine and stored evidence |
| Concept extraction | simple | Ollama, then eligible primary/secondary cloud |
| Viva question generation | complex | Primary cloud, then configured secondary cloud |
| Adaptive viva follow-up | complex | Primary cloud, then configured secondary cloud |
| Practical task draft | complex | Primary cloud, then configured secondary cloud; reference execution is checked in the sandbox |
| Evidence-summary draft | complex | Primary cloud, then configured secondary cloud; deterministic criterion evidence remains authoritative |

Routes can be overridden using the LLM_TASK_ROUTES_JSON setting, for example:
{"concept_extraction":{"simple":["local","primary","secondary"]}}

The router selects one provider at a time. It does not fan requests out to
multiple models. Invalid schema or grounding results move to the next configured
provider using the same output contract.

## Privacy

Hosted processing of student source, explanations, viva answers, and evidence
context is disabled unless both conditions are true:

1. LLM_CLOUD_STUDENT_DATA_ALLOWED=true is set by the institution.
2. The student checks the hosted-AI consent box when submitting code.

If either condition is false, only local inference may be selected; otherwise
the feature uses its deterministic result or reports that a task draft is
unavailable. Sensitive request bodies are not stored in the response cache or
observability metrics. Duplicate in-flight requests are coalesced by a hash of
the complete request and are removed when they finish.

## Deployment

- **DEMO/LOCAL:** Set LLM_DEPLOYMENT_MODE=local. Lightweight tasks use
  configured Ollama; complex tasks degrade to deterministic behavior unless an
  explicit task route and allowed/consented cloud fallback are configured.
- **ONLINE:** Set LLM_DEPLOYMENT_MODE=online and configure LLM_PROVIDER and
  optional LLM_SECONDARY_* values. Complex tasks use the primary cloud
  provider, then the secondary. Small tasks use Ollama when its configured
  model passes a cached local health check and otherwise can use eligible cloud.
- **AUTO:** Uses the default task route while checking the local model before
  sending a lightweight task there.

By default, Ollama is addressed from the API container at
http://host.docker.internal:11434/v1. The API does not publish or proxy
Ollama's port. A remote inference endpoint must use HTTPS and a configured
LLM_LOCAL_API_KEY; never expose a raw Ollama server to the public internet.
Timeouts, concurrency, retries, circuit-breaker duration, and context limit are
configurable in .env.example.

## Observability and evaluation

The admin System Status screen shows provider/model names, local availability,
task-level attempts and average latency, failures, retries, fallback counts,
cache-hit rate, and validation failures. It excludes prompts, source code,
answers, credentials, and raw provider errors.

Run the synthetic evaluation harness from apps/api:
python ../../eval/evaluation/run_intelligence_eval.py

Cloud evaluation calls are disabled unless explicitly enabled with --allow-cloud.
The harness reports schema validity, AST/source grounding, heuristic relevance,
latency, failure recovery, and cost only if the provider returns authoritative
cost data. A successful request or green test suite is not evidence that model
accuracy improved; compare reviewed results before making that claim.
