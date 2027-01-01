"""Static Python analysis built on the standard-library `ast` module.

This module is the deterministic foundation of the VERITAS intelligence engine.
It never executes submitted code — it only parses and inspects the syntax tree.
Every downstream rule-based question is grounded in the structures extracted here.
"""

import ast
from typing import Any, Dict, List, Optional, Tuple

from app.schemas.analysis import (
    ASTCall,
    ASTCallEdge,
    ASTClass,
    ASTComprehension,
    ASTConditional,
    ASTEdgeCase,
    ASTFunction,
    ASTLoop,
    ASTReturn,
    ASTSummary,
    ASTTryBlock,
    ASTVariable,
)

_LOOP_NODES = (ast.For, ast.AsyncFor, ast.While)
_FUNC_NODES = (ast.FunctionDef, ast.AsyncFunctionDef)
_CONTROL_NODES = _LOOP_NODES + (ast.If, ast.Try, ast.With, ast.AsyncWith)
if hasattr(ast, "Match"):  # Python 3.10+
    _CONTROL_NODES = _CONTROL_NODES + (ast.Match,)

_COMPREHENSION_KINDS = {
    ast.ListComp: "list",
    ast.DictComp: "dict",
    ast.SetComp: "set",
    ast.GeneratorExp: "generator",
}


def _end_line(node: ast.AST) -> int:
    return getattr(node, "end_lineno", None) or getattr(node, "lineno", 1) or 1


def _call_name(node: ast.Call) -> str:
    func = node.func
    if isinstance(func, ast.Name):
        return func.id
    if isinstance(func, ast.Attribute):
        parts: List[str] = []
        curr: Any = func
        while isinstance(curr, ast.Attribute):
            parts.append(curr.attr)
            curr = curr.value
        if isinstance(curr, ast.Name):
            parts.append(curr.id)
        return ".".join(reversed(parts))
    return "<expr>"


def _build_parent_map(tree: ast.AST) -> Dict[ast.AST, ast.AST]:
    parents: Dict[ast.AST, ast.AST] = {}
    for parent in ast.walk(tree):
        for child in ast.iter_child_nodes(parent):
            parents[child] = parent
    return parents


def _scope_of(node: ast.AST, parents: Dict[ast.AST, ast.AST]) -> str:
    """Return "local" if the node is nested inside a function, else "global"."""
    curr: Optional[ast.AST] = parents.get(node)
    while curr is not None:
        if isinstance(curr, _FUNC_NODES):
            return "local"
        curr = parents.get(curr)
    return "global"


def _assign_target_names(node: ast.AST) -> List[str]:
    targets: List[ast.AST] = []
    if isinstance(node, ast.Assign):
        targets = list(node.targets)
    elif isinstance(node, ast.AugAssign):
        targets = [node.target]
    elif isinstance(node, ast.AnnAssign):
        targets = [node.target] if node.target is not None else []
    names: List[str] = []
    for target in targets:
        if isinstance(target, ast.Name):
            names.append(target.id)
        elif isinstance(target, (ast.Tuple, ast.List)):
            for elt in target.elts:
                if isinstance(elt, ast.Name):
                    names.append(elt.id)
    return names


def _nesting_depth(node: ast.AST, counted: Tuple[type, ...]) -> int:
    """Maximum depth of nested `counted` constructs below (and including) node."""
    best = 0
    for child in ast.iter_child_nodes(node):
        depth = _nesting_depth(child, counted)
        if isinstance(child, counted):
            depth += 1
        if depth > best:
            best = depth
    return best


def _extract_variables(
    tree: ast.AST, parents: Dict[ast.AST, ast.AST]
) -> Tuple[List[ASTVariable], List[str]]:
    variables: List[ASTVariable] = []
    seen: set = set()

    def _add(name: str, line: int, scope: str) -> None:
        key = (name, scope)
        if key in seen or not name:
            return
        seen.add(key)
        variables.append(ASTVariable(name=name, line=line, scope=scope))

    for node in ast.walk(tree):
        if isinstance(node, _FUNC_NODES):
            for arg in node.args.args:
                _add(arg.arg, node.lineno, "parameter")
        elif isinstance(node, (ast.Assign, ast.AugAssign, ast.AnnAssign)):
            scope = _scope_of(node, parents)
            for name in _assign_target_names(node):
                _add(name, getattr(node, "lineno", 1), scope)

    variables.sort(key=lambda v: (v.line, v.name))
    globals_ = [v.name for v in variables if v.scope == "global"]
    return variables, globals_


def _extract_call_edges(tree: ast.AST) -> Tuple[List[ASTCallEdge], List[str]]:
    edges: List[ASTCallEdge] = []
    recursive: List[str] = []
    for node in ast.walk(tree):
        if isinstance(node, _FUNC_NODES):
            for child in ast.walk(node):
                if isinstance(child, ast.Call):
                    callee = _call_name(child)
                    edges.append(
                        ASTCallEdge(caller=node.name, callee=callee, line=child.lineno)
                    )
                    if callee == node.name and node.name not in recursive:
                        recursive.append(node.name)
    edges.sort(key=lambda e: (e.line, e.caller, e.callee))
    return edges, recursive


