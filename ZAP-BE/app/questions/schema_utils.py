from enum import Enum
import json
import re
from typing import Any, Dict, List, Optional, Tuple


SUPPORTED_SCALAR_TYPES = {"int", "Integer", "long", "double", "bool", "char", "string"}
SUPPORTED_1D_TYPES = {f"{t}[]" for t in SUPPORTED_SCALAR_TYPES}
SUPPORTED_2D_TYPES = {f"{t}[][]" for t in SUPPORTED_SCALAR_TYPES}
SUPPORTED_STRUCT_TYPES = {"TreeNode", "ListNode"}
SUPPORTED_IO_TYPES = SUPPORTED_SCALAR_TYPES | SUPPORTED_1D_TYPES | SUPPORTED_2D_TYPES | SUPPORTED_STRUCT_TYPES
SUPPORTED_RETURN_TYPES = SUPPORTED_IO_TYPES | {"void_stdout", "void_inplace", "Object[]"}

_IDENT_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")


def _is_int(val: Any) -> bool:
    return isinstance(val, int) and not isinstance(val, bool)


def _is_number(val: Any) -> bool:
    return isinstance(val, (int, float)) and not isinstance(val, bool)


def _validate_value(val: Any, io_type: str, context: str) -> None:
    if io_type == "Integer":
        if val is not None and not _is_int(val):
            raise ValueError(f"{context}: expected Integer (int or null), got {type(val).__name__}")
        return
    if io_type in ("int", "long"):
        if not _is_int(val):
            raise ValueError(f"{context}: expected {io_type}, got {type(val).__name__}")
        return
    if io_type == "double":
        if not _is_number(val):
            raise ValueError(f"{context}: expected double, got {type(val).__name__}")
        return
    if io_type == "bool":
        if not isinstance(val, bool):
            raise ValueError(f"{context}: expected bool, got {type(val).__name__}")
        return
    if io_type == "char":
        if not isinstance(val, str) or len(val) != 1:
            raise ValueError(f"{context}: expected single-character string, got {val!r}")
        return
    if io_type == "string":
        if not isinstance(val, str):
            raise ValueError(f"{context}: expected string, got {type(val).__name__}")
        return
    if io_type == "TreeNode":
        if not isinstance(val, list):
            raise ValueError(f"{context}: expected JSON array for TreeNode, got {type(val).__name__}")
        for idx, item in enumerate(val):
            if item is not None and not _is_int(item):
                raise ValueError(f"{context}[{idx}]: expected int or null for TreeNode, got {item!r}")
        return
    if io_type == "ListNode":
        if not isinstance(val, list):
            raise ValueError(f"{context}: expected JSON array for ListNode, got {type(val).__name__}")
        for idx, item in enumerate(val):
            if not _is_int(item):
                raise ValueError(f"{context}[{idx}]: expected int for ListNode, got {item!r}")
        return
    if io_type.endswith("[][]"):
        elem_type = io_type[:-2]
        if not isinstance(val, list):
            raise ValueError(f"{context}: expected 2D array {io_type}, got {type(val).__name__}")
        for idx, item in enumerate(val):
            _validate_value(item, elem_type, f"{context}[{idx}]")
        return
    if io_type.endswith("[]"):
        elem_type = io_type[:-2]
        if not isinstance(val, list):
            raise ValueError(f"{context}: expected array {io_type}, got {type(val).__name__}")
        for idx, item in enumerate(val):
            _validate_value(item, elem_type, f"{context}[{idx}]")
        return
    raise ValueError(f"{context}: unsupported IO type '{io_type}'")


