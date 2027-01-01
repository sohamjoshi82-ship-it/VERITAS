# Live cloud provider smoke and benchmark result

This report records the explicitly requested live checks. It contains no API keys, request contents, or student data. Dataset prompts use synthetic examples only.

## Provider checks

| Provider / model | Check | Result |
| --- | --- | --- |
| Groq / `openai/gpt-oss-20b` | Authenticated health plus a minimal JSON completion | Smoke test passed. |
| OpenRouter / `z-ai/glm-5.3:free` | Authenticated health plus a minimal JSON completion | Health check passed; completion returned HTTP 429 rate limit. No generated answer was available. |

OpenRouter documents request caps for free model variants; the 429 can reflect account/model request limits or upstream capacity. See [OpenRouter rate limits](https://openrouter.ai/docs/api_reference/limits). The smoke result does not establish a bad key because the authenticated model-list health check passed.

## Ten-case Groq benchmark

- Cases: 10 synthetic programming examples with pending faculty review.
- Groq direct attempts: 10; 2 returned HTTP 400 (`bad_request`), followed by 8 rate-limit failures.
- Valid Groq structured responses: 0/10.
- Hybrid results: deterministic fallback was used for all 10 cases.
- Faculty-reviewed ratings: none.
- Usage tokens and estimated costs: unavailable in provider responses/configuration.

This run cannot establish Groq question accuracy or compare it with OpenRouter. The hybrid heuristic values in `groq-benchmark.json` describe deterministic fallback output, not model output. The 400 request error details were deliberately not persisted because raw provider error bodies can contain sensitive request material. Follow-up runs now stop sending more requests to a provider after its first 429 and record only safe status/code and retry-after metadata.

## What to do next

Check the Groq account/model access and current request/token limits, and check OpenRouter key/model free-tier limits or capacity. Then approve a small retry (one case per provider) before spending more requests on the full benchmark. A faculty reviewer should rate generated questions using `faculty_rating_template.json` before drawing an accuracy conclusion.