def _extract_edge_cases(tree: ast.AST) -> List[ASTEdgeCase]:
    """Heuristic detection of code positions likely to hide edge-case behaviour."""
    found: List[ASTEdgeCase] = []
    seen: set = set()

    def _add(kind: str, line: int, detail: str = "") -> None:
        key = (kind, line)
        if key in seen:
            return
        seen.add(key)
        found.append(ASTEdgeCase(kind=kind, line=line, detail=detail))

    for node in ast.walk(tree):
        line = getattr(node, "lineno", 1)
        if isinstance(node, ast.Compare):
            for comp in node.comparators:
                if isinstance(comp, ast.Constant) and comp.value == 0:
                    _add("zero-comparison", line, "comparison against 0")
        if isinstance(node, ast.Call) and _call_name(node) == "len":
            _add("length-check", line, "len() used — length/empty guard")
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute):
            if node.func.attr == "get" and len(node.args) >= 2:
                _add("default-lookup", line, ".get(key, default) defensive lookup")
        if isinstance(node, ast.BinOp):
            if isinstance(node.op, ast.Div):
                _add("division", line, "true division — divide-by-zero risk")
            elif isinstance(node, ast.FloorDiv):
                _add("floor-division", line, "floor division used for midpoint/index math")
            elif isinstance(node, ast.Mod):
                _add("modulo", line, "modulo arithmetic")
        if isinstance(node, ast.Subscript):
            _add("index-access", line, "sequence indexing — bounds risk")
        if isinstance(node, ast.Constant) and isinstance(node.value, float):
            if node.value == float("inf"):
                _add("infinity-sentinel", line, "float('inf') sentinel")
            elif node.value == float("-inf"):
                _add("infinity-sentinel", line, "float('-inf') sentinel")
    found.sort(key=lambda e: (e.line, e.kind))
    return found


def _detect_heuristic_concepts(
    functions: List[ASTFunction],
    classes: List[ASTClass],
    loops: List[ASTLoop],
    conditionals: List[ASTConditional],
    imports: List[str],
    recursive_functions: List[str],
    comprehensions: List[ASTComprehension],
    try_blocks: List[ASTTryBlock],
    tree: ast.AST,
) -> List[str]:
    concepts: List[str] = []
    fn_names = {f.name for f in functions}

    if recursive_functions:
        concepts.append("Recursion")
    if classes:
        concepts.append("Object-Oriented Programming")
    if loops:
        concepts.append("Iteration / Loops")
    if len(loops) >= 2:
        for node in ast.walk(tree):
            if isinstance(node, _LOOP_NODES):
                for child in ast.walk(node):
                    if child is not node and isinstance(child, _LOOP_NODES):
                        if "Nested Loops" not in concepts:
                            concepts.append("Nested Loops")
                        break
    if conditionals:
        concepts.append("Conditional Branching")
    if try_blocks or any(isinstance(n, ast.ExceptHandler) for n in ast.walk(tree)):
        concepts.append("Exception Handling")
    if comprehensions:
        concepts.append("Comprehensions")
    if imports:
        concepts.append("External / Stdlib Modules")
    if fn_names:
        concepts.append("Modular Functions")

    return concepts


def _complexity_score(
    functions: List[ASTFunction],
    loops: List[ASTLoop],
    conditionals: List[ASTConditional],
    recursive_functions: List[str],
    comprehensions: List[ASTComprehension],
    try_blocks: List[ASTTryBlock],
    max_nesting_depth: int,
) -> float:
    """A transparent, deterministic structural-complexity indicator (not a metric of quality)."""
    score = 1.0
    score += 0.35 * len(conditionals)
    score += 0.40 * len(loops)
    score += 0.50 * len(comprehensions)
    score += 0.50 * len(try_blocks)
    score += 1.00 * len(recursive_functions)
    score += 1.25 * len(functions)
    score += 0.30 * max_nesting_depth
    return round(min(score, 12.0), 2)


