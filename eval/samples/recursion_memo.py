"""Synthetic example: memoized Fibonacci with input validation."""

def fibonacci(n: int, memo: dict[int, int] | None = None) -> int:
    if n < 0:
        raise ValueError("n must be non-negative")
    if memo is None:
        memo = {0: 0, 1: 1}
    if n not in memo:
        memo[n] = fibonacci(n - 1, memo) + fibonacci(n - 2, memo)
    return memo[n]