def validate_io_schema_and_testcases(io_schema: Any, test_cases: List[Any]) -> None:
    """Validate an IOSchema and verify all enabled test cases match its JSON parameter contract."""
    if io_schema is None:
        return

    mode = io_schema.mode.value if isinstance(io_schema.mode, Enum) else str(io_schema.mode)
    if mode == "PROGRAM":
        return

    method_name = io_schema.methodName
    if not _IDENT_RE.match(method_name):
        raise ValueError(f"Invalid methodName '{method_name}': must be a valid identifier")

    params = list(io_schema.params or [])
    for p in params:
        if not _IDENT_RE.match(p.name):
            raise ValueError(f"Invalid parameter name '{p.name}': must be a valid identifier")
        if p.type not in SUPPORTED_IO_TYPES:
            raise ValueError(f"Unsupported parameter type '{p.type}' for '{p.name}'")

    ret_type = io_schema.returnType
    if ret_type not in SUPPORTED_RETURN_TYPES:
        raise ValueError(f"Unsupported returnType '{ret_type}'")

    if ret_type == "void_inplace":
        if not params:
            raise ValueError("returnType 'void_inplace' requires at least one parameter")
        idx = io_schema.mutateParamIndex
        if idx < 0 or idx >= len(params):
            raise ValueError(f"mutateParamIndex {idx} out of range for {len(params)} parameters")

    for tc in test_cases or []:
        enabled = tc.get("enabled", True) if isinstance(tc, dict) else getattr(tc, "enabled", True)
        if not enabled:
            continue
        tc_id = tc.get("id", "unknown") if isinstance(tc, dict) else getattr(tc, "id", "unknown")
        raw_input = tc.get("input", "") if isinstance(tc, dict) else getattr(tc, "input", "")
        try:
            parsed = json.loads(raw_input)
        except Exception as exc:
            raise ValueError(
                f"Test case '{tc_id}' input must be a valid JSON array matching {len(params)} parameter(s): {exc}"
            ) from exc
        if not isinstance(parsed, list):
            raise ValueError(
                f"Test case '{tc_id}' input must be a JSON array of {len(params)} argument(s)"
            )
        if len(parsed) != len(params):
            raise ValueError(
                f"Test case '{tc_id}' expected {len(params)} argument(s), got {len(parsed)}"
            )
        for i, p in enumerate(params):
            _validate_value(parsed[i], p.type, f"Test case '{tc_id}' param '{p.name}'")
        if ret_type == "TreeNode":
            raw_exp = tc.get("expectedOutput", "") if isinstance(tc, dict) else getattr(tc, "expectedOutput", "")
            try:
                parsed_exp = json.loads(raw_exp)
            except Exception as exc:
                raise ValueError(
                    f"Test case '{tc_id}' expectedOutput must be a valid JSON array for TreeNode: {exc}"
                ) from exc
            _validate_value(parsed_exp, "TreeNode", f"Test case '{tc_id}' expectedOutput")


def _py_type(io_type: str) -> str:
    if io_type == "Object[]":
        return "list"
    mapping = {
        "int": "int",
        "Integer": "Optional[int]",
        "long": "int",
        "double": "float",
        "bool": "bool",
        "char": "str",
        "string": "str",
        "TreeNode": "Optional[TreeNode]",
        "ListNode": "Optional[ListNode]",
    }
    if io_type in mapping:
        return mapping[io_type]
    if io_type.endswith("[][]"):
        return f"list[list[{mapping[io_type[:-4]]}]]"
    if io_type.endswith("[]"):
        return f"list[{mapping[io_type[:-2]]}]"
    return "Any"


def _cpp_type(io_type: str, for_return: bool = False) -> str:
    if io_type == "Object[]":
        return "void"
    scalar = {
        "int": "int",
        "Integer": "int",
        "long": "long long",
        "double": "double",
        "bool": "bool",
        "char": "char",
        "string": "string",
        "TreeNode": "TreeNode*",
        "ListNode": "ListNode*",
    }
    if io_type in scalar:
        t = scalar[io_type]
        if io_type == "string" and not for_return:
            return "const string&"
        return t
    if io_type.endswith("[][]"):
        base = scalar[io_type[:-4]]
        return f"vector<vector<{base}>>" if for_return else f"vector<vector<{base}>>&"
    if io_type.endswith("[]"):
        base = scalar[io_type[:-2]]
        return f"vector<{base}>" if for_return else f"vector<{base}>&"
    return "void"


def _java_type(io_type: str) -> str:
    if io_type == "Object[]":
        return "Object[]"
    mapping = {
        "int": "int",
        "Integer": "Integer",
        "long": "long",
        "double": "double",
        "bool": "boolean",
        "char": "char",
        "string": "String",
        "TreeNode": "TreeNode",
        "ListNode": "ListNode",
    }
    if io_type in mapping:
        return mapping[io_type]
    if io_type.endswith("[][]"):
        return f"{mapping[io_type[:-4]]}[][]"
    if io_type.endswith("[]"):
        return f"{mapping[io_type[:-2]]}[]"
    return "Object"


def _c_scalar(io_type: str) -> str:
    return {
        "int": "int",
        "Integer": "int",
        "long": "long long",
        "double": "double",
        "bool": "bool",
        "char": "char",
        "string": "char*",
        "TreeNode": "struct TreeNode*",
        "ListNode": "struct ListNode*",
    }[io_type]