def analyze_python_code(source_code: str) -> ASTSummary:
    """
    Statically analyze Python source code using Python's built-in `ast` module.
    Never executes any code. Handles invalid syntax gracefully.
    """
    lines = source_code.splitlines()
    line_count = len(lines)

    try:
        tree = ast.parse(source_code)
    except SyntaxError as exc:
        err_msg = f"SyntaxError at line {exc.lineno}, col {exc.offset}: {exc.msg}"
        return ASTSummary(
            valid_syntax=False,
            syntax_error=err_msg,
            line_count=line_count,
        )

    functions: List[ASTFunction] = []
    classes: List[ASTClass] = []
    imports: List[str] = []
    loops: List[ASTLoop] = []
    conditionals: List[ASTConditional] = []
    calls: List[ASTCall] = []
    returns: List[ASTReturn] = []
    comprehensions: List[ASTComprehension] = []
    try_blocks: List[ASTTryBlock] = []

    for node in ast.walk(tree):
        if isinstance(node, _FUNC_NODES):
            params = [arg.arg for arg in node.args.args]
            if node.args.vararg:
                params.append(f"*{node.args.vararg.arg}")
            if node.args.kwarg:
                params.append(f"**{node.args.kwarg.arg}")
            functions.append(
                ASTFunction(
                    name=node.name,
                    start_line=node.lineno,
                    end_line=_end_line(node),
                    parameters=params,
                )
            )
        elif isinstance(node, ast.ClassDef):
            methods = [n.name for n in node.body if isinstance(n, _FUNC_NODES)]
            classes.append(
                ASTClass(
                    name=node.name,
                    start_line=node.lineno,
                    end_line=_end_line(node),
                    methods=methods,
                )
            )
        elif isinstance(node, ast.Import):
            for alias in node.names:
                if alias.name not in imports:
                    imports.append(alias.name)
        elif isinstance(node, ast.ImportFrom):
            mod = node.module or ""
            for alias in node.names:
                full = f"{mod}.{alias.name}" if mod else alias.name
                if full not in imports:
                    imports.append(full)
        elif isinstance(node, _LOOP_NODES):
            loops.append(
                ASTLoop(
                    type="for" if isinstance(node, (ast.For, ast.AsyncFor)) else "while",
                    start_line=node.lineno,
                    end_line=_end_line(node),
                )
            )
        elif isinstance(node, ast.If):
            conditionals.append(
                ASTConditional(
                    start_line=node.lineno,
                    end_line=_end_line(node),
                    has_else=len(node.orelse) > 0,
                )
            )
        elif isinstance(node, ast.Call):
            calls.append(ASTCall(name=_call_name(node), line=node.lineno))
        elif isinstance(node, ast.Return):
            returns.append(ASTReturn(line=node.lineno))
        elif isinstance(node, ast.Try):
            handlers = []
            for h in node.handlers:
                if h.type is None:
                    handlers.append("bare")
                else:
                    handlers.append(ast.unparse(h.type))
            try_blocks.append(
                ASTTryBlock(
                    start_line=node.lineno,
                    end_line=_end_line(node),
                    handlers=handlers,
                )
            )
        else:
            kind = _COMPREHENSION_KINDS.get(type(node))
            if kind:
                comprehensions.append(
                    ASTComprehension(
                        kind=kind,
                        start_line=node.lineno,
                        end_line=_end_line(node),
                    )
                )

    functions.sort(key=lambda f: f.start_line)
    classes.sort(key=lambda c: c.start_line)
    loops.sort(key=lambda l: l.start_line)
    conditionals.sort(key=lambda c: c.start_line)
    calls.sort(key=lambda c: c.line)
    returns.sort(key=lambda r: r.line)
    comprehensions.sort(key=lambda c: c.start_line)
    try_blocks.sort(key=lambda t: t.start_line)

    parents = _build_parent_map(tree)
    variables, globals_ = _extract_variables(tree, parents)
    call_edges, recursive_functions = _extract_call_edges(tree)
    edge_cases = _extract_edge_cases(tree)

    nested_loop_depth = _nesting_depth(tree, _LOOP_NODES) if loops else 0
    max_nesting_depth = _nesting_depth(tree, _CONTROL_NODES)

    concepts = _detect_heuristic_concepts(
        functions=functions,
        classes=classes,
        loops=loops,
        conditionals=conditionals,
        imports=imports,
        recursive_functions=recursive_functions,
        comprehensions=comprehensions,
        try_blocks=try_blocks,
        tree=tree,
    )

    complexity_score = _complexity_score(
        functions=functions,
        loops=loops,
        conditionals=conditionals,
        recursive_functions=recursive_functions,
        comprehensions=comprehensions,
        try_blocks=try_blocks,
        max_nesting_depth=max_nesting_depth,
    )

    return ASTSummary(
        valid_syntax=True,
        syntax_error=None,
        line_count=line_count,
        functions=functions,
        classes=classes,
        imports=imports,
        loops=loops,
        conditionals=conditionals,
        calls=calls,
        returns=returns,
        concepts=concepts,
        variables=variables,
        comprehensions=comprehensions,
        try_blocks=try_blocks,
        call_edges=call_edges,
        edge_cases=edge_cases,
        recursive_functions=recursive_functions,
        globals=globals_,
        nested_loop_depth=nested_loop_depth,
        max_nesting_depth=max_nesting_depth,
        complexity_score=complexity_score,
    )


def format_numbered_code(source_code: str) -> str:
    return "\n".join(f"{idx}: {line}" for idx, line in enumerate(source_code.splitlines(), start=1))
