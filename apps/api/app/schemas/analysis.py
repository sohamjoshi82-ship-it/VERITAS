from typing import Any, Dict, List, Optional
from pydantic import BaseModel, Field


class ASTFunction(BaseModel):
    name: str
    start_line: int
    end_line: int
    parameters: List[str] = Field(default_factory=list)


class ASTClass(BaseModel):
    name: str
    start_line: int
    end_line: int
    methods: List[str] = Field(default_factory=list)


class ASTLoop(BaseModel):
    type: str  # "for" | "while"
    start_line: int
    end_line: int


class ASTConditional(BaseModel):
    start_line: int
    end_line: int
    has_else: bool = False


class ASTCall(BaseModel):
    name: str
    line: int


class ASTReturn(BaseModel):
    line: int


class ASTVariable(BaseModel):
    name: str
    line: int
    scope: str = "local"  # "global" | "local" | "parameter"


class ASTComprehension(BaseModel):
    kind: str  # "list" | "dict" | "set" | "generator"
    start_line: int
    end_line: int


class ASTTryBlock(BaseModel):
    start_line: int
    end_line: int
    handlers: List[str] = Field(default_factory=list)


class ASTCallEdge(BaseModel):
    caller: str
    callee: str
    line: int


class ASTEdgeCase(BaseModel):
    kind: str
    line: int
    detail: str = ""


class ASTSummary(BaseModel):
    valid_syntax: bool = True
    syntax_error: Optional[str] = None
    line_count: int = 0
    functions: List[ASTFunction] = Field(default_factory=list)
    classes: List[ASTClass] = Field(default_factory=list)
    imports: List[str] = Field(default_factory=list)
    loops: List[ASTLoop] = Field(default_factory=list)
    conditionals: List[ASTConditional] = Field(default_factory=list)
    calls: List[ASTCall] = Field(default_factory=list)
    returns: List[ASTReturn] = Field(default_factory=list)
    concepts: List[str] = Field(default_factory=list)
    # Phase 2 — deeper structural extraction for the rule-based intelligence engine.
    variables: List[ASTVariable] = Field(default_factory=list)
    comprehensions: List[ASTComprehension] = Field(default_factory=list)
    try_blocks: List[ASTTryBlock] = Field(default_factory=list)
    call_edges: List[ASTCallEdge] = Field(default_factory=list)
    edge_cases: List[ASTEdgeCase] = Field(default_factory=list)
    recursive_functions: List[str] = Field(default_factory=list)
    globals: List[str] = Field(default_factory=list)
    nested_loop_depth: int = 0
    max_nesting_depth: int = 0
    complexity_score: float = 0.0


class AnalysisResponse(BaseModel):
    submission_id: str
    analysis_status: str
    ast_summary: ASTSummary
    ai_summary: Optional[str] = None
    identified_concepts: List[Dict[str, Any]] = Field(default_factory=list)
    llm_source: str = "live"  # "live" | "demo_cache" | "ast_only"