def _c_param_list(params: List[Any], ret_type: str) -> List[str]:
    parts: List[str] = []
    for p in params:
        t = p.type
        n = p.name
        if t.endswith("[][]"):
            base = _c_scalar(t[:-4])
            parts.append(f"{base}** {n}")
            parts.append(f"int {n}Size")
            parts.append(f"int* {n}ColSize")
        elif t.endswith("[]"):
            base = _c_scalar(t[:-2])
            parts.append(f"{base}* {n}")
            parts.append(f"int {n}Size")
        else:
            parts.append(f"{_c_scalar(t)} {n}")
    if ret_type == "Object[]":
        return "        return new Object[0];\n"
    if ret_type == "Object[]":
        return parts
    if ret_type.endswith("[][]"):
        parts.append("int* returnSize")
        parts.append("int** returnColumnSizes")
    elif ret_type.endswith("[]"):
        parts.append("int* returnSize")
    return parts


def _c_return_type(ret_type: str) -> str:
    if ret_type in ("void_stdout", "void_inplace", "Object[]"):
        return "void"
    if ret_type == "Object[]":
        return "        return new Object[0];\n"
    if ret_type == "Object[]":
        return parts
    if ret_type.endswith("[][]"):
        return f"{_c_scalar(ret_type[:-4])}*" + "*"
    if ret_type.endswith("[]"):
        return f"{_c_scalar(ret_type[:-2])}*"
    return _c_scalar(ret_type)


def _cpp_default_return(ret_type: str) -> str:
    if ret_type in ("void_stdout", "void_inplace", "Object[]"):
        return ""
    if ret_type in ("int", "Integer", "long"):
        return "    return 0;\n"
    if ret_type == "double":
        return "    return 0.0;\n"
    if ret_type == "bool":
        return "    return false;\n"
    if ret_type == "char":
        return "    return '\\0';\n"
    if ret_type == "string":
        return "    return \"\";\n"
    if ret_type in ("TreeNode", "ListNode"):
        return "    return nullptr;\n"
    if ret_type.endswith("[]"):
        return "    return {};\n"
    return ""


def _java_default_return(ret_type: str) -> str:
    if ret_type in ("void_stdout", "void_inplace"):
        return ""
    if ret_type == "Integer":
        return "        return null;\n"
    if ret_type in ("int", "long"):
        return "        return 0;\n"
    if ret_type == "double":
        return "        return 0.0;\n"
    if ret_type == "bool":
        return "        return false;\n"
    if ret_type == "char":
        return "        return '\\0';\n"
    if ret_type == "string":
        return "        return \"\";\n"
    if ret_type in ("TreeNode", "ListNode"):
        return "        return null;\n"
    if ret_type == "Object[]":
        return "        return new Object[0];\n"
    if ret_type == "Object[]":
        return parts
    if ret_type.endswith("[][]"):
        return f"        return new {_java_type(ret_type[:-4])}[0][0];\n"
    if ret_type.endswith("[]"):
        return f"        return new {_java_type(ret_type[:-2])}[0];\n"
    return ""


def _c_default_return(ret_type: str) -> str:
    if ret_type in ("void_stdout", "void_inplace", "Object[]"):
        return ""
    if ret_type in ("int", "Integer", "long"):
        return "    return 0;\n"
    if ret_type == "double":
        return "    return 0.0;\n"
    if ret_type == "bool":
        return "    return false;\n"
    if ret_type == "char":
        return "    return '\\0';\n"
    if ret_type in ("string", "TreeNode", "ListNode"):
        return "    return NULL;\n"
    if ret_type == "Object[]":
        return "        return new Object[0];\n"
    if ret_type == "Object[]":
        return parts
    if ret_type.endswith("[][]"):
        return "    *returnSize = 0;\n    *returnColumnSizes = NULL;\n    return NULL;\n"
    if ret_type.endswith("[]"):
        return "    *returnSize = 0;\n    return NULL;\n"
    return ""


