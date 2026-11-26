"""Strategy code must be bit-identical across platforms (native CPython and Pyodide).

IEEE 754 requires +, -, *, / and sqrt to be correctly rounded, so they give the same bits
everywhere. Transcendental functions (log, exp, pow, trig, ...) are not, and different C maths
libraries disagree in the last bit (this is how vol_target's log returns broke native/Pyodide
parity; see D49). CPython evaluates `float ** y` with libm pow() for every exponent, integer or
not, so strategy code may not use `**` or `pow()` at all: write `x * x`. Also banned: the math
functions listed and numpy transcendentals. This catches the problem before export, not only in
the parity check.
"""

from __future__ import annotations

import ast
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
STRATEGY_FILES = sorted((ROOT / "tessera" / "strategy").rglob("*.py"))

MATH_BANNED = {
    "log",
    "log2",
    "log10",
    "log1p",
    "exp",
    "exp2",
    "expm1",
    "pow",
    "sin",
    "cos",
    "tan",
    "asin",
    "acos",
    "atan",
    "atan2",
    "sinh",
    "cosh",
    "tanh",
    "asinh",
    "acosh",
    "atanh",
    "erf",
    "erfc",
    "gamma",
    "lgamma",
    "cbrt",
}
NUMPY_BANNED = MATH_BANNED | {
    "power",
    "float_power",
    "logaddexp",
    "logaddexp2",
    "arcsin",
    "arccos",
    "arctan",
    "arctan2",
    "arcsinh",
    "arccosh",
    "arctanh",
}


def violations(source: str) -> list[str]:
    """Return a description of every non-deterministic float operation in `source`."""
    tree = ast.parse(source)
    numpy_names = {"numpy", "np"}
    found: list[str] = []
    for node in ast.walk(tree):
        if isinstance(node, ast.ImportFrom) and node.module in ("math", "numpy"):
            banned = MATH_BANNED if node.module == "math" else NUMPY_BANNED
            found += [
                f"line {node.lineno}: from {node.module} import {a.name}"
                for a in node.names
                if a.name in banned
            ]
        elif isinstance(node, ast.Attribute) and isinstance(node.value, ast.Name):
            mod = node.value.id
            if (mod == "math" and node.attr in MATH_BANNED) or (
                mod in numpy_names and node.attr in NUMPY_BANNED
            ):
                found.append(f"line {node.lineno}: {mod}.{node.attr}")
        elif isinstance(node, ast.BinOp) and isinstance(node.op, ast.Pow):
            found.append(f"line {node.lineno}: ** (libm pow for floats; use multiplication)")
        elif (
            isinstance(node, ast.Call) and isinstance(node.func, ast.Name) and node.func.id == "pow"
        ):
            found.append(f"line {node.lineno}: pow()")
    return found


@pytest.mark.parametrize("path", STRATEGY_FILES, ids=lambda p: p.relative_to(ROOT).as_posix())
def test_strategy_code_uses_only_correctly_rounded_float_ops(path: Path) -> None:
    assert violations(path.read_text()) == []


@pytest.mark.parametrize(
    "snippet",
    [
        "import math\nx = math.log(2.0)",
        "from math import exp\nx = exp(1.0)",
        "import numpy as np\nx = np.log(2.0)",
        "import numpy\nx = numpy.power(2.0, 0.5)",
        "x = 2.0 ** 0.5",
        "y = 3\nx = 2.0 ** y",
        "x = 1.5 ** 2",
        "x = pow(2.0, 3)",
    ],
)
def test_checker_flags_each_banned_form(snippet: str) -> None:
    assert violations(snippet)


def test_checker_allows_correctly_rounded_ops() -> None:
    ok = "import math\nx = math.sqrt(2.0) * 3.0 / 7.0 - 1.0\ny = x * x"
    assert violations(ok) == []
