import json
from typing import Any, Dict, List, Literal, Optional, Tuple
from pydantic import BaseModel, Field
from app.services.ast_analyzer import format_numbered_code
from app.services.context_reducer import relevant_code_context
from app.services.llm_service import llm
from app.services.prompt_loader import load_prompt_template, render_prompt


class GeneratedTestCase(BaseModel):
    name: str
    description: str
    test_code: str


class PracticalGenerationOutput(BaseModel):
    task_description: str = Field(..., min_length=10)
    task_type: Literal["modification", "debugging"] = "modification"
    starter_code: str
    reference_solution: str
    test_cases: List[GeneratedTestCase] = Field(..., min_length=1)


# Fed back into the model when its first attempt at test cases does not hold for its own
# reference solution. Generated tests are frequently non-self-contained (they reference
# undefined fixtures, or assert a return value from a function that only prints), which makes
# correct submissions fail. This requests deterministic, self-contained assertions.
VALIDATION_RETRY_INSTRUCTIONS = (
    "Your previous `test_cases` did NOT pass against your own `reference_solution` when executed. "
    "Rewrite the task so every test is fully self-contained and deterministic:\n"
    "- Construct every fixture (objects, trees, lists, inputs) INSIDE `test_code` itself. Never "
    "reference a variable that is not defined in the code above it.\n"
    "- Do NOT redefine any class or function that `reference_solution` already defines, and do not "
    "invent helpers. Only call what `reference_solution` actually provides.\n"
    "- If a function PRINTS its result instead of returning it, capture the output with "
    "`import io, contextlib; buf = io.StringIO()` and `with contextlib.redirect_stdout(buf): ...`, "
    "then assert on `buf.getvalue()`. Do NOT compare the return value of a print-only function "
    "against an expected string.\n"
    "- Never compare against a multi-line string literal. Compare token lists instead, e.g. "
    "`assert buf.getvalue().split() == ['Inorder', 'Traversal:', '10', '20']`.\n"
    "- Keep assertions deterministic: no randomness, network, files, or user input.\n"
    "The `reference_solution` MUST pass every one of your `test_cases`."
)


async def generate_practical_task(
    source_code: str,
    ast_summary: Dict[str, Any],
    demo_sample_key: Optional[str] = None,
    extra_instructions: str = "",
    cloud_consent: bool = False,
) -> Tuple[Dict[str, Any], str]:
    prompt = load_prompt_template("practical_generation", "v1")
    user_prompt = render_prompt(
        prompt["user_template"],
        ast_summary=json.dumps(ast_summary, indent=2),
        numbered_code=relevant_code_context(source_code, ast_summary),
    )
    if extra_instructions:
        user_prompt = f"{user_prompt}\n\n### Correction Requirements\n{extra_instructions}"

    result, llm_source = await llm.generate_json(
        system_prompt=prompt["system"],
        user_prompt=user_prompt,
        response_schema=PracticalGenerationOutput,
        demo_sample_key=demo_sample_key,
        cache_task_key="practical_generation",
        task_type="practical_generation",
        complexity="complex",
        sensitive_data=True,
        cloud_consent=cloud_consent,
    )

    return result, llm_source
