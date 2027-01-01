"""Synthetic example: safe integer-file parsing and clear exception handling."""

def read_integer(path: str) -> int | None:
    try:
        with open(path, "r", encoding="utf-8") as stream:
            raw = stream.readline().strip()
        return int(raw)
    except FileNotFoundError:
        return None
    except ValueError as exc:
        raise ValueError("file must begin with an integer") from exc


def average(values: list[float]) -> float | None:
    if not values:
        return None
    return sum(values) / len(values)
