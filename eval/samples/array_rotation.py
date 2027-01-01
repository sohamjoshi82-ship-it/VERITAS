"""Synthetic example: in-place left rotation of an integer array."""

def rotate_left(values: list[int], steps: int) -> list[int]:
    if not values:
        return []
    shift = steps % len(values)
    return values[shift:] + values[:shift]


def count_pairs_with_sum(values: list[int], target: int) -> int:
    seen: dict[int, int] = {}
    pairs = 0
    for value in values:
        pairs += seen.get(target - value, 0)
        seen[value] = seen.get(value, 0) + 1
    return pairs
