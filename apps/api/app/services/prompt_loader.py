import json
from pathlib import Path
from typing import Any, Dict
from app.core.config import get_settings


def load_prompt_template(name: str, version: str = "v1") -> Dict[str, Any]:
    settings = get_settings()
    path = Path(settings.PROMPTS_DIR) / name / f"{version}.json"
    if not path.exists():
        raise FileNotFoundError(f"Prompt template not found: {path}")
    with path.open("r", encoding="utf-8") as f:
        return json.load(f)


def render_prompt(template: str, **variables: str) -> str:
    """Safely substitute {key} placeholders without interpreting JSON braces."""
    rendered = template
    for key, value in variables.items():
        rendered = rendered.replace(f"{{{key}}}", str(value))
    return rendered