def generate_starter_code(io_schema: Any) -> Dict[str, str]:
    """Generate clean, consistent starter code for all 5 languages from an IOSchema."""
    mode = io_schema.mode.value if isinstance(io_schema.mode, Enum) else str(io_schema.mode)
    if mode == "PROGRAM":
        return {
            "python": "# Python 3\nimport sys\n\ndef main():\n    # Write your solution here\n    pass\n\nif __name__ == \"__main__\":\n    main()\n",
            "c": "#include <stdio.h>\n#include <stdlib.h>\n\nint main() {\n    // Write your solution here\n    return 0;\n}\n",
            "cpp": "#include <iostream>\nusing namespace std;\n\nint main() {\n    // Write your solution here\n    return 0;\n}\n",
            "java": "import java.util.*;\n\npublic class Main {\n    public static void main(String[] args) {\n        // Write your solution here\n    }\n}\n",
            "node": "// Node.js\nconst fs = require('fs');\nconst input = fs.readFileSync(0, 'utf-8').trim();\n",
        }

    method = io_schema.methodName
    params = list(io_schema.params or [])
    ret = io_schema.returnType
    all_types = {p.type for p in params} | {ret}
    uses_tree = "TreeNode" in all_types
    uses_list = "ListNode" in all_types

    # Python
    py_params = ", ".join(["self"] + [f"{p.name}: {_py_type(p.type)}" for p in params])
    py_ret = "None" if ret in ("void_stdout", "void_inplace") else _py_type(ret)
    py_notes: List[str] = []
    if uses_tree:
        py_notes.append("# class TreeNode:\n#     def __init__(self, val=0, left=None, right=None):\n#         self.val, self.left, self.right = val, left, right")
    if uses_list:
        py_notes.append("# class ListNode:\n#     def __init__(self, val=0, next=None):\n#         self.val, self.next = val, next")
    py_prefix = ("\n".join(py_notes) + "\n") if py_notes else ""
    py_code = f"{py_prefix}class Solution:\n    def {method}({py_params}) -> {py_ret}:\n        # Write your solution here\n        pass\n"

    # Node
    node_params = ", ".join(p.name for p in params)
    node_code = f"class Solution {{\n    {method}({node_params}) {{\n        // Write your solution here\n    }}\n}}\n"

    # C++
    cpp_params = ", ".join(f"{_cpp_type(p.type)} {p.name}" for p in params)
    cpp_ret = "void" if ret in ("void_stdout", "void_inplace") else _cpp_type(ret, for_return=True)
    cpp_body = "        // Write your solution here\n" + ("    " + _cpp_default_return(ret) if _cpp_default_return(ret) else "")
    cpp_notes: List[str] = []
    if uses_tree:
        cpp_notes.append("/* struct TreeNode { int val; TreeNode *left; TreeNode *right; }; */")
    if uses_list:
        cpp_notes.append("/* struct ListNode { int val; ListNode *next; }; */")
    cpp_note_block = ("\n".join(cpp_notes) + "\n\n") if cpp_notes else ""
    cpp_code = (
        "#include <iostream>\n#include <vector>\n#include <string>\n#include <algorithm>\n#include <unordered_map>\nusing namespace std;\n\n"
        f"{cpp_note_block}class Solution {{\npublic:\n    {cpp_ret} {method}({cpp_params}) {{\n{cpp_body}    }}\n}};\n"
    )

    # Java
    java_params = ", ".join(f"{_java_type(p.type)} {p.name}" for p in params)
    java_ret = "void" if ret in ("void_stdout", "void_inplace") else _java_type(ret)
    java_body = "        // Write your solution here\n" + _java_default_return(ret)
    java_notes: List[str] = []
    if uses_tree:
        java_notes.append("// public class TreeNode { int val; TreeNode left; TreeNode right; }")
    if uses_list:
        java_notes.append("// public class ListNode { int val; ListNode next; }")
    java_note_block = ("\n".join(java_notes) + "\n") if java_notes else ""
    java_code = (
        "import java.util.*;\n\n"
        f"{java_note_block}class Solution {{\n    public {java_ret} {method}({java_params}) {{\n{java_body}    }}\n}}\n"
    )

    # C
    c_params = ", ".join(_c_param_list(params, ret)) or "void"
    c_ret = _c_return_type(ret)
    c_body = "    // Write your solution here\n" + _c_default_return(ret)
    c_notes: List[str] = []
    if uses_tree:
        c_notes.append("/* struct TreeNode { int val; struct TreeNode *left; struct TreeNode *right; }; */")
    if uses_list:
        c_notes.append("/* struct ListNode { int val; struct ListNode *next; }; */")
    c_note_block = ("\n".join(c_notes) + "\n\n") if c_notes else ""
    c_code = (
        "#include <stdio.h>\n#include <stdlib.h>\n#include <stdbool.h>\n#include <string.h>\n\n"
        f"{c_note_block}{c_ret} {method}({c_params}) {{\n{c_body}}}\n"
    )

    return {
        "python": py_code,
        "node": node_code,
        "cpp": cpp_code,
        "java": java_code,
        "c": c_code,
    }
