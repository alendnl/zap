import re
from typing import Any, Dict, List, Optional


def strip_c_comments(code: str) -> str:
    """Strip /* ... */ block comments and // ... line comments for accurate token matching."""
    code = re.sub(r"/\*.*?\*/", "", code, flags=re.DOTALL)
    code = re.sub(r"//.*", "", code)
    return code


def strip_py_comments(code: str) -> str:
    """Strip triple-quote docstrings and # comments for accurate token matching."""
    code = re.sub(r'""".*?"""', "", code, flags=re.DOTALL)
    code = re.sub(r"'''.*?'''", "", code, flags=re.DOTALL)
    code = re.sub(r"#.*", "", code)
    return code


def normalize_io_schema(io_schema: Optional[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    if not io_schema:
        return None
    mode = str(io_schema.get("mode", "FUNCTION")).upper()
    if mode == "PROGRAM":
        return {"mode": "PROGRAM"}
    params = []
    for p in io_schema.get("params") or []:
        params.append({"name": str(p["name"]), "type": str(p["type"])})
    return {
        "mode": "FUNCTION",
        "methodName": str(io_schema.get("methodName") or "solve"),
        "params": params,
        "returnType": str(io_schema.get("returnType") or "void_stdout"),
        "mutateParamIndex": int(io_schema.get("mutateParamIndex") or 0),
        "outputFormat": str(io_schema.get("outputFormat") or "JSON").upper(),
        "compareMode": str(io_schema.get("compareMode") or "EXACT").upper(),
    }


def _map_cpp_type(raw_type: str) -> str:
    t = re.sub(r"\s+", " ", raw_type.replace("&", "").replace("const ", "")).strip()
    t = t.replace("std::", "")
    if t in ("TreeNode*", "TreeNode *"):
        return "TreeNode"
    if t in ("ListNode*", "ListNode *"):
        return "ListNode"
    if t.startswith("vector<vector<"):
        inner = t[len("vector<vector<"):-2].strip()
        return f"{_map_cpp_type(inner)}[][]"
    if t.startswith("vector<"):
        inner = t[len("vector<"):-1].strip()
        return f"{_map_cpp_type(inner)}[]"
    mapping = {
        "int": "int",
        "long": "long",
        "long long": "long",
        "double": "double",
        "float": "double",
        "bool": "bool",
        "char": "char",
        "string": "string",
        "void": "void_stdout",
    }
    return mapping.get(t, "string")


def infer_cpp_schema(source_code: str) -> Optional[Dict[str, Any]]:
    clean = strip_c_comments(source_code)
    class_match = re.search(r"\bclass\s+Solution\b[^{]*\{", clean)
    body = clean[class_match.end():] if class_match else clean
    pub_match = re.search(r"\bpublic\s*:", body)
    if pub_match:
        body = body[pub_match.end():]
    sig_match = re.search(
        r"([A-Za-z_][A-Za-z0-9_:<>\s*&]*?)\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(([^)]*)\)\s*(?:const\s*)?\{",
        body,
    )
    if not sig_match:
        return None
    raw_ret, method_name, raw_params = sig_match.groups()
    ret_type = _map_cpp_type(raw_ret)
    params = []
    if raw_params.strip() and raw_params.strip() != "void":
        for idx, part in enumerate(raw_params.split(",")):
            part = part.strip()
            if not part:
                continue
            m = re.match(r"^(.*?)([A-Za-z_][A-Za-z0-9_]*)$", part)
            if m:
                p_type, p_name = m.group(1).strip(), m.group(2).strip()
            else:
                p_type, p_name = part, f"arg{idx}"
            params.append({"name": p_name, "type": _map_cpp_type(p_type)})
    if ret_type == "void_stdout" and len(params) == 1 and params[0]["type"].endswith("[]"):
        ret_type = "void_inplace"
    return {
        "mode": "FUNCTION",
        "methodName": method_name,
        "params": params,
        "returnType": ret_type,
        "mutateParamIndex": 0,
        "outputFormat": "JSON",
        "compareMode": "EXACT",
    }


def _map_c_type(raw_type: str) -> str:
    t = re.sub(r"\s+", " ", raw_type.replace("const ", "")).strip()
    if "struct TreeNode" in t or "TreeNode" in t:
        return "TreeNode"
    if "struct ListNode" in t or "ListNode" in t:
        return "ListNode"
    if t == "char**":
        return "string[]"
    if t == "char*":
        return "string"
    if t == "long long**" or t == "long long **":
        return "long[][]"
    if t == "long long*" or t == "long long *":
        return "long[]"
    if t == "int**" or t == "int **":
        return "int[][]"
    if t == "int*" or t == "int *":
        return "int[]"
    if t == "double**" or t == "double **":
        return "double[][]"
    if t == "double*" or t == "double *":
        return "double[]"
    if t == "bool*" or t == "bool *":
        return "bool[]"
    mapping = {
        "int": "int",
        "long": "long",
        "long long": "long",
        "double": "double",
        "float": "double",
        "bool": "bool",
        "char": "char",
        "void": "void_stdout",
    }
    return mapping.get(t, "int")


def infer_c_schema(source_code: str) -> Optional[Dict[str, Any]]:
    clean = strip_c_comments(source_code)
    for m in re.finditer(
        r"([A-Za-z_][A-Za-z0-9_\s*]*?)\s+([A-Za-z_][A-Za-z0-9_]*)\s*\(([^)]*)\)\s*\{",
        clean,
    ):
        raw_ret, method_name, raw_params = m.groups()
        if raw_ret.strip().startswith(("if", "while", "for", "switch", "return", "else")):
            continue
        if method_name in ("main",):
            continue
        ret_type = _map_c_type(raw_ret)
        raw_list = [p.strip() for p in raw_params.split(",") if p.strip() and p.strip() != "void"]
        parsed_raw: List[tuple[str, str]] = []
        for idx, part in enumerate(raw_list):
            pm = re.match(r"^(.*?[\s*])([A-Za-z_][A-Za-z0-9_]*)$", part)
            if pm:
                pt, pn = re.sub(r"\s*\*\s*", "*", pm.group(1)).strip(), pm.group(2).strip()
            else:
                pt, pn = part, f"arg{idx}"
            parsed_raw.append((pt, pn))

        params: List[Dict[str, str]] = []
        i = 0
        while i < len(parsed_raw):
            pt, pn = parsed_raw[i]
            if pn in ("returnSize", "returnColumnSizes"):
                i += 1
                continue
            mapped = _map_c_type(pt)
            # Detect char* s, int sSize -> char[] if followed by <name>Size and void return
            if mapped == "string" and i + 1 < len(parsed_raw) and parsed_raw[i + 1][1] == f"{pn}Size":
                mapped = "char[]"
                i += 2
                params.append({"name": pn, "type": mapped})
                continue
            if mapped.endswith("[][]"):
                if i + 1 < len(parsed_raw) and parsed_raw[i + 1][1] == f"{pn}Size":
                    i += 1
                if i + 1 < len(parsed_raw) and parsed_raw[i + 1][1] == f"{pn}ColSize":
                    i += 1
            elif mapped.endswith("[]"):
                if i + 1 < len(parsed_raw) and parsed_raw[i + 1][1] == f"{pn}Size":
                    i += 1
            params.append({"name": pn, "type": mapped})
            i += 1

        if ret_type == "void_stdout" and len(params) == 1 and params[0]["type"].endswith("[]"):
            ret_type = "void_inplace"

        return {
            "mode": "FUNCTION",
            "methodName": method_name,
            "params": params,
            "returnType": ret_type,
            "mutateParamIndex": 0,
            "outputFormat": "JSON",
            "compareMode": "EXACT",
        }
    return None
