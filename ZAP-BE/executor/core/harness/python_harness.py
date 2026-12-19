import json
import re
from typing import Any, Dict, Optional
from executor.core.harness.schema import strip_py_comments


def _ensure_python_non_empty_bodies(source: str) -> str:
    lines = source.splitlines()
    new_lines = []
    i = 0
    n = len(lines)
    while i < n:
        line = lines[i]
        new_lines.append(line)
        stripped = line.strip()
        if (stripped.startswith("def ") or stripped.startswith("async def ")) and stripped.endswith(":"):
            def_indent = len(line) - len(line.lstrip())
            j = i + 1
            has_statement = False
            while j < n:
                next_line = lines[j]
                next_stripped = next_line.strip()
                if not next_stripped or next_stripped.startswith("#"):
                    j += 1
                    continue
                next_indent = len(next_line) - len(next_line.lstrip())
                if next_indent > def_indent:
                    has_statement = True
                    break
                break
            if not has_statement:
                for k in range(i + 1, j):
                    new_lines.append(lines[k])
                new_lines.append(" " * (def_indent + 4) + "pass")
                i = j - 1
        i += 1
    return "\n".join(new_lines)


def prepare_python_harness(source: str, io_schema: Optional[Dict[str, Any]] = None) -> str:
    if io_schema and io_schema.get("mode") == "PROGRAM":
        return source
    if "__name__" in source and "__main__" in source:
        return source

    source = _ensure_python_non_empty_bodies(source)
    code_clean = strip_py_comments(source)

    schema_types = {p["type"] for p in (io_schema or {}).get("params", [])}
    if io_schema and io_schema.get("returnType"):
        schema_types.add(io_schema["returnType"])

    needs_tree = ("TreeNode" in schema_types or bool(re.search(r"\bTreeNode\b", source))) and not re.search(
        r"\bclass\s+TreeNode\b", code_clean
    )
    needs_list = ("ListNode" in schema_types or bool(re.search(r"\bListNode\b", source))) and not re.search(
        r"\bclass\s+ListNode\b", code_clean
    )

    prelude_parts = [
        "from typing import Optional, List, Dict, Set, Tuple, Any\n",
        "import collections\n",
        "import heapq\n",
        "import math\n\n",
    ]
    if needs_tree:
        prelude_parts.append(
            "class TreeNode:\n"
            "    def __init__(self, val=0, left=None, right=None):\n"
            "        self.val = val\n"
            "        self.left = left\n"
            "        self.right = right\n\n"
        )
    if needs_list:
        prelude_parts.append(
            "class ListNode:\n"
            "    def __init__(self, val=0, next=None):\n"
            "        self.val = val\n"
            "        self.next = next\n\n"
        )
    if needs_tree or needs_list or re.search(r"\bOptional\[|\bList\[", code_clean):
        source = "".join(prelude_parts) + source

    has_solution_class = bool(re.search(r"class\s+Solution\b", source))
    has_func_def = bool(re.search(r"def\s+([a-zA-Z0-9_]+)\s*\(", source))
    if not (has_solution_class or has_func_def):
        return source

    schema_json = json.dumps(io_schema) if io_schema else "None"

    driver = f"""

# ==================== ZAP AUTOMATED DRIVER HARNESS ====================
if __name__ == "__main__":
    import sys, json, inspect, traceback

    _ZAP_SCHEMA = {schema_json}

    def _zap_build_tree(vals):
        if not isinstance(vals, list) or not vals or vals[0] is None:
            return None
        Node = globals()["TreeNode"]
        root = Node(vals[0])
        queue = [root]
        idx = 1
        while queue and idx < len(vals):
            curr = queue.pop(0)
            if curr is None:
                continue
            if idx < len(vals):
                v = vals[idx]
                idx += 1
                if v is not None:
                    curr.left = Node(v)
                    queue.append(curr.left)
            if idx < len(vals):
                v = vals[idx]
                idx += 1
                if v is not None:
                    curr.right = Node(v)
                    queue.append(curr.right)
        return root

    def _zap_tree_to_list(root):
        if root is None:
            return []
        res = []
        queue = [root]
        while queue:
            node = queue.pop(0)
            if node is None:
                res.append(None)
            else:
                res.append(node.val)
                queue.append(node.left)
                queue.append(node.right)
        while res and res[-1] is None:
            res.pop()
        return res

    def _zap_build_list(vals):
        if not isinstance(vals, list) or not vals:
            return None
        Node = globals()["ListNode"]
        dummy = Node(0)
        curr = dummy
        for v in vals:
            curr.next = Node(v)
            curr = curr.next
        return dummy.next

    def _zap_list_to_list(head):
        res = []
        curr = head
        while curr is not None:
            res.append(curr.val)
            curr = curr.next
        return res

    def _zap_serialize_value(val, io_type=None):
        if io_type == "TreeNode" or (val is not None and type(val).__name__ == "TreeNode"):
            return _zap_tree_to_list(val)
        if io_type == "ListNode" or (val is not None and type(val).__name__ == "ListNode"):
            return _zap_list_to_list(val)
        if isinstance(val, (list, tuple)):
            return [_zap_serialize_value(item) for item in val]
        return val

    def _zap_format_output(val, output_format="JSON", io_type=None):
        if val is None:
            if io_type in ("TreeNode", "ListNode"):
                print("[]")
            return
        val = _zap_serialize_value(val, io_type)
        if isinstance(val, bool):
            print("true" if val else "false")
        elif isinstance(val, (list, tuple)):
            if output_format == "LINES":
                for item in val:
                    if isinstance(item, bool):
                        print("true" if item else "false")
                    elif isinstance(item, (list, tuple, dict)):
                        print(json.dumps(item))
                    else:
                        print(item)
            else:
                try:
                    print(json.dumps(val))
                except Exception:
                    print(" ".join(map(str, val)))
        elif isinstance(val, dict):
            print(json.dumps(val))
        else:
            print(val)

    def _zap_pick_target():
        preferred = _ZAP_SCHEMA.get("methodName") if _ZAP_SCHEMA else None
        if "Solution" in globals():
            sol = globals()["Solution"]()
            if preferred and hasattr(sol, preferred) and callable(getattr(sol, preferred)):
                return getattr(sol, preferred)
            if hasattr(sol, "solve") and callable(getattr(sol, "solve")):
                return getattr(sol, "solve")
            if hasattr(sol, "solution") and callable(getattr(sol, "solution")):
                return getattr(sol, "solution")
            methods = [
                m for m in dir(sol)
                if callable(getattr(sol, m)) and not m.startswith("__")
            ]
            if methods:
                return getattr(sol, methods[0])
        if preferred and preferred in globals() and callable(globals()[preferred]):
            return globals()[preferred]
        if "solve" in globals() and callable(globals()["solve"]):
            return globals()["solve"]
        if "solution" in globals() and callable(globals()["solution"]):
            return globals()["solution"]
        for k, v in list(globals().items()):
            if callable(v) and not k.startswith("_") and k not in ("json", "sys", "inspect", "traceback", "TreeNode", "ListNode", "Solution"):
                return v
        return None

    def _zap_parse_without_schema(raw_stdin, params):
        if not raw_stdin:
            return []
        try:
            val = json.loads(raw_stdin)
            if isinstance(val, list) and len(params) > 1 and len(val) == len(params):
                return list(val)
            if len(params) == 1:
                return [val]
        except Exception:
            pass
        lines = [line.strip() for line in raw_stdin.splitlines() if line.strip()]
        if len(lines) == len(params):
            out = []
            for line in lines:
                try:
                    out.append(json.loads(line))
                except Exception:
                    out.append(line)
            return out
        tokens = raw_stdin.split()
        if len(tokens) == len(params):
            out = []
            for tok in tokens:
                try:
                    out.append(json.loads(tok))
                except Exception:
                    out.append(tok)
            return out
        if len(params) == 1:
            return [raw_stdin]
        return [raw_stdin]

    def _zap_run_target():
        target_fn = _zap_pick_target()
        if not target_fn:
            return

        raw_stdin = sys.stdin.read().strip()
        sig = inspect.signature(target_fn)
        params = [p for p in sig.parameters.values() if p.name not in ("self", "cls")]

        if len(params) == 0:
            try:
                res = target_fn()
                out_fmt = _ZAP_SCHEMA.get("outputFormat", "JSON") if _ZAP_SCHEMA else "JSON"
                ret_type = _ZAP_SCHEMA.get("returnType") if _ZAP_SCHEMA else None
                if ret_type != "void_stdout":
                    _zap_format_output(res, out_fmt, ret_type)
            except Exception:
                traceback.print_exc(file=sys.stderr)
                sys.exit(1)
            return

        if _ZAP_SCHEMA is not None:
            schema_params = _ZAP_SCHEMA.get("params", [])
            parsed_args = json.loads(raw_stdin) if raw_stdin else []
            if not isinstance(parsed_args, list) or len(parsed_args) != len(schema_params):
                raise ValueError(f"Expected JSON array of {{len(schema_params)}} argument(s), got: {{raw_stdin!r}}")
            for idx, sp in enumerate(schema_params):
                if sp["type"] == "TreeNode":
                    parsed_args[idx] = _zap_build_tree(parsed_args[idx])
                elif sp["type"] == "ListNode":
                    parsed_args[idx] = _zap_build_list(parsed_args[idx])
        else:
            parsed_args = _zap_parse_without_schema(raw_stdin, params)
            for idx, arg in enumerate(parsed_args):
                p_name = params[idx].name if idx < len(params) else ""
                p_annot = str(params[idx].annotation) if idx < len(params) else ""
                if isinstance(arg, list) and ("TreeNode" in p_annot or p_name == "root"):
                    parsed_args[idx] = _zap_build_tree(arg)
                elif isinstance(arg, list) and ("ListNode" in p_annot or p_name == "head"):
                    parsed_args[idx] = _zap_build_list(arg)

        try:
            res = target_fn(*parsed_args)
            if _ZAP_SCHEMA is not None:
                ret_type = _ZAP_SCHEMA.get("returnType", "void_stdout")
                out_fmt = _ZAP_SCHEMA.get("outputFormat", "JSON")
                if ret_type == "void_stdout":
                    return
                if ret_type == "void_inplace":
                    m_idx = int(_ZAP_SCHEMA.get("mutateParamIndex", 0))
                    val = res if res is not None else parsed_args[m_idx]
                    _zap_format_output(val, out_fmt)
                    return
                _zap_format_output(res, out_fmt, ret_type)
            else:
                _zap_format_output(res)
        except Exception:
            traceback.print_exc(file=sys.stderr)
            sys.exit(1)

    _zap_run_target()
"""
    return source + driver
