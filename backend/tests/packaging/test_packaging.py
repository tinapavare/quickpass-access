"""Cada zip debe funcionar solo, con las mismas reglas de archivos que usará Terraform."""

import ast
import subprocess
import sys
import zipfile

import pytest
from support import BACKEND

FUNCTIONS = sorted(p.parent.name for p in (BACKEND / "lambdas").glob("*/handler.py"))
ALLOWED = set(sys.stdlib_module_names) | {"boto3", "botocore", "shared", "lambdas"}


def sources(function: str) -> list:
    common = [*(BACKEND / "shared").rglob("*.py"), BACKEND / "lambdas" / "__init__.py"]
    return sorted({*common, *(BACKEND / "lambdas" / function).rglob("*.py")})


@pytest.mark.parametrize("function", FUNCTIONS)
def test_zip_autosuficiente(tmp_path, function):
    archive = tmp_path / "function.zip"
    with zipfile.ZipFile(archive, "w") as bundle:
        for path in sources(function):
            bundle.write(path, path.relative_to(BACKEND).as_posix())
    with zipfile.ZipFile(archive) as bundle:
        bundle.extractall(tmp_path / "task")

    code = (
        "import importlib, os, sys\n"
        "os.environ['AWS_DEFAULT_REGION'] = 'us-east-1'\n"
        f"sys.path.insert(0, {str(tmp_path / 'task')!r})\n"
        f"module = importlib.import_module('lambdas.{function}.handler')\n"
        "assert callable(module.lambda_handler)\n"
    )
    result = subprocess.run(
        [sys.executable, "-I", "-c", code], cwd=tmp_path, capture_output=True, text=True
    )
    assert result.returncode == 0, result.stderr


@pytest.mark.parametrize("function", FUNCTIONS)
def test_solo_biblioteca_estandar_y_boto3(function):
    for path in sources(function):
        for node in ast.walk(ast.parse(path.read_text(encoding="utf-8"))):
            names = []
            if isinstance(node, ast.Import):
                names = [alias.name for alias in node.names]
            elif isinstance(node, ast.ImportFrom):
                assert node.level == 0, f"Import relativo en {path.name}"
                names = [node.module]
            for name in names:
                assert name.split(".")[0] in ALLOWED, f"{path.name} importa {name}"


def test_ninguna_lambda_importa_a_otra():
    for function in FUNCTIONS:
        text = "".join(p.read_text(encoding="utf-8") for p in sources(function))
        others = [f for f in FUNCTIONS if f != function and f"lambdas.{f}" in text]
        assert not others
