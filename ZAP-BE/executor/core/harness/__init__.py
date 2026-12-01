from typing import Any, Dict, Optional
from executor.core.harness.matcher import outputs_match
from executor.core.harness.schema import normalize_io_schema
from executor.core.harness.python_harness import prepare_python_harness
from executor.core.harness.node_harness import prepare_node_harness
from executor.core.harness.cpp_harness import prepare_cpp_harness
from executor.core.harness.c_harness import prepare_c_harness
from executor.core.harness.java_harness import prepare_java_harness


def prepare_executable_code(
    language: str,
    source_code: str,
    io_schema: Optional[Dict[str, Any]] = None,
) -> str:
    """Wrap function/class code with a schema-driven driver harness for the target language."""
    lang = language.lower().strip()
    schema = normalize_io_schema(io_schema)

    if lang in ("python", "py", "python3"):
        return prepare_python_harness(source_code, schema)
    if lang in ("node", "js", "javascript"):
        return prepare_node_harness(source_code, schema)
    if lang in ("cpp", "c++"):
        return prepare_cpp_harness(source_code, schema)
    if lang == "c":
        return prepare_c_harness(source_code, schema)
    if lang == "java":
        return prepare_java_harness(source_code, schema)
    return source_code


__all__ = ["prepare_executable_code", "outputs_match"]
