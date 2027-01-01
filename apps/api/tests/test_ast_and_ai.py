import pytest
from pydantic import BaseModel
from app.core.errors import VeritasError
from app.services.ast_analyzer import analyze_python_code
from app.services.llm_service import LLMService, LLMServiceError, _extract_json_object
from app.services.viva_service import (
    GeneratedQuestion,
    GeneratedSourcePointer,
    validate_questions_against_ast,
)


def test_ast_extraction_valid_python():
    code = '''
import math

class Calculator:
    def add(self, a, b):
        return a + b

def factorial(n):
    if n <= 1:
        return 1
    result = 1
    for i in range(2, n + 1):
        result *= i
    return result
'''
    summary = analyze_python_code(code)
    assert summary.valid_syntax is True
    assert summary.syntax_error is None
    assert "math" in summary.imports
    assert any(c.name == "Calculator" and "add" in c.methods for c in summary.classes)
    assert any(f.name == "factorial" and f.parameters == ["n"] for f in summary.functions)
    assert len(summary.loops) == 1
    assert summary.loops[0].type == "for"
    assert len(summary.conditionals) == 1
    assert len(summary.returns) == 3


def test_ast_extraction_invalid_syntax():
    bad_code = "def broken(x:\n    return x +"
    summary = analyze_python_code(bad_code)
    assert summary.valid_syntax is False
    assert summary.syntax_error is not None
    assert "SyntaxError" in summary.syntax_error


def test_extract_json_object_from_markdown_fence():
    raw = '```json\n{"key": "value", "count": 2}\n```'
    parsed = _extract_json_object(raw)
    assert parsed == {"key": "value", "count": 2}


def test_question_validation_rejects_missing_or_invalid_source_pointer():
    ast_summary = {"functions": [{"name": "solve", "start_line": 1, "end_line": 5}], "classes": []}
    bad_q = [
        GeneratedQuestion(
            question_text="Explain nonexistent_fn",
            question_type="explain_implementation",
            source_pointer=GeneratedSourcePointer(function_name="nonexistent_fn", start_line=1, end_line=3),
            related_concept="Recursion",
            difficulty="intermediate",
        )
        for _ in range(5)
    ]
    with pytest.raises(VeritasError) as exc_info:
        validate_questions_against_ast(bad_q, ast_summary, total_lines=10)
    assert exc_info.value.code == "INVALID_SOURCE_POINTER"


def test_question_validation_rejects_out_of_bounds_lines():
    ast_summary = {"functions": [{"name": "solve", "start_line": 1, "end_line": 5}], "classes": []}
    bad_q = [
        GeneratedQuestion(
            question_text="Explain lines 1-99",
            question_type="explain_implementation",
            source_pointer=GeneratedSourcePointer(function_name="solve", start_line=1, end_line=99),
            related_concept="Loops",
            difficulty="foundational",
        )
        for _ in range(5)
    ]
    with pytest.raises(VeritasError) as exc_info:
        validate_questions_against_ast(bad_q, ast_summary, total_lines=5)
    assert exc_info.value.code == "INVALID_SOURCE_POINTER"


@pytest.mark.asyncio
async def test_llm_cached_demo_response_when_no_api_key(monkeypatch):
    monkeypatch.setenv("LLM_API_KEY", "")
    from app.core.config import get_settings
    get_settings.cache_clear()

    svc = LLMService()
    data, source = await svc.generate_json(
        system_prompt="sys",
        user_prompt="usr",
        demo_sample_key="sample_a",
        cache_task_key="concept_extraction",
    )
    assert source == "demo_cache"
    assert "artifact_summary" in data
    assert len(data["concepts"]) > 0
    get_settings.cache_clear()


@pytest.mark.asyncio
async def test_llm_api_failure_without_cache_raises_error(monkeypatch):
    monkeypatch.setenv("LLM_API_KEY", "")
    from app.core.config import get_settings
    get_settings.cache_clear()

    svc = LLMService()
    with pytest.raises(LLMServiceError):
        await svc.generate_json(system_prompt="sys", user_prompt="usr")
    get_settings.cache_clear()
