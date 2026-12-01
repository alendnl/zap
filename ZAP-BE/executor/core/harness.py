import json
import re


def prepare_executable_code(language: str, source_code: str) -> str:
    """Wraps or augments LeetCode-style function/class code with a driver harness.
    
    If the code is already a complete executable script (e.g. contains main entrypoint),
    it is returned unchanged to preserve backwards compatibility.
    """
    lang = language.lower().strip()
    
    if lang in ["python", "py", "python3"]:
        return _prepare_python_harness(source_code)
    elif lang in ["node", "js", "javascript"]:
        return _prepare_node_harness(source_code)
    elif lang in ["cpp", "c++"]:
        return _prepare_cpp_harness(source_code)
    elif lang in ["c"]:
        return _prepare_c_harness(source_code)
    elif lang in ["java"]:
        return _prepare_java_harness(source_code)
        
    return source_code


def outputs_match(actual: str, expected: str) -> bool:
    """Intelligent comparison supporting scalars, JSON arrays, and space-separated tokens."""
    if actual is None or expected is None:
        return actual == expected
        
    act = actual.strip()
    exp = expected.strip()
    
    if act == exp:
        return True

    # 1. Boolean equivalence (e.g. true vs True)
    if act.lower() in ["true", "false"] and exp.lower() in ["true", "false"]:
        return act.lower() == exp.lower()

    # 2. JSON equivalence (e.g. [0, 1] vs [0,1])
    try:
        act_json = json.loads(act)
        exp_json = json.loads(exp)
        if act_json == exp_json:
            return True
    except Exception:
        pass

    # 3. Space-separated and comma-separated tokens vs JSON arrays (e.g. "0 1" vs "[0, 1]" or "[0,1]")
    act_tokens = [t.strip("[],\"'") for t in act.replace(",", " ").split() if t.strip("[],\"'")]
    exp_tokens = [t.strip("[],\"'") for t in exp.replace(",", " ").split() if t.strip("[],\"'")]
    if act_tokens and exp_tokens and act_tokens == exp_tokens:
        return True

    # 4. Quoted string equivalence (e.g. '"bab"' vs 'bab')
    if (act.startswith('"') and act.endswith('"') and act[1:-1] == exp) or \
       (exp.startswith('"') and exp.endswith('"') and exp[1:-1] == act):
        return True

    return False


def _strip_c_comments(code: str) -> str:
    """Strip /* ... */ block comments and // ... line comments for accurate token matching."""
    code = re.sub(r'/\*.*?\*/', '', code, flags=re.DOTALL)
    code = re.sub(r'//.*', '', code)
    return code


def _strip_py_comments(code: str) -> str:
    """Strip triple-quote docstrings and # comments for accurate token matching."""
    code = re.sub(r'""".*?"""', '', code, flags=re.DOTALL)
    code = re.sub(r"'''.*?'''", '', code, flags=re.DOTALL)
    code = re.sub(r'#.*', '', code)
    return code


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
                else:
                    break
            if not has_statement:
                for k in range(i + 1, j):
                    new_lines.append(lines[k])
                new_lines.append(" " * (def_indent + 4) + "pass")
                i = j - 1
        i += 1
    return "\n".join(new_lines)


def _prepare_python_harness(source: str) -> str:
    # If the student wrote a script with an explicit main entrypoint, run as-is
    if "__name__" in source and "__main__" in source:
        return source

    # Ensure any empty function definitions have fallback 'pass' to avoid IndentationError
    source = _ensure_python_non_empty_bodies(source)

    # Inject TreeNode and typing prelude if referenced but not defined
    code_clean = _strip_py_comments(source)
    if re.search(r"\bTreeNode\b", source) and not re.search(r"\bclass\s+TreeNode\b", code_clean):
        prelude = """from typing import Optional, List, Dict, Set, Tuple, Any
import collections
import heapq
import math

class TreeNode:
    def __init__(self, val=0, left=None, right=None):
        self.val = val
        self.left = left
        self.right = right

"""
        source = prelude + source

    has_solution_class = bool(re.search(r"class\s+Solution\b", source))
    has_func_def = bool(re.search(r"def\s+([a-zA-Z0-9_]+)\s*\(", source))

    if not (has_solution_class or has_func_def):
        return source

    driver = r"""

# ==================== ZAP AUTOMATED DRIVER HARNESS ====================
if __name__ == "__main__":
    import sys, json, inspect, re

    def _zap_format_output(val, fn=None):
        if val is None:
            return
        if isinstance(val, bool):
            print("true" if val else "false")
        elif isinstance(val, (list, tuple)):
            if fn and getattr(fn, "__name__", "") in ("liveSearchIndex", "maxThreatXor", "genomicMutationEngine", "dynamicRiskAssessment", "detectSignatures", "kthSmallestRange"):
                for item in val:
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

    def _zap_run_target():
        # Find target callable
        target_fn = None
        if "Solution" in globals():
            sol_instance = globals()["Solution"]()
            methods = [
                m for m in dir(sol_instance)
                if callable(getattr(sol_instance, m)) and not m.startswith("__")
            ]
            if methods:
                target_fn = getattr(sol_instance, methods[0])
        elif "solution" in globals() and callable(globals()["solution"]):
            target_fn = globals()["solution"]
        else:
            # First user-defined function
            for k, v in list(globals().items()):
                if callable(v) and not k.startswith("_") and k not in ["json", "sys", "inspect", "re"]:
                    target_fn = v
                    break

        if not target_fn:
            return

        raw_stdin = sys.stdin.read().strip()
        sig = inspect.signature(target_fn)
        params = [p for p in sig.parameters.values() if p.name not in ("self", "cls")]

        # Case 0: Target function takes 0 arguments (e.g. def solution(self):)
        if len(params) == 0:
            try:
                res = target_fn()
                _zap_format_output(res, target_fn)
            except Exception:
                import traceback
                traceback.print_exc(file=sys.stderr)
                sys.exit(1)
            return

        # Case 1: No stdin provided but parameters exist
        if not raw_stdin:
            try:
                res = target_fn()
                _zap_format_output(res, target_fn)
            except Exception:
                import traceback
                traceback.print_exc(file=sys.stderr)
                sys.exit(1)
            return

        # Handle multi-testcase problem: maxRecoveryScore
        if getattr(target_fn, "__name__", "") == "maxRecoveryScore":
            tokens = raw_stdin.split()
            if tokens:
                try:
                    it = iter(tokens)
                    t_count = int(next(it))
                    for _ in range(t_count):
                        n_val = int(next(it))
                        readings = [int(next(it)) for _ in range(n_val)]
                        if len(params) == 2:
                            res = target_fn(n_val, readings)
                        else:
                            res = target_fn(readings)
                        _zap_format_output(res, target_fn)
                    return
                except Exception:
                    import traceback
                    traceback.print_exc(file=sys.stderr)
                    sys.exit(1)

        # Case 2: Parse arguments from raw_stdin
        parsed_args = []

        # 2a. Check for LeetCode-style named arguments (e.g. nums = [2,7,11,15], target = 9 or s = "babad")
        kw_matches = re.findall(
            r'(\b[a-zA-Z_][a-zA-Z0-9_]*\b)\s*=\s*([^=]+?)(?=(?:,\s*[a-zA-Z_][a-zA-Z0-9_]*\s*=|\n[a-zA-Z_][a-zA-Z0-9_]*\s*=|$))',
            raw_stdin,
            re.DOTALL
        )
        if kw_matches:
            kw_dict = {}
            for k, v in kw_matches:
                val_str = v.strip().rstrip(",")
                try:
                    kw_dict[k] = json.loads(val_str)
                except Exception:
                    kw_dict[k] = val_str
            param_names = [p.name for p in params]
            if any(p in kw_dict for p in param_names):
                matched = [kw_dict[p] for p in param_names if p in kw_dict]
                if len(matched) == len(params):
                    parsed_args = matched

        # 2b. Attempt JSON parsing
        if not parsed_args:
            try:
                val = json.loads(raw_stdin)
                if isinstance(val, (list, tuple)) and len(params) > 1 and len(val) == len(params):
                    parsed_args = list(val)
                elif len(params) == 1:
                    parsed_args = [val]
            except Exception:
                pass

        # Specific problem parsers based on method name or distinctive param signatures
        # countHazardRoutes (r, c, k, grid)
        if not parsed_args and (getattr(target_fn, "__name__", "") == "countHazardRoutes" or (len(params) == 4 and any(p.name in ("grid",) for p in params))):
            lines = [l.strip() for l in raw_stdin.splitlines() if l.strip()]
            if lines:
                try:
                    parts = lines[0].split()
                    r_val, c_val, k_val = int(parts[0]), int(parts[1]), int(parts[2])
                    grid_lines = lines[1:1 + r_val]
                    parsed_args = [r_val, c_val, k_val, grid_lines]
                except Exception:
                    pass

        # maxJobRevenue (n, jobs)
        if not parsed_args and (getattr(target_fn, "__name__", "") == "maxJobRevenue" or (len(params) == 2 and any(p.name in ("jobs",) for p in params))):
            tokens = raw_stdin.split()
            if tokens:
                try:
                    it = iter(tokens)
                    n_val = int(next(it))
                    jobs = [[int(next(it)), int(next(it)), int(next(it))] for _ in range(n_val)]
                    parsed_args = [n_val, jobs]
                except Exception:
                    pass

        # liveSearchIndex (n, q, words, operations)
        if not parsed_args and (getattr(target_fn, "__name__", "") == "liveSearchIndex" or (len(params) == 4 and any(p.name in ("words",) for p in params))):
            lines = [l.strip() for l in raw_stdin.splitlines() if l.strip()]
            if lines:
                try:
                    parts = lines[0].split()
                    n_val, q_val = int(parts[0]), int(parts[1])
                    words = lines[1:1 + n_val]
                    ops = lines[1 + n_val:1 + n_val + q_val]
                    parsed_args = [n_val, q_val, words, ops]
                except Exception:
                    pass

        # maxThreatXor (n, q, fingerprints, operations)
        if not parsed_args and (getattr(target_fn, "__name__", "") == "maxThreatXor" or (len(params) == 4 and any(p.name in ("fingerprints",) for p in params))):
            lines = [l.strip() for l in raw_stdin.splitlines() if l.strip()]
            if lines:
                try:
                    parts = lines[0].split()
                    n_val, q_val = int(parts[0]), int(parts[1])
                    fps = [int(x) for x in lines[1].split()][:n_val]
                    ops = []
                    for line in lines[2:2 + q_val]:
                        op_parts = line.split()
                        ops.append([int(op_parts[0]), int(op_parts[1])])
                    parsed_args = [n_val, q_val, fps, ops]
                except Exception:
                    pass

        # minBatchingCost (n, k, workloads, f)
        if not parsed_args and (getattr(target_fn, "__name__", "") == "minBatchingCost" or (len(params) == 4 and any(p.name in ("workloads",) for p in params))):
            tokens = raw_stdin.split()
            if len(tokens) >= 3:
                try:
                    it = iter(tokens)
                    n_val = int(next(it))
                    k_val = int(next(it))
                    w_vals = [int(next(it)) for _ in range(n_val)]
                    f_val = int(next(it))
                    parsed_args = [n_val, k_val, w_vals, f_val]
                except Exception:
                    pass

        # genomicMutationEngine (n, q, signatures, operations)
        if not parsed_args and (getattr(target_fn, "__name__", "") == "genomicMutationEngine" or (len(params) == 4 and any(p.name in ("signatures",) for p in params))):
            lines = [l.strip() for l in raw_stdin.splitlines() if l.strip()]
            if lines:
                try:
                    parts = lines[0].split()
                    n_val, q_val = int(parts[0]), int(parts[1])
                    sigs = lines[1:1 + n_val]
                    ops = lines[1 + n_val:1 + n_val + q_val]
                    parsed_args = [n_val, q_val, sigs, ops]
                except Exception:
                    pass

        # equalizeCustomerFrequencies (n, k, customers)
        if not parsed_args and (getattr(target_fn, "__name__", "") == "equalizeCustomerFrequencies" or (len(params) == 3 and any(p.name == "customers" for p in params))):
            tokens = raw_stdin.split()
            if len(tokens) >= 2:
                try:
                    n_val = int(tokens[0])
                    k_val = int(tokens[1])
                    customers = tokens[2:2 + n_val]
                    parsed_args = [n_val, k_val, customers]
                except Exception:
                    pass

        # countSingleRevisionPairs (n, codes)
        if not parsed_args and (getattr(target_fn, "__name__", "") == "countSingleRevisionPairs" or (len(params) == 2 and any(p.name == "codes" for p in params))):
            tokens = raw_stdin.split()
            if tokens:
                try:
                    n_val = int(tokens[0])
                    codes = tokens[1:1 + n_val]
                    parsed_args = [n_val, codes]
                except Exception:
                    pass

        # countReconciledIntervals (n, a, b, c)
        if not parsed_args and (getattr(target_fn, "__name__", "") == "countReconciledIntervals" or (len(params) == 4 and [p.name for p in params] == ["n", "a", "b", "c"])):
            tokens = raw_stdin.split()
            if tokens:
                try:
                    n_val = int(tokens[0])
                    a_vals = [int(x) for x in tokens[1:1 + n_val]]
                    b_vals = [int(x) for x in tokens[1 + n_val:1 + 2 * n_val]]
                    c_vals = [int(x) for x in tokens[1 + 2 * n_val:1 + 3 * n_val]]
                    parsed_args = [n_val, a_vals, b_vals, c_vals]
                except Exception:
                    pass

        # dynamicRiskAssessment (n, q, riskScores, connections, operations)
        if not parsed_args and (getattr(target_fn, "__name__", "") == "dynamicRiskAssessment" or (len(params) == 5 and any(p.name in ("riskScores", "connections") for p in params))):
            tokens = raw_stdin.split()
            if len(tokens) >= 2:
                try:
                    it = iter(tokens)
                    n_val = int(next(it))
                    q_val = int(next(it))
                    scores = [int(next(it)) for _ in range(n_val)]
                    edges = [[int(next(it)), int(next(it))] for _ in range(n_val - 1)]
                    ops = []
                    for _ in range(q_val):
                        ops.append([int(next(it)), int(next(it)), int(next(it))])
                    parsed_args = [n_val, q_val, scores, edges, ops]
                except Exception:
                    pass

        # kthSmallestRange (n, q, nums, queries)
        if not parsed_args and (getattr(target_fn, "__name__", "") == "kthSmallestRange" or (len(params) == 4 and any(p.name in ("nums", "queries") for p in params))):
            tokens = raw_stdin.split()
            if len(tokens) >= 2:
                try:
                    it = iter(tokens)
                    n_val = int(next(it))
                    q_val = int(next(it))
                    nums = [int(next(it)) for _ in range(n_val)]
                    queries = []
                    for _ in range(q_val):
                        queries.append([int(next(it)), int(next(it)), int(next(it))])
                    parsed_args = [n_val, q_val, nums, queries]
                except Exception:
                    pass

        # detectSignatures (s, n, signatures)
        if not parsed_args and (getattr(target_fn, "__name__", "") == "detectSignatures" or (len(params) == 3 and any(p.name in ("signatures", "patterns") for p in params))):
            tokens = raw_stdin.split()
            if len(tokens) >= 2:
                try:
                    s_val = tokens[0]
                    n_val = int(tokens[1])
                    sigs = tokens[2:2 + n_val]
                    parsed_args = [s_val, n_val, sigs]
                except Exception:
                    pass

        # countRepairablePalindromes, longestTwinTransmission (s, k or s, g)
        if not parsed_args and (getattr(target_fn, "__name__", "") in ("countRepairablePalindromes", "longestTwinTransmission") or (len(params) == 2 and any(p.name in ("k", "g") for p in params))):
            tokens = raw_stdin.split()
            if len(tokens) >= 2:
                try:
                    parsed_args = [tokens[0], int(tokens[1])]
                except Exception:
                    pass

        # totalAuditXP (n, ranks, bounties)
        if not parsed_args and (getattr(target_fn, "__name__", "") == "totalAuditXP" or (len(params) == 3 and any(p.name in ("ranks", "bounties") for p in params))):
            tokens = raw_stdin.split()
            if len(tokens) >= 1:
                try:
                    it = iter(tokens)
                    n_val = int(next(it))
                    ranks = [int(next(it)) for _ in range(n_val)]
                    bounties = [int(next(it)) for _ in range(n_val)]
                    parsed_args = [n_val, ranks, bounties]
                except Exception:
                    pass

        # twinBeaconIncident (n, a, b, p, q, queries)
        if not parsed_args and (getattr(target_fn, "__name__", "") == "twinBeaconIncident" or (len(params) == 6 and any(p.name in ("queries", "p") for p in params))):
            tokens = raw_stdin.split()
            if len(tokens) >= 5:
                try:
                    it = iter(tokens)
                    n_val = int(next(it))
                    a_val = int(next(it))
                    b_val = int(next(it))
                    p_vals = [int(next(it)) for _ in range(n_val)]
                    q_val = int(next(it))
                    col_val = int(next(it))
                    queries = []
                    for _ in range(q_val):
                        queries.append([int(next(it)), int(next(it))])
                    parsed_args = [n_val, a_val, b_val, p_vals, q_val, queries]
                except Exception:
                    pass

        # Fallback 1: Parse line-by-line (e.g. arg1 on line 1, arg2 on line 2)
        if not parsed_args:
            lines = [l.strip() for l in raw_stdin.splitlines() if l.strip()]
            if len(lines) == len(params):
                parsed_args = []
                for l in lines:
                    try:
                        parsed_args.append(json.loads(l))
                    except Exception:
                        parsed_args.append(l)

        # Fallback 2: Parse space-separated tokens
        if not parsed_args:
            tokens = raw_stdin.split()
            if len(tokens) == len(params):
                parsed_args = []
                for t in tokens:
                    try:
                        parsed_args.append(json.loads(t))
                    except Exception:
                        parsed_args.append(t)

        # Fallback 3: Default single argument
        if not parsed_args and len(params) == 1:
            try:
                parsed_args = [json.loads(raw_stdin)]
            except Exception:
                parsed_args = [raw_stdin]
            except Exception:
                parsed_args = [raw_stdin]

        # Convert list to TreeNode if target expects TreeNode or TreeNode class exists in globals
        if "TreeNode" in globals() and parsed_args:
            def _zap_build_tree(vals):
                if not isinstance(vals, list) or not vals or vals[0] is None:
                    return None
                Node = globals()["TreeNode"]
                root = Node(vals[0])
                queue = [root]
                idx = 1
                while queue and idx < len(vals):
                    curr = queue.pop(0)
                    if not curr:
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

            new_args = []
            for i, arg in enumerate(parsed_args):
                p_name = params[i].name if i < len(params) else ""
                p_annot = str(params[i].annotation) if i < len(params) else ""
                if isinstance(arg, list) and ("TreeNode" in p_annot or p_name == "root" or "root" in p_name):
                    new_args.append(_zap_build_tree(arg))
                else:
                    new_args.append(arg)
            parsed_args = new_args

        # Call the target function with appropriately sized argument list
        try:
            if len(parsed_args) == len(params):
                res = target_fn(*parsed_args)
            elif len(params) == 1 and len(parsed_args) >= 1:
                res = target_fn(parsed_args[0])
            elif len(parsed_args) > len(params):
                res = target_fn(*parsed_args[:len(params)])
            else:
                try:
                    res = target_fn(*parsed_args)
                except TypeError:
                    res = target_fn(raw_stdin)
            _zap_format_output(res, target_fn)
        except Exception:
            import traceback
            traceback.print_exc(file=sys.stderr)
            sys.exit(1)

    _zap_run_target()
"""
    return source + driver


def _prepare_node_harness(source: str) -> str:
    # If student already reads stdin, run as-is
    if "readFileSync" in source or "process.stdin" in source:
        return source

    code_clean = _strip_c_comments(source)
    if (re.search(r"\b(TreeNode|maxPathSum)\b", source)) and not re.search(r"\b(function|class)\s+TreeNode\b", code_clean):
        prelude = """function TreeNode(val, left, right) {
    this.val = (val===undefined ? 0 : val);
    this.left = (left===undefined ? null : left);
    this.right = (right===undefined ? null : right);
}

"""
        source = prelude + source

    fn_names = re.findall(r'(?:var|let|const|function)\s+([a-zA-Z0-9_$]+)', source)
    candidates = [f"(typeof {fn} === 'function' ? {fn} : null)" for fn in fn_names if fn not in ("require", "TreeNode", "_zapRun", "Solution")]
    candidate_check = " || ".join(candidates) if candidates else "null"

    driver = """

// ==================== ZAP AUTOMATED DRIVER HARNESS ====================
(function _zapRun() {
    const fs = require('fs');
    let raw = '';
    try {
        raw = fs.readFileSync(0, 'utf-8').trim();
    } catch (e) {
        return;
    }

    let targetFn = null;
    if (typeof Solution !== 'undefined') {
        const sol = new Solution();
        const methods = Object.getOwnPropertyNames(Object.getPrototypeOf(sol)).filter(m => m !== 'constructor');
        if (methods.length > 0) targetFn = sol[methods[0]].bind(sol);
    }
    if (!targetFn && typeof solution === 'function') {
        targetFn = solution;
    }
    if (!targetFn) {
        try {
            targetFn = __CANDIDATE_CHECK__;
        } catch (_) {}
    }
    if (!targetFn) {
        for (const key of Object.keys(global)) {
            if (typeof global[key] === 'function' && !key.startsWith('_')) {
                targetFn = global[key];
                break;
            }
        }
    }

    if (!targetFn) return;
    const targetFnName = (targetFn.name || '').replace(/^bound\\s+/, '');

    if (targetFn.length === 0) {
        try {
            const result = targetFn();
            if (result !== undefined) {
                if (typeof result === 'object' && result !== null) {
                    console.log(JSON.stringify(result));
                } else {
                    console.log(result);
                }
            }
        } catch (err) {
            console.error(err);
            process.exit(1);
        }
        return;
    }

    if (targetFn.name === 'maxRecoveryScore') {
        const tokens = raw.trim().split(/\\s+/);
        if (tokens.length > 0) {
            try {
                let idx = 0;
                const T = parseInt(tokens[idx++], 10);
                for (let t = 0; t < T; t++) {
                    const n = parseInt(tokens[idx++], 10);
                    const readings = [];
                    for (let i = 0; i < n; i++) readings.push(parseInt(tokens[idx++], 10));
                    const res = targetFn.length === 2 ? targetFn(n, readings) : targetFn(readings);
                    console.log(res);
                }
                return;
            } catch (_) {}
        }
    }

    let args = [];
    if (targetFn.name === 'countHazardRoutes') {
        const lines = raw.split('\\n').map(l => l.trim()).filter(Boolean);
        if (lines.length > 0) {
            try {
                const parts = lines[0].split(/\\s+/);
                const rVal = parseInt(parts[0], 10);
                const cVal = parseInt(parts[1], 10);
                const kVal = parseInt(parts[2], 10);
                const grid = lines.slice(1, 1 + rVal);
                args = [rVal, cVal, kVal, grid];
            } catch (_) {}
        }
    }
    if (args.length === 0 && targetFn.name === 'maxJobRevenue') {
        const tokens = raw.trim().split(/\\s+/);
        if (tokens.length >= 1) {
            try {
                let idx = 0;
                const nVal = parseInt(tokens[idx++], 10);
                const jobs = [];
                for (let i = 0; i < nVal; i++) {
                    jobs.push([parseInt(tokens[idx++], 10), parseInt(tokens[idx++], 10), parseInt(tokens[idx++], 10)]);
                }
                args = [nVal, jobs];
            } catch (_) {}
        }
    }
    if (args.length === 0 && targetFn.name === 'liveSearchIndex') {
        const lines = raw.split('\\n').map(l => l.trim()).filter(Boolean);
        if (lines.length > 0) {
            try {
                const parts = lines[0].split(/\\s+/);
                const nVal = parseInt(parts[0], 10);
                const qVal = parseInt(parts[1], 10);
                const words = lines.slice(1, 1 + nVal);
                const ops = lines.slice(1 + nVal, 1 + nVal + qVal);
                args = [nVal, qVal, words, ops];
            } catch (_) {}
        }
    }
    if (args.length === 0 && targetFn.name === 'maxThreatXor') {
        const lines = raw.split('\\n').map(l => l.trim()).filter(Boolean);
        if (lines.length >= 2) {
            try {
                const parts = lines[0].split(/\\s+/);
                const nVal = parseInt(parts[0], 10);
                const qVal = parseInt(parts[1], 10);
                const fps = lines[1].split(/\\s+/).map(x => parseInt(x, 10)).slice(0, nVal);
                const ops = [];
                for (let i = 0; i < qVal; i++) {
                    const opParts = lines[2 + i].split(/\\s+/);
                    ops.push([parseInt(opParts[0], 10), parseInt(opParts[1], 10)]);
                }
                args = [nVal, qVal, fps, ops];
            } catch (_) {}
        }
    }
    if (args.length === 0 && targetFn.name === 'minBatchingCost') {
        const tokens = raw.trim().split(/\\s+/);
        if (tokens.length >= 3) {
            try {
                let idx = 0;
                const nVal = parseInt(tokens[idx++], 10);
                const kVal = parseInt(tokens[idx++], 10);
                const wVals = [];
                for (let i = 0; i < nVal; i++) wVals.push(parseInt(tokens[idx++], 10));
                const fVal = parseInt(tokens[idx++], 10);
                args = [nVal, kVal, wVals, fVal];
            } catch (_) {}
        }
    }
    if (args.length === 0 && targetFn.name === 'genomicMutationEngine') {
        const lines = raw.split('\\n').map(l => l.trim()).filter(Boolean);
        if (lines.length > 0) {
            try {
                const parts = lines[0].split(/\\s+/);
                const nVal = parseInt(parts[0], 10);
                const qVal = parseInt(parts[1], 10);
                const sigs = lines.slice(1, 1 + nVal);
                const ops = lines.slice(1 + nVal, 1 + nVal + qVal);
                args = [nVal, qVal, sigs, ops];
            } catch (_) {}
        }
    }
    if (args.length === 0 && targetFnName === 'equalizeCustomerFrequencies') {
        const tokens = raw.trim().split(/\\s+/);
        if (tokens.length >= 2) {
            try {
                const nVal = parseInt(tokens[0], 10);
                const kVal = parseInt(tokens[1], 10);
                const customers = tokens.slice(2, 2 + nVal);
                args = [nVal, kVal, customers];
            } catch (_) {}
        }
    }
    if (args.length === 0 && targetFnName === 'countSingleRevisionPairs') {
        const tokens = raw.trim().split(/\\s+/);
        if (tokens.length >= 1) {
            try {
                const nVal = parseInt(tokens[0], 10);
                const codes = tokens.slice(1, 1 + nVal);
                args = [nVal, codes];
            } catch (_) {}
        }
    }
    if (args.length === 0 && targetFnName === 'countReconciledIntervals') {
        const tokens = raw.trim().split(/\\s+/);
        if (tokens.length >= 1) {
            try {
                const nVal = parseInt(tokens[0], 10);
                const aVals = tokens.slice(1, 1 + nVal).map(x => parseInt(x, 10));
                const bVals = tokens.slice(1 + nVal, 1 + 2 * nVal).map(x => parseInt(x, 10));
                const cVals = tokens.slice(1 + 2 * nVal, 1 + 3 * nVal).map(x => parseInt(x, 10));
                args = [nVal, aVals, bVals, cVals];
            } catch (_) {}
        }
    }
    if (args.length === 0 && targetFn.name === 'kthSmallestRange') {
        const tokens = raw.trim().split(/\\s+/);
        if (tokens.length >= 2) {
            try {
                let idx = 0;
                const nVal = parseInt(tokens[idx++], 10);
                const qVal = parseInt(tokens[idx++], 10);
                const nums = [];
                for (let i = 0; i < nVal; i++) nums.push(parseInt(tokens[idx++], 10));
                const queries = [];
                for (let i = 0; i < qVal; i++) {
                    queries.push([parseInt(tokens[idx++], 10), parseInt(tokens[idx++], 10), parseInt(tokens[idx++], 10)]);
                }
                args = [nVal, qVal, nums, queries];
            } catch (_) {}
        }
    }
    if (args.length === 0 && targetFn.name === 'detectSignatures') {
        const tokens = raw.trim().split(/\\s+/);
        if (tokens.length >= 2) {
            try {
                const sVal = tokens[0];
                const nVal = parseInt(tokens[1], 10);
                const sigs = tokens.slice(2, 2 + nVal);
                args = [sVal, nVal, sigs];
            } catch (_) {}
        }
    }
    if (args.length === 0 && (targetFn.name === 'countRepairablePalindromes' || targetFn.name === 'longestTwinTransmission')) {
        const tokens = raw.trim().split(/\\s+/);
        if (tokens.length >= 2) {
            args = [tokens[0], parseInt(tokens[1], 10)];
        }
    }
    if (args.length === 0 && targetFn.name === 'totalAuditXP') {
        const tokens = raw.trim().split(/\\s+/);
        if (tokens.length >= 1) {
            try {
                let idx = 0;
                const nVal = parseInt(tokens[idx++], 10);
                const ranks = [];
                for (let i = 0; i < nVal; i++) ranks.push(parseInt(tokens[idx++], 10));
                const bounties = [];
                for (let i = 0; i < nVal; i++) bounties.push(parseInt(tokens[idx++], 10));
                args = [nVal, ranks, bounties];
            } catch (_) {}
        }
    }
    if (args.length === 0 && (targetFn.name === 'twinBeaconIncident' || targetFn.length === 6)) {
        const tokens = raw.trim().split(/\\s+/);
        if (tokens.length >= 5) {
            try {
                let idx = 0;
                const nVal = parseInt(tokens[idx++], 10);
                const aVal = parseInt(tokens[idx++], 10);
                const bVal = parseInt(tokens[idx++], 10);
                const pVals = [];
                for (let i = 0; i < nVal; i++) pVals.push(parseInt(tokens[idx++], 10));
                const qVal = parseInt(tokens[idx++], 10);
                const colVal = parseInt(tokens[idx++], 10);
                const queries = [];
                for (let i = 0; i < qVal; i++) {
                    queries.push([parseInt(tokens[idx++], 10), parseInt(tokens[idx++], 10)]);
                }
                args = [nVal, aVal, bVal, pVals, qVal, queries];
            } catch (_) {}
        }
    }
    if (args.length === 0 && (targetFn.name === 'dynamicRiskAssessment' || targetFn.length === 5)) {
        const tokens = raw.trim().split(/\\s+/);
        if (tokens.length >= 2) {
            try {
                let idx = 0;
                const nVal = parseInt(tokens[idx++], 10);
                const qVal = parseInt(tokens[idx++], 10);
                const scores = [];
                for (let i = 0; i < nVal; i++) scores.push(parseInt(tokens[idx++], 10));
                const edges = [];
                for (let i = 0; i < nVal - 1; i++) {
                    edges.push([parseInt(tokens[idx++], 10), parseInt(tokens[idx++], 10)]);
                }
                const ops = [];
                for (let i = 0; i < qVal; i++) {
                    ops.push([parseInt(tokens[idx++], 10), parseInt(tokens[idx++], 10), parseInt(tokens[idx++], 10)]);
                }
                args = [nVal, qVal, scores, edges, ops];
            } catch (_) {}
        }
    }
    if (args.length === 0) {
        try {
            const parsed = JSON.parse(raw);
            args = Array.isArray(parsed) && targetFn.length > 1 && parsed.length === targetFn.length ? parsed : [parsed];
        } catch (e) {
            const lines = raw.split('\\n').map(l => l.trim()).filter(Boolean);
            if (lines.length === targetFn.length) {
                args = lines.map(l => {
                    try { return JSON.parse(l); } catch (_) { return l; }
                });
            } else {
                args = [raw];
            }
        }
    }

    if (typeof TreeNode === 'function' && args.length > 0) {
        function _zapBuildTree(arr) {
            if (!Array.isArray(arr) || arr.length === 0 || arr[0] === null || arr[0] === undefined) return null;
            const root = new TreeNode(arr[0]);
            const queue = [root];
            let idx = 1;
            while (queue.length > 0 && idx < arr.length) {
                const node = queue.shift();
                if (!node) continue;
                if (idx < arr.length) {
                    const val = arr[idx++];
                    if (val !== null && val !== undefined) {
                        node.left = new TreeNode(val);
                        queue.push(node.left);
                    }
                }
                if (idx < arr.length) {
                    const val = arr[idx++];
                    if (val !== null && val !== undefined) {
                        node.right = new TreeNode(val);
                        queue.push(node.right);
                    }
                }
            }
            return root;
        }
        if (Array.isArray(args[0])) {
            args[0] = _zapBuildTree(args[0]);
        }
    }

    try {
        const result = targetFn.apply(null, args);
        if (result !== undefined) {
            if (Array.isArray(result) && ['liveSearchIndex', 'maxThreatXor', 'genomicMutationEngine', 'dynamicRiskAssessment', 'detectSignatures', 'kthSmallestRange'].includes(targetFn.name)) {
                for (const item of result) console.log(item);
            } else if (typeof result === 'object' && result !== null) {
                console.log(JSON.stringify(result));
            } else {
                console.log(result);
            }
        }
    } catch (err) {
        console.error(err);
        process.exit(1);
    }
})();
""".replace("__CANDIDATE_CHECK__", candidate_check)
    return source + driver


def _prepare_cpp_harness(source: str) -> str:
    # If user provided a main function, run as-is
    if "int main" in source or "main(" in source:
        return source

    if "class Solution" not in source:
        return source

    code_clean = _strip_c_comments(source)

    # Standard headers & namespace (LeetCode default environment)
    prelude = """#include <iostream>
#include <vector>
#include <string>
#include <sstream>
#include <algorithm>
#include <climits>
#include <queue>
#include <stack>
#include <deque>
#include <unordered_map>
#include <unordered_set>
#include <map>
#include <set>
#include <cmath>
#include <utility>
#include <numeric>

using namespace std;

"""

    if re.search(r"\bTreeNode\b", source) and not re.search(r"\b(struct|class)\s+TreeNode\s*\{", code_clean):
        prelude += """struct TreeNode {
    int val;
    TreeNode *left;
    TreeNode *right;
    TreeNode() : val(0), left(nullptr), right(nullptr) {}
    TreeNode(int x) : val(x), left(nullptr), right(nullptr) {}
    TreeNode(int x, TreeNode *left, TreeNode *right) : val(x), left(left), right(right) {}
};

"""

    source = prelude + source

    driver = r"""

// ==================== ZAP AUTOMATED DRIVER HARNESS ====================
#include <iostream>
#include <vector>
#include <string>
#include <sstream>
#include <queue>
#include <algorithm>
#include <climits>

int main() {
    Solution sol;
"""
    if re.search(r'\btwoSum\s*\(', source):
        driver += r"""
    std::string line1, line2;
    if (std::getline(std::cin, line1) && std::getline(std::cin, line2)) {
        for (char &c : line1) if (c == '[' || c == ']' || c == ',') c = ' ';
        std::stringstream ss1(line1);
        std::vector<int> nums;
        int n;
        while (ss1 >> n) nums.push_back(n);
        int target = std::stoi(line2);
        std::vector<int> res = sol.twoSum(nums, target);
        std::cout << "[";
        for (size_t i = 0; i < res.size(); ++i) {
            if (i > 0) std::cout << ", ";
            std::cout << res[i];
        }
        std::cout << "]" << std::endl;
    }
    return 0;
}
"""
    elif re.search(r'\breverseString\s*\(', source):
        driver += r"""
    std::string line;
    if (std::getline(std::cin, line)) {
        std::vector<char> chars;
        for (char c : line) {
            if (c != '[' && c != ']' && c != ',' && c != '\"' && c != '\'' && c != ' ') {
                chars.push_back(c);
            }
        }
        sol.reverseString(chars);
        std::cout << "[";
        for (size_t i = 0; i < chars.size(); ++i) {
            if (i > 0) std::cout << ",";
            std::cout << "\"" << chars[i] << "\"";
        }
        std::cout << "]" << std::endl;
    }
    return 0;
}
"""
    elif re.search(r'\bsumArray\s*\(', source):
        driver += r"""
    std::string line;
    if (std::getline(std::cin, line)) {
        for (char &c : line) if (c == '[' || c == ']' || c == ',') c = ' ';
        std::stringstream ss(line);
        std::vector<int> nums;
        int val;
        while (ss >> val) nums.push_back(val);
        int total = sol.sumArray(nums);
        std::cout << total << std::endl;
    }
    return 0;
}
"""
    elif re.search(r'\bmaxPathSum\s*\(', source):
        driver += r"""
    // Tree node is already defined by student starter code (struct TreeNode)
    std::string raw;
    std::string segment;
    while (std::getline(std::cin, segment)) {
        if (!raw.empty()) raw += " ";
        raw += segment;
    }
    // Remove brackets and commas
    for (char &c : raw) if (c == '[' || c == ']' || c == ',') c = ' ';
    std::stringstream ss(raw);
    std::vector<std::string> tokens;
    std::string tok;
    while (ss >> tok) {
        // Remove trailing commas
        while (!tok.empty() && tok.back() == ',') tok.pop_back();
        if (!tok.empty()) tokens.push_back(tok);
    }
    if (tokens.empty()) {
        std::cout << 0 << std::endl;
        return 0;
    }
    // Build tree from level-order
    std::vector<TreeNode*> nodes;
    for (auto &t : tokens) {
        if (t == "null" || t == "None" || t == "nil") {
            nodes.push_back(nullptr);
        } else {
            nodes.push_back(new TreeNode(std::stoi(t)));
        }
    }
    if (nodes.empty() || !nodes[0]) {
        std::cout << 0 << std::endl;
        return 0;
    }
    std::queue<TreeNode*> q;
    q.push(nodes[0]);
    size_t cur = 1;
    while (!q.empty() && cur < nodes.size()) {
        TreeNode* parent = q.front();
        q.pop();
        if (!parent) continue;
        if (cur < nodes.size()) {
            parent->left = nodes[cur++];
            if (parent->left) q.push(parent->left);
        }
        if (cur < nodes.size()) {
            parent->right = nodes[cur++];
            if (parent->right) q.push(parent->right);
        }
    }
    int ans = sol.maxPathSum(nodes[0]);
    std::cout << ans << std::endl;
    return 0;
}
"""
    elif re.search(r'\bdynamicRiskAssessment\s*\(', source) or re.search(r'\bsolution\s*\([^)]+\)', source):
        call_fn = "dynamicRiskAssessment" if re.search(r'\bdynamicRiskAssessment\s*\(', source) else "solution"
        driver += f"""
    int n, q;
    if (std::cin >> n >> q) {{
        std::vector<int> riskScores(n);
        for (int i = 0; i < n; i++) std::cin >> riskScores[i];
        std::vector<std::vector<int>> connections(n - 1, std::vector<int>(2));
        for (int i = 0; i < n - 1; i++) std::cin >> connections[i][0] >> connections[i][1];
        std::vector<std::vector<int>> operations(q, std::vector<int>(3));
        for (int i = 0; i < q; i++) std::cin >> operations[i][0] >> operations[i][1] >> operations[i][2];
        std::vector<int> res = sol.{call_fn}(n, q, riskScores, connections, operations);
        for (size_t i = 0; i < res.size(); i++) {{
            std::cout << res[i] << "\\n";
        }}
    }}
    return 0;
}}
"""
    elif re.search(r'\bkthSmallestRange\s*\(', source):
        driver += r"""
    int n, q;
    if (std::cin >> n >> q) {
        std::vector<int> nums(n);
        for (int i = 0; i < n; i++) std::cin >> nums[i];
        std::vector<std::vector<int>> queries(q, std::vector<int>(3));
        for (int i = 0; i < q; i++) std::cin >> queries[i][0] >> queries[i][1] >> queries[i][2];
        std::vector<int> res = sol.kthSmallestRange(n, q, nums, queries);
        for (size_t i = 0; i < res.size(); i++) {
            std::cout << res[i] << "\n";
        }
    }
    return 0;
}
"""
    elif re.search(r'\bdetectSignatures\s*\(', source):
        driver += r"""
    std::string s;
    int n;
    if (std::cin >> s >> n) {
        std::vector<std::string> signatures(n);
        for (int i = 0; i < n; i++) std::cin >> signatures[i];
        std::vector<int> res = sol.detectSignatures(s, n, signatures);
        for (size_t i = 0; i < res.size(); i++) {
            std::cout << res[i] << "\n";
        }
    }
    return 0;
}
"""
    elif re.search(r'\bcountRepairablePalindromes\s*\(', source):
        driver += r"""
    std::string s;
    int k;
    if (std::cin >> s >> k) {
        std::cout << sol.countRepairablePalindromes(s, k) << "\n";
    }
    return 0;
}
"""
    elif re.search(r'\blongestTwinTransmission\s*\(', source):
        driver += r"""
    std::string s;
    int g;
    if (std::cin >> s >> g) {
        std::cout << sol.longestTwinTransmission(s, g) << "\n";
    }
    return 0;
}
"""
    elif re.search(r'\bmaxRecoveryScore\s*\(', source):
        driver += r"""
    int T;
    if (std::cin >> T) {
        while (T--) {
            int n;
            if (std::cin >> n) {
                std::vector<long long> readings(n);
                for (int i = 0; i < n; i++) std::cin >> readings[i];
                std::cout << sol.maxRecoveryScore(n, readings) << "\n";
            }
        }
    }
    return 0;
}
"""
    elif re.search(r'\btotalAuditXP\s*\(', source):
        driver += r"""
    int n;
    if (std::cin >> n) {
        std::vector<int> ranks(n);
        for (int i = 0; i < n; i++) std::cin >> ranks[i];
        std::vector<int> bounties(n);
        for (int i = 0; i < n; i++) std::cin >> bounties[i];
        std::cout << sol.totalAuditXP(n, ranks, bounties) << "\n";
    }
    return 0;
}
"""
    elif re.search(r'\btwinBeaconIncident\s*\(', source):
        driver += r"""
    int n, a, b;
    if (std::cin >> n >> a >> b) {
        std::vector<int> p(n);
        for (int i = 0; i < n; i++) std::cin >> p[i];
        int q, col;
        std::cin >> q >> col;
        std::vector<std::vector<int>> queries(q, std::vector<int>(2));
        for (int i = 0; i < q; i++) std::cin >> queries[i][0] >> queries[i][1];
        std::cout << sol.twinBeaconIncident(n, a, b, p, q, queries) << "\n";
    }
    return 0;
}
"""
    elif re.search(r'\bcountHazardRoutes\s*\(', source):
        driver += r"""
    int r, c, k;
    if (std::cin >> r >> c >> k) {
        std::vector<std::string> grid(r);
        for (int i = 0; i < r; i++) std::cin >> grid[i];
        std::cout << sol.countHazardRoutes(r, c, k, grid) << "\n";
    }
    return 0;
}
"""
    elif re.search(r'\bmaxJobRevenue\s*\(', source):
        driver += r"""
    int n;
    if (std::cin >> n) {
        std::vector<std::vector<int>> jobs(n, std::vector<int>(3));
        for (int i = 0; i < n; i++) std::cin >> jobs[i][0] >> jobs[i][1] >> jobs[i][2];
        std::cout << sol.maxJobRevenue(n, jobs) << "\n";
    }
    return 0;
}
"""
    elif re.search(r'\bliveSearchIndex\s*\(', source):
        driver += r"""
    int n, q;
    if (std::cin >> n >> q) {
        std::vector<std::string> words(n);
        for (int i = 0; i < n; i++) std::cin >> words[i];
        std::vector<std::string> operations;
        for (int i = 0; i < q; i++) {
            int type;
            std::string arg;
            if (std::cin >> type >> arg) {
                operations.push_back(std::to_string(type) + " " + arg);
            }
        }
        std::vector<int> res = sol.liveSearchIndex(n, q, words, operations);
        for (size_t i = 0; i < res.size(); i++) {
            std::cout << res[i] << "\n";
        }
    }
    return 0;
}
"""
    elif re.search(r'\bmaxThreatXor\s*\(', source):
        driver += r"""
    int n, q;
    if (std::cin >> n >> q) {
        std::vector<long long> fingerprints(n);
        for (int i = 0; i < n; i++) std::cin >> fingerprints[i];
        std::vector<std::vector<long long>> operations(q, std::vector<long long>(2));
        for (int i = 0; i < q; i++) std::cin >> operations[i][0] >> operations[i][1];
        std::vector<long long> res = sol.maxThreatXor(n, q, fingerprints, operations);
        for (size_t i = 0; i < res.size(); i++) {
            std::cout << res[i] << "\n";
        }
    }
    return 0;
}
"""
    elif re.search(r'\bminBatchingCost\s*\(', source):
        driver += r"""
    int n, k;
    if (std::cin >> n >> k) {
        std::vector<long long> workloads(n);
        for (int i = 0; i < n; i++) std::cin >> workloads[i];
        long long f;
        std::cin >> f;
        std::cout << sol.minBatchingCost(n, k, workloads, f) << "\n";
    }
    return 0;
}
"""
    elif re.search(r'\bgenomicMutationEngine\s*\(', source):
        driver += r"""
    int n, q;
    if (std::cin >> n >> q) {
        std::vector<std::string> signatures(n);
        for (int i = 0; i < n; i++) std::cin >> signatures[i];
        std::vector<std::string> operations;
        for (int i = 0; i < q; i++) {
            int type;
            std::string arg;
            if (std::cin >> type >> arg) {
                operations.push_back(std::to_string(type) + " " + arg);
            }
        }
        std::vector<int> res = sol.genomicMutationEngine(n, q, signatures, operations);
        for (size_t i = 0; i < res.size(); i++) {
            std::cout << res[i] << "\n";
        }
    }
    return 0;
}
"""
    elif re.search(r'\bequalizeCustomerFrequencies\s*\(', source):
        driver += r"""
    std::ios::sync_with_stdio(false);
    std::cin.tie(nullptr);
    int n, k;
    if (std::cin >> n >> k) {
        std::vector<std::string> customers(n);
        for (int i = 0; i < n; i++) std::cin >> customers[i];
        sol.equalizeCustomerFrequencies(n, k, customers);
    }
    return 0;
}
"""
    elif re.search(r'\bcountSingleRevisionPairs\s*\(', source):
        driver += r"""
    std::ios::sync_with_stdio(false);
    std::cin.tie(nullptr);
    int n;
    if (std::cin >> n) {
        std::vector<std::string> codes(n);
        for (int i = 0; i < n; i++) std::cin >> codes[i];
        sol.countSingleRevisionPairs(n, codes);
    }
    return 0;
}
"""
    elif re.search(r'\bcountReconciledIntervals\s*\(', source):
        driver += r"""
    std::ios::sync_with_stdio(false);
    std::cin.tie(nullptr);
    int n;
    if (std::cin >> n) {
        std::vector<long long> a(n), b(n), c(n);
        for (int i = 0; i < n; i++) std::cin >> a[i];
        for (int i = 0; i < n; i++) std::cin >> b[i];
        for (int i = 0; i < n; i++) std::cin >> c[i];
        sol.countReconciledIntervals(n, a, b, c);
    }
    return 0;
}
"""
    elif re.search(r'\bsolution\s*\(', source):
        driver += r"""
    sol.solution();
    return 0;
}
"""
    elif re.search(r'\bfib\s*\(', source):
        driver += r"""
    long long n;
    if (std::cin >> n) {
        std::cout << sol.fib((int)n) << std::endl;
    }
    return 0;
}
"""
    elif re.search(r'\bfactorial\s*\(', source):
        driver += r"""
    long long n;
    if (std::cin >> n) {
        std::cout << sol.factorial((int)n) << std::endl;
    }
    return 0;
}
"""
    elif re.search(r'\bisArmstrong\s*\(', source):
        driver += r"""
    long long n;
    if (std::cin >> n) {
        std::cout << (sol.isArmstrong((int)n) ? "true" : "false") << std::endl;
    }
    return 0;
}
"""
    elif re.search(r'\breverse\s*\(', source) or re.search(r'\breverseInteger\s*\(', source):
        driver += r"""
    long long n;
    if (std::cin >> n) {
        std::cout << sol.reverse((int)n) << std::endl;
    }
    return 0;
}
"""
    elif re.search(r'\bfindGcdAndLcm\s*\(', source):
        driver += r"""
    long long a, b;
    if (std::cin >> a >> b) {
        auto res = sol.findGcdAndLcm((int)a, (int)b);
        std::cout << "[" << res[0] << ", " << res[1] << "]" << std::endl;
    }
    return 0;
}
"""
    elif re.search(r'\bfindSecondLargest\s*\(', source):
        driver += r"""
    std::string line;
    if (std::getline(std::cin, line)) {
        for (char &c : line) if (c == '[' || c == ']' || c == ',') c = ' ';
        std::stringstream ss(line);
        std::vector<int> nums;
        int val;
        while (ss >> val) nums.push_back(val);
        std::cout << sol.findSecondLargest(nums) << std::endl;
    }
    return 0;
}
"""
    elif re.search(r'\bswapNumbers\s*\(', source):
        driver += r"""
    long long a, b;
    if (std::cin >> a >> b) {
        auto res = sol.swapNumbers((int)a, (int)b);
        std::cout << "[" << res[0] << ", " << res[1] << "]" << std::endl;
    }
    return 0;
}
"""
    elif re.search(r'\bisRotation\s*\(', source):
        driver += r"""
    std::string s1, s2;
    if (std::getline(std::cin, s1) && std::getline(std::cin, s2)) {
        while (!s1.empty() && (s1.back() == '\r' || s1.back() == '\n')) s1.pop_back();
        while (!s2.empty() && (s2.back() == '\r' || s2.back() == '\n')) s2.pop_back();
        if (s1.size() >= 2 && s1.front() == '"' && s1.back() == '"') s1 = s1.substr(1, s1.size() - 2);
        if (s2.size() >= 2 && s2.front() == '"' && s2.back() == '"') s2 = s2.substr(1, s2.size() - 2);
        std::cout << (sol.isRotation(s1, s2) ? "true" : "false") << std::endl;
    }
    return 0;
}
"""
    elif re.search(r'\bsumOfDigits\s*\(', source):
        driver += r"""
    long long n;
    if (std::cin >> n) {
        std::cout << sol.sumOfDigits((int)n) << std::endl;
    }
    return 0;
}
"""
    elif re.search(r'\bcountEvenOdd\s*\(', source):
        driver += r"""
    std::string line;
    if (std::getline(std::cin, line)) {
        for (char &c : line) if (c == '[' || c == ']' || c == ',') c = ' ';
        std::stringstream ss(line);
        std::vector<int> nums;
        int val;
        while (ss >> val) nums.push_back(val);
        auto res = sol.countEvenOdd(nums);
        std::cout << "[" << res[0] << ", " << res[1] << "]" << std::endl;
    }
    return 0;
}
"""
    elif re.search(r'\bisLeapYear\s*\(', source):
        driver += r"""
    long long year;
    if (std::cin >> year) {
        std::cout << (sol.isLeapYear((int)year) ? "true" : "false") << std::endl;
    }
    return 0;
}
"""
    elif re.search(r'\bisSorted\s*\(', source):
        driver += r"""
    std::string line;
    if (std::getline(std::cin, line)) {
        for (char &c : line) if (c == '[' || c == ']' || c == ',') c = ' ';
        std::stringstream ss(line);
        std::vector<int> nums;
        int val;
        while (ss >> val) nums.push_back(val);
        std::cout << (sol.isSorted(nums) ? "true" : "false") << std::endl;
    }
    return 0;
}
"""
    elif re.search(r'\bcleanString\s*\(', source):
        driver += r"""
    std::string s;
    if (std::getline(std::cin, s)) {
        while (!s.empty() && (s.back() == '\r' || s.back() == '\n')) s.pop_back();
        if (s.size() >= 2 && s.front() == '"' && s.back() == '"') s = s.substr(1, s.size() - 2);
        std::cout << sol.cleanString(s) << std::endl;
    }
    return 0;
}
"""
    elif re.search(r'\bfindMissingNumber\s*\(', source):
        driver += r"""
    std::string line1, line2;
    if (std::getline(std::cin, line1) && std::getline(std::cin, line2)) {
        int n = std::stoi(line1);
        for (char &c : line2) if (c == '[' || c == ']' || c == ',') c = ' ';
        std::stringstream ss(line2);
        std::vector<int> nums;
        int val;
        while (ss >> val) nums.push_back(val);
        std::cout << sol.findMissingNumber(n, nums) << std::endl;
    }
    return 0;
}
"""
    elif re.search(r'\bisNumeric\s*\(', source):
        driver += r"""
    std::string s;
    if (std::getline(std::cin, s)) {
        while (!s.empty() && (s.back() == '\r' || s.back() == '\n')) s.pop_back();
        if (s.size() >= 2 && s.front() == '"' && s.back() == '"') s = s.substr(1, s.size() - 2);
        std::cout << (sol.isNumeric(s) ? "true" : "false") << std::endl;
    }
    return 0;
}
"""
    elif re.search(r'\bromanToInt\s*\(', source):
        driver += r"""
    std::string s;
    if (std::getline(std::cin, s)) {
        while (!s.empty() && (s.back() == '\r' || s.back() == '\n')) s.pop_back();
        if (s.size() >= 2 && s.front() == '"' && s.back() == '"') s = s.substr(1, s.size() - 2);
        std::cout << sol.romanToInt(s) << std::endl;
    }
    return 0;
}
"""
    elif re.search(r'\bisPowerOfTwo\s*\(', source):
        driver += r"""
    long long n;
    if (std::cin >> n) {
        std::cout << (sol.isPowerOfTwo((int)n) ? "true" : "false") << std::endl;
    }
    return 0;
}
"""
    else:
        return source

    return source + driver

def _prepare_c_harness(source: str) -> str:
    # If user provided a main function, run as-is
    if "int main" in source or "main(" in source:
        return source

    code_clean = _strip_c_comments(source)

    prelude = """#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <limits.h>
#include <stdbool.h>
#include <math.h>

"""
    if re.search(r"\bTreeNode\b", source) and not re.search(r"\bstruct\s+TreeNode\s*\{", code_clean):
        prelude += """struct TreeNode {
    int val;
    struct TreeNode *left;
    struct TreeNode *right;
};

"""
    source = prelude + source

    driver = r"""

// ==================== ZAP AUTOMATED DRIVER HARNESS ====================
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <limits.h>

int main() {
"""
    if re.search(r'\btwoSum\s*\(', source):
        driver += r"""
    char line1[4096], line2[256];
    if (fgets(line1, sizeof(line1), stdin) && fgets(line2, sizeof(line2), stdin)) {
        int nums[1024];
        int n = 0;
        char *p = line1;
        while (*p) {
            if (*p == '[' || *p == ']' || *p == ',') *p = ' ';
            p++;
        }
        char *token = strtok(line1, " \t\r\n");
        while (token) {
            nums[n++] = atoi(token);
            token = strtok(NULL, " \t\r\n");
        }
        int target = atoi(line2);
        int returnSize = 0;
        int *res = twoSum(nums, n, target, &returnSize);
        if (res) {
            printf("[%d, %d]\n", res[0], res[1]);
        }
    }
    return 0;
}
"""
    elif re.search(r'\breverseString\s*\(', source):
        driver += r"""
    char line[4096];
    if (fgets(line, sizeof(line), stdin)) {
        char s[1024];
        int n = 0;
        for (int i = 0; line[i]; i++) {
            if (line[i] != '[' && line[i] != ']' && line[i] != ',' && line[i] != '\"' && line[i] != '\'' && line[i] != ' ' && line[i] != '\n' && line[i] != '\r') {
                s[n++] = line[i];
            }
        }
        s[n] = '\0';
        reverseString(s, n);
        printf("[");
        for (int i = 0; i < n; i++) {
            if (i > 0) printf(",");
            printf("\"%c\"", s[i]);
        }
        printf("]\n");
    }
    return 0;
}
"""
    elif re.search(r'\bsumArray\s*\(', source):
        driver += r"""
    char line[4096];
    if (fgets(line, sizeof(line), stdin)) {
        int nums[1024];
        int n = 0;
        char *p = line;
        while (*p) {
            if (*p == '[' || *p == ']' || *p == ',') *p = ' ';
            p++;
        }
        char *token = strtok(line, " \t\r\n");
        while (token) {
            nums[n++] = atoi(token);
            token = strtok(NULL, " \t\r\n");
        }
        int total = sumArray(nums, n);
        printf("%d\n", total);
    }
    return 0;
}
"""
    elif re.search(r'\bmaxPathSum\s*\(', source):
        driver += r"""
    /* TreeNode is defined in student code */
    char buf[65536];
    int bpos = 0;
    int ch;
    while ((ch = fgetc(stdin)) != EOF && bpos < (int)sizeof(buf)-1) {
        buf[bpos++] = (char)ch;
    }
    buf[bpos] = '\0';
    /* Tokenize */
    char *tokens[4096];
    int ntokens = 0;
    char *tp = buf;
    while (*tp) {
        if (*tp == '[' || *tp == ']' || *tp == ',' || *tp == ' ' || *tp == '\n' || *tp == '\r' || *tp == '\t') { tp++; continue; }
        char *start = tp;
        while (*tp && *tp != '[' && *tp != ']' && *tp != ',' && *tp != ' ' && *tp != '\n' && *tp != '\r' && *tp != '\t') tp++;
        int tlen = (int)(tp - start);
        tokens[ntokens] = (char*)malloc(tlen + 1);
        memcpy(tokens[ntokens], start, tlen);
        tokens[ntokens][tlen] = '\0';
        ntokens++;
    }
    if (ntokens == 0) { printf("0\n"); return 0; }
    /* Build tree */
    struct TreeNode **tree_nodes = (struct TreeNode**)calloc(ntokens, sizeof(struct TreeNode*));
    for (int i = 0; i < ntokens; i++) {
        if (strcmp(tokens[i], "null") == 0 || strcmp(tokens[i], "None") == 0) {
            tree_nodes[i] = NULL;
        } else {
            tree_nodes[i] = (struct TreeNode*)malloc(sizeof(struct TreeNode));
            tree_nodes[i]->val = atoi(tokens[i]);
            tree_nodes[i]->left = NULL;
            tree_nodes[i]->right = NULL;
        }
    }
    if (!tree_nodes[0]) {
        printf("0\n");
        return 0;
    }
    struct TreeNode **queue = (struct TreeNode**)malloc(ntokens * sizeof(struct TreeNode*));
    int head = 0, tail = 0;
    queue[tail++] = tree_nodes[0];
    int cur = 1;
    while (head < tail && cur < ntokens) {
        struct TreeNode *parent = queue[head++];
        if (!parent) continue;
        if (cur < ntokens) {
            parent->left = tree_nodes[cur++];
            if (parent->left) queue[tail++] = parent->left;
        }
        if (cur < ntokens) {
            parent->right = tree_nodes[cur++];
            if (parent->right) queue[tail++] = parent->right;
        }
    }
    free(queue);
    int ans = maxPathSum(tree_nodes[0]);
    printf("%d\n", ans);
    return 0;
}
"""
    elif re.search(r'\bdynamicRiskAssessment\s*\(', source) or re.search(r'\bsolution\s*\([^)]+\)', source):
        call_fn = "dynamicRiskAssessment" if re.search(r'\bdynamicRiskAssessment\s*\(', source) else "solution"
        driver += f"""
    int n, q;
    if (scanf("%d %d", &n, &q) == 2) {{
        int* riskScores = (int*)malloc(n * sizeof(int));
        for (int i = 0; i < n; i++) scanf("%d", &riskScores[i]);
        int** connections = (int**)malloc((n - 1) * sizeof(int*));
        int* connectionsColSize = (int*)malloc((n - 1) * sizeof(int));
        for (int i = 0; i < n - 1; i++) {{
            connections[i] = (int*)malloc(2 * sizeof(int));
            connectionsColSize[i] = 2;
            scanf("%d %d", &connections[i][0], &connections[i][1]);
        }}
        int** operations = (int**)malloc(q * sizeof(int*));
        int* operationsColSize = (int*)malloc(q * sizeof(int));
        for (int i = 0; i < q; i++) {{
            operations[i] = (int*)malloc(3 * sizeof(int));
            operationsColSize[i] = 3;
            scanf("%d %d %d", &operations[i][0], &operations[i][1], &operations[i][2]);
        }}
        int returnSize = 0;
        int* res = {call_fn}(n, q, riskScores, n, connections, n - 1, connectionsColSize, operations, q, operationsColSize, &returnSize);
        if (res) {{
            for (int i = 0; i < returnSize; i++) {{
                printf("%d\\n", res[i]);
            }}
            free(res);
        }}
        for (int i = 0; i < n - 1; i++) free(connections[i]);
        free(connections);
        free(connectionsColSize);
        for (int i = 0; i < q; i++) free(operations[i]);
        free(operations);
        free(operationsColSize);
        free(riskScores);
    }}
    return 0;
}}
"""
    elif re.search(r'\bkthSmallestRange\s*\(', source):
        driver += r"""
    int n, q;
    if (scanf("%d %d", &n, &q) == 2) {
        int* nums = (int*)malloc(n * sizeof(int));
        for (int i = 0; i < n; i++) scanf("%d", &nums[i]);
        int** queries = (int**)malloc(q * sizeof(int*));
        int* queriesColSize = (int*)malloc(q * sizeof(int));
        for (int i = 0; i < q; i++) {
            queries[i] = (int*)malloc(3 * sizeof(int));
            queriesColSize[i] = 3;
            scanf("%d %d %d", &queries[i][0], &queries[i][1], &queries[i][2]);
        }
        int returnSize = 0;
        int* res = kthSmallestRange(n, q, nums, n, queries, q, queriesColSize, &returnSize);
        if (res) {
            for (int i = 0; i < returnSize; i++) printf("%d\n", res[i]);
            free(res);
        }
        for (int i = 0; i < q; i++) free(queries[i]);
        free(queries);
        free(queriesColSize);
        free(nums);
    }
    return 0;
}
"""
    elif re.search(r'\bdetectSignatures\s*\(', source):
        driver += r"""
    char s[100005];
    int n;
    if (scanf("%s %d", s, &n) == 2) {
        char** signatures = (char**)malloc(n * sizeof(char*));
        for (int i = 0; i < n; i++) {
            signatures[i] = (char*)malloc(10005 * sizeof(char));
            scanf("%s", signatures[i]);
        }
        int returnSize = 0;
        int* res = detectSignatures(s, n, signatures, n, &returnSize);
        if (res) {
            for (int i = 0; i < returnSize; i++) printf("%d\n", res[i]);
            free(res);
        }
        for (int i = 0; i < n; i++) free(signatures[i]);
        free(signatures);
    }
    return 0;
}
"""
    elif re.search(r'\bcountRepairablePalindromes\s*\(', source):
        driver += r"""
    char s[100005];
    int k;
    if (scanf("%s %d", s, &k) == 2) {
        printf("%lld\n", countRepairablePalindromes(s, k));
    }
    return 0;
}
"""
    elif re.search(r'\blongestTwinTransmission\s*\(', source):
        driver += r"""
    char s[100005];
    int g;
    if (scanf("%s %d", s, &g) == 2) {
        printf("%d\n", longestTwinTransmission(s, g));
    }
    return 0;
}
"""
    elif re.search(r'\bmaxRecoveryScore\s*\(', source):
        driver += r"""
    int T;
    if (scanf("%d", &T) == 1) {
        while (T--) {
            int n;
            if (scanf("%d", &n) == 1) {
                long long* readings = (long long*)malloc(n * sizeof(long long));
                for (int i = 0; i < n; i++) scanf("%lld", &readings[i]);
                printf("%lld\n", maxRecoveryScore(n, readings, n));
                free(readings);
            }
        }
    }
    return 0;
}
"""
    elif re.search(r'\btotalAuditXP\s*\(', source):
        driver += r"""
    int n;
    if (scanf("%d", &n) == 1) {
        int* ranks = (int*)malloc(n * sizeof(int));
        for (int i = 0; i < n; i++) scanf("%d", &ranks[i]);
        int* bounties = (int*)malloc(n * sizeof(int));
        for (int i = 0; i < n; i++) scanf("%d", &bounties[i]);
        printf("%lld\n", totalAuditXP(n, ranks, n, bounties, n));
        free(ranks);
        free(bounties);
    }
    return 0;
}
"""
    elif re.search(r'\btwinBeaconIncident\s*\(', source):
        driver += r"""
    int n, a, b;
    if (scanf("%d %d %d", &n, &a, &b) == 3) {
        int* p = (int*)malloc(n * sizeof(int));
        for (int i = 0; i < n; i++) scanf("%d", &p[i]);
        int q, col;
        scanf("%d %d", &q, &col);
        int** queries = (int**)malloc(q * sizeof(int*));
        int* queriesColSize = (int*)malloc(q * sizeof(int));
        for (int i = 0; i < q; i++) {
            queries[i] = (int*)malloc(2 * sizeof(int));
            queriesColSize[i] = 2;
            scanf("%d %d", &queries[i][0], &queries[i][1]);
        }
        printf("%d\n", twinBeaconIncident(n, a, b, p, n, q, queries, q, queriesColSize));
        for (int i = 0; i < q; i++) free(queries[i]);
        free(queries);
        free(queriesColSize);
        free(p);
    }
    return 0;
}
"""
    elif re.search(r'\bcountHazardRoutes\s*\(', source):
        driver += r"""
    int r, c, k;
    if (scanf("%d %d %d", &r, &c, &k) == 3) {
        char** grid = (char**)malloc(r * sizeof(char*));
        for (int i = 0; i < r; i++) {
            grid[i] = (char*)malloc((c + 5) * sizeof(char));
            scanf("%s", grid[i]);
        }
        printf("%d\n", countHazardRoutes(r, c, k, grid, r));
        for (int i = 0; i < r; i++) free(grid[i]);
        free(grid);
    }
    return 0;
}
"""
    elif re.search(r'\bmaxJobRevenue\s*\(', source):
        driver += r"""
    int n;
    if (scanf("%d", &n) == 1) {
        int** jobs = (int**)malloc(n * sizeof(int*));
        int* jobsColSize = (int*)malloc(n * sizeof(int));
        for (int i = 0; i < n; i++) {
            jobs[i] = (int*)malloc(3 * sizeof(int));
            jobsColSize[i] = 3;
            scanf("%d %d %d", &jobs[i][0], &jobs[i][1], &jobs[i][2]);
        }
        printf("%lld\n", maxJobRevenue(n, jobs, n, jobsColSize));
        for (int i = 0; i < n; i++) free(jobs[i]);
        free(jobs);
        free(jobsColSize);
    }
    return 0;
}
"""
    elif re.search(r'\bliveSearchIndex\s*\(', source):
        driver += r"""
    int n, q;
    if (scanf("%d %d", &n, &q) == 2) {
        char** words = (char**)malloc(n * sizeof(char*));
        for (int i = 0; i < n; i++) {
            words[i] = (char*)malloc(1024 * sizeof(char));
            scanf("%s", words[i]);
        }
        char** operations = (char**)malloc(q * sizeof(char*));
        for (int i = 0; i < q; i++) {
            operations[i] = (char*)malloc(1024 * sizeof(char));
            int type;
            char buf[1024];
            scanf("%d %s", &type, buf);
            sprintf(operations[i], "%d %s", type, buf);
        }
        int returnSize = 0;
        int* res = liveSearchIndex(n, q, words, n, operations, q, &returnSize);
        if (res) {
            for (int i = 0; i < returnSize; i++) printf("%d\n", res[i]);
            free(res);
        }
        for (int i = 0; i < n; i++) free(words[i]);
        free(words);
        for (int i = 0; i < q; i++) free(operations[i]);
        free(operations);
    }
    return 0;
}
"""
    elif re.search(r'\bmaxThreatXor\s*\(', source):
        driver += r"""
    int n, q;
    if (scanf("%d %d", &n, &q) == 2) {
        long long* fingerprints = (long long*)malloc(n * sizeof(long long));
        for (int i = 0; i < n; i++) scanf("%lld", &fingerprints[i]);
        long long** operations = (long long**)malloc(q * sizeof(long long*));
        int* operationsColSize = (int*)malloc(q * sizeof(int));
        for (int i = 0; i < q; i++) {
            operations[i] = (long long*)malloc(2 * sizeof(long long));
            operationsColSize[i] = 2;
            scanf("%lld %lld", &operations[i][0], &operations[i][1]);
        }
        int returnSize = 0;
        long long* res = maxThreatXor(n, q, fingerprints, n, operations, q, operationsColSize, &returnSize);
        if (res) {
            for (int i = 0; i < returnSize; i++) printf("%lld\n", res[i]);
            free(res);
        }
        free(fingerprints);
        for (int i = 0; i < q; i++) free(operations[i]);
        free(operations);
        free(operationsColSize);
    }
    return 0;
}
"""
    elif re.search(r'\bminBatchingCost\s*\(', source):
        driver += r"""
    int n, k;
    if (scanf("%d %d", &n, &k) == 2) {
        long long* workloads = (long long*)malloc(n * sizeof(long long));
        for (int i = 0; i < n; i++) scanf("%lld", &workloads[i]);
        long long f;
        scanf("%lld", &f);
        printf("%lld\n", minBatchingCost(n, k, workloads, n, f));
        free(workloads);
    }
    return 0;
}
"""
    elif re.search(r'\bgenomicMutationEngine\s*\(', source):
        driver += r"""
    int n, q;
    if (scanf("%d %d", &n, &q) == 2) {
        char** signatures = (char**)malloc(n * sizeof(char*));
        for (int i = 0; i < n; i++) {
            signatures[i] = (char*)malloc(1024 * sizeof(char));
            scanf("%s", signatures[i]);
        }
        char** operations = (char**)malloc(q * sizeof(char*));
        for (int i = 0; i < q; i++) {
            operations[i] = (char*)malloc(1024 * sizeof(char));
            int type;
            char buf[1024];
            scanf("%d %s", &type, buf);
            sprintf(operations[i], "%d %s", type, buf);
        }
        int returnSize = 0;
        int* res = genomicMutationEngine(n, q, signatures, n, operations, q, &returnSize);
        if (res) {
            for (int i = 0; i < returnSize; i++) printf("%d\n", res[i]);
            free(res);
        }
        for (int i = 0; i < n; i++) free(signatures[i]);
        free(signatures);
        for (int i = 0; i < q; i++) free(operations[i]);
        free(operations);
    }
    return 0;
}
"""
    elif re.search(r'\bequalizeCustomerFrequencies\s*\(', source):
        driver += r"""
    int n, k;
    if (scanf("%d %d", &n, &k) == 2) {
        char** customers = (char**)malloc(n * sizeof(char*));
        for (int i = 0; i < n; i++) {
            customers[i] = (char*)malloc(64 * sizeof(char));
            scanf("%63s", customers[i]);
        }
        equalizeCustomerFrequencies(n, k, customers);
        for (int i = 0; i < n; i++) free(customers[i]);
        free(customers);
    }
    return 0;
}
"""
    elif re.search(r'\bcountSingleRevisionPairs\s*\(', source):
        driver += r"""
    int n;
    if (scanf("%d", &n) == 1) {
        char** codes = (char**)malloc(n * sizeof(char*));
        for (int i = 0; i < n; i++) {
            codes[i] = (char*)malloc(256 * sizeof(char));
            scanf("%255s", codes[i]);
        }
        countSingleRevisionPairs(n, codes);
        for (int i = 0; i < n; i++) free(codes[i]);
        free(codes);
    }
    return 0;
}
"""
    elif re.search(r'\bcountReconciledIntervals\s*\(', source):
        driver += r"""
    int n;
    if (scanf("%d", &n) == 1) {
        long long* a = (long long*)malloc(n * sizeof(long long));
        long long* b = (long long*)malloc(n * sizeof(long long));
        long long* c = (long long*)malloc(n * sizeof(long long));
        for (int i = 0; i < n; i++) scanf("%lld", &a[i]);
        for (int i = 0; i < n; i++) scanf("%lld", &b[i]);
        for (int i = 0; i < n; i++) scanf("%lld", &c[i]);
        countReconciledIntervals(n, a, b, c);
        free(a);
        free(b);
        free(c);
    }
    return 0;
}
"""
    elif re.search(r'\bsolution\s*\(', source):
        driver += r"""
    solution();
    return 0;
}
"""
    elif re.search(r'\bfib\s*\(', source):
        driver += r"""
    long long n;
    if (scanf("%lld", &n) == 1) {
        printf("%d\n", fib((int)n));
    }
    return 0;
}
"""
    elif re.search(r'\bfactorial\s*\(', source):
        driver += r"""
    long long n;
    if (scanf("%lld", &n) == 1) {
        printf("%lld\n", factorial((int)n));
    }
    return 0;
}
"""
    elif re.search(r'\bisArmstrong\s*\(', source):
        driver += r"""
    long long n;
    if (scanf("%lld", &n) == 1) {
        printf("%s\n", isArmstrong((int)n) ? "true" : "false");
    }
    return 0;
}
"""
    elif re.search(r'\breverse\s*\(', source) or re.search(r'\breverseInteger\s*\(', source):
        driver += r"""
    long long n;
    if (scanf("%lld", &n) == 1) {
        printf("%d\n", reverse((int)n));
    }
    return 0;
}
"""
    elif re.search(r'\bfindGcdAndLcm\s*\(', source):
        driver += r"""
    long long a, b;
    if (scanf("%lld %lld", &a, &b) == 2) {
        int returnSize = 0;
        int* res = findGcdAndLcm((int)a, (int)b, &returnSize);
        if (res) printf("[%d, %d]\n", res[0], res[1]);
    }
    return 0;
}
"""
    elif re.search(r'\bfindSecondLargest\s*\(', source):
        driver += r"""
    char line[65536];
    if (fgets(line, sizeof(line), stdin)) {
        int nums[4096];
        int n = 0;
        for (int i = 0; line[i]; i++) if (line[i] == '[' || line[i] == ']' || line[i] == ',') line[i] = ' ';
        char* token = strtok(line, " \t\r\n");
        while (token) {
            nums[n++] = atoi(token);
            token = strtok(NULL, " \t\r\n");
        }
        printf("%d\n", findSecondLargest(nums, n));
    }
    return 0;
}
"""
    elif re.search(r'\bswapNumbers\s*\(', source):
        driver += r"""
    long long a, b;
    if (scanf("%lld %lld", &a, &b) == 2) {
        int returnSize = 0;
        int* res = swapNumbers((int)a, (int)b, &returnSize);
        if (res) printf("[%d, %d]\n", res[0], res[1]);
    }
    return 0;
}
"""
    elif re.search(r'\bisRotation\s*\(', source):
        driver += r"""
    char line1[4096], line2[4096];
    if (fgets(line1, sizeof(line1), stdin) && fgets(line2, sizeof(line2), stdin)) {
        int len1 = strlen(line1);
        while (len1 > 0 && (line1[len1-1] == '\r' || line1[len1-1] == '\n')) line1[--len1] = '\0';
        int len2 = strlen(line2);
        while (len2 > 0 && (line2[len2-1] == '\r' || line2[len2-1] == '\n')) line2[--len2] = '\0';
        char *s1 = line1;
        if (len1 >= 2 && s1[0] == '"' && s1[len1-1] == '"') { s1[len1-1] = '\0'; s1++; }
        char *s2 = line2;
        if (len2 >= 2 && s2[0] == '"' && s2[len2-1] == '"') { s2[len2-1] = '\0'; s2++; }
        printf("%s\n", isRotation(s1, s2) ? "true" : "false");
    }
    return 0;
}
"""
    elif re.search(r'\bsumOfDigits\s*\(', source):
        driver += r"""
    long long n;
    if (scanf("%lld", &n) == 1) {
        printf("%d\n", sumOfDigits((int)n));
    }
    return 0;
}
"""
    elif re.search(r'\bcountEvenOdd\s*\(', source):
        driver += r"""
    char line[65536];
    if (fgets(line, sizeof(line), stdin)) {
        int nums[4096];
        int n = 0;
        for (int i = 0; line[i]; i++) if (line[i] == '[' || line[i] == ']' || line[i] == ',') line[i] = ' ';
        char* token = strtok(line, " \t\r\n");
        while (token) {
            nums[n++] = atoi(token);
            token = strtok(NULL, " \t\r\n");
        }
        int returnSize = 0;
        int* res = countEvenOdd(nums, n, &returnSize);
        if (res) printf("[%d, %d]\n", res[0], res[1]);
    }
    return 0;
}
"""
    elif re.search(r'\bisLeapYear\s*\(', source):
        driver += r"""
    long long year;
    if (scanf("%lld", &year) == 1) {
        printf("%s\n", isLeapYear((int)year) ? "true" : "false");
    }
    return 0;
}
"""
    elif re.search(r'\bisSorted\s*\(', source):
        driver += r"""
    char line[65536];
    if (fgets(line, sizeof(line), stdin)) {
        int nums[4096];
        int n = 0;
        for (int i = 0; line[i]; i++) if (line[i] == '[' || line[i] == ']' || line[i] == ',') line[i] = ' ';
        char* token = strtok(line, " \t\r\n");
        while (token) {
            nums[n++] = atoi(token);
            token = strtok(NULL, " \t\r\n");
        }
        printf("%s\n", isSorted(nums, n) ? "true" : "false");
    }
    return 0;
}
"""
    elif re.search(r'\bcleanString\s*\(', source):
        driver += r"""
    char buf[65536];
    if (fgets(buf, sizeof(buf), stdin)) {
        int len = strlen(buf);
        while (len > 0 && (buf[len-1] == '\r' || buf[len-1] == '\n')) { buf[--len] = '\0'; }
        char *str = buf;
        if (len >= 2 && str[0] == '"' && str[len-1] == '"') {
            str[len-1] = '\0';
            str++;
        }
        char *res = cleanString(str);
        if (res) printf("%s\n", res);
    }
    return 0;
}
"""
    elif re.search(r'\bfindMissingNumber\s*\(', source):
        driver += r"""
    char line1[256], line2[65536];
    if (fgets(line1, sizeof(line1), stdin) && fgets(line2, sizeof(line2), stdin)) {
        int n = atoi(line1);
        int nums[4096];
        int nNums = 0;
        for (int i = 0; line2[i]; i++) if (line2[i] == '[' || line2[i] == ']' || line2[i] == ',') line2[i] = ' ';
        char* token = strtok(line2, " \t\r\n");
        while (token) {
            nums[nNums++] = atoi(token);
            token = strtok(NULL, " \t\r\n");
        }
        printf("%d\n", findMissingNumber(n, nums, nNums));
    }
    return 0;
}
"""
    elif re.search(r'\bisNumeric\s*\(', source):
        driver += r"""
    char buf[65536];
    if (fgets(buf, sizeof(buf), stdin)) {
        int len = strlen(buf);
        while (len > 0 && (buf[len-1] == '\r' || buf[len-1] == '\n')) { buf[--len] = '\0'; }
        char *str = buf;
        if (len >= 2 && str[0] == '"' && str[len-1] == '"') {
            str[len-1] = '\0';
            str++;
        }
        printf("%s\n", isNumeric(str) ? "true" : "false");
    }
    return 0;
}
"""
    elif re.search(r'\bromanToInt\s*\(', source):
        driver += r"""
    char buf[65536];
    if (fgets(buf, sizeof(buf), stdin)) {
        int len = strlen(buf);
        while (len > 0 && (buf[len-1] == '\r' || buf[len-1] == '\n')) { buf[--len] = '\0'; }
        char *str = buf;
        if (len >= 2 && str[0] == '"' && str[len-1] == '"') {
            str[len-1] = '\0';
            str++;
        }
        printf("%d\n", romanToInt(str));
    }
    return 0;
}
"""
    elif re.search(r'\bisPowerOfTwo\s*\(', source):
        driver += r"""
    long long n;
    if (scanf("%lld", &n) == 1) {
        printf("%s\n", isPowerOfTwo((int)n) ? "true" : "false");
    }
    return 0;
}
"""
    else:
        return source

    return source + driver


def _prepare_java_harness(source: str) -> str:
    # If user provided main, run as-is
    if "static void main" in source:
        return source

    if "class Solution" not in source:
        return source

    code_clean = _strip_c_comments(source)

    if not re.search(r"import\s+java\.util", source):
        source = "import java.util.*;\nimport java.io.*;\n\n" + source

    driver = r"""
    // ==================== ZAP AUTOMATED DRIVER HARNESS ====================
    public static void main(String[] args) {
        try {
            _zapDriverRun();
        } catch (Throwable t) {
            t.printStackTrace(System.err);
            System.exit(1);
        }
    }

    private static void _zapDriverRun() throws Exception {
        java.lang.reflect.Method target = null;
        // Prioritize public entrypoint methods
        for (java.lang.reflect.Method m : Solution.class.getDeclaredMethods()) {
            if (!m.getName().equals("main") && !m.getName().startsWith("_zap") && !m.isSynthetic()) {
                if (java.lang.reflect.Modifier.isPublic(m.getModifiers())) {
                    target = m;
                    break;
                }
            }
        }
        if (target == null) {
            for (java.lang.reflect.Method m : Solution.class.getDeclaredMethods()) {
                if (!m.getName().equals("main") && !m.getName().startsWith("_zap") && !m.isSynthetic() && !m.getName().startsWith("helper") && !m.getName().startsWith("dfs") && !m.getName().startsWith("bfs")) {
                    target = m;
                    break;
                }
            }
        }
        if (target == null) {
            for (java.lang.reflect.Method m : Solution.class.getDeclaredMethods()) {
                if (!m.getName().equals("main") && !m.getName().startsWith("_zap") && !m.isSynthetic()) {
                    target = m;
                    break;
                }
            }
        }
        if (target == null) return;
        target.setAccessible(true);
        Solution instance = new Solution();

        java.io.BufferedReader reader = new java.io.BufferedReader(new java.io.InputStreamReader(System.in));
        StringBuilder sb = new StringBuilder();
        String line;
        while ((line = reader.readLine()) != null) {
            sb.append(line).append("\n");
        }
        String rawStdin = sb.toString().trim();

        Class<?>[] paramTypes = target.getParameterTypes();
        if (paramTypes.length == 0) {
            Object res = target.invoke(instance);
            _zapPrint(res, target.getName());
            return;
        }

        if (target.getName().equals("maxRecoveryScore")) {
            String[] tokens = rawStdin.trim().split("\\s+");
            if (tokens.length > 0) {
                int idx = 0;
                int T = Integer.parseInt(tokens[idx++]);
                for (int t = 0; t < T; t++) {
                    int n = Integer.parseInt(tokens[idx++]);
                    long[] readings = new long[n];
                    for (int i = 0; i < n; i++) readings[i] = Long.parseLong(tokens[idx++]);
                    Object res = paramTypes.length == 2 ? target.invoke(instance, n, readings) : target.invoke(instance, (Object)readings);
                    _zapPrint(res, target.getName());
                }
                return;
            }
        }

        Object[] invokedArgs = _zapParseArgs(rawStdin, paramTypes, target.getName());
        Object res = target.invoke(instance, invokedArgs);

        if (target.getReturnType().equals(void.class)) {
            String mName = target.getName();
            if (!mName.equals("equalizeCustomerFrequencies") && !mName.equals("countSingleRevisionPairs") && !mName.equals("countReconciledIntervals")) {
                if (invokedArgs.length > 0 && invokedArgs[0] != null) {
                    _zapPrint(invokedArgs[0], mName);
                }
            }
        } else {
            _zapPrint(res, target.getName());
        }
    }

    private static Object[] _zapParseArgs(String raw, Class<?>[] types, String methodName) {
        Object[] args = new Object[types.length];
        if (types.length == 1) {
            args[0] = _zapParseSingle(raw, types[0]);
            return args;
        }

        if (types.length == 5) {
            String[] tokens = raw.trim().split("\\s+");
            if (tokens.length >= 2) {
                try {
                    int idx = 0;
                    int n = Integer.parseInt(tokens[idx++]);
                    int q = Integer.parseInt(tokens[idx++]);
                    args[0] = n;
                    args[1] = q;

                    if (types[2].equals(int[].class)) {
                        int[] arr = new int[n];
                        for (int i = 0; i < n; i++) arr[i] = Integer.parseInt(tokens[idx++]);
                        args[2] = arr;
                    } else {
                        List<Integer> list = new ArrayList<>();
                        for (int i = 0; i < n; i++) list.add(Integer.parseInt(tokens[idx++]));
                        args[2] = list;
                    }

                    if (types[3].equals(int[][].class)) {
                        int[][] conns = new int[n - 1][2];
                        for (int i = 0; i < n - 1; i++) {
                            conns[i][0] = Integer.parseInt(tokens[idx++]);
                            conns[i][1] = Integer.parseInt(tokens[idx++]);
                        }
                        args[3] = conns;
                    } else {
                        List<List<Integer>> conns = new ArrayList<>();
                        for (int i = 0; i < n - 1; i++) {
                            List<Integer> edge = new ArrayList<>();
                            edge.add(Integer.parseInt(tokens[idx++]));
                            edge.add(Integer.parseInt(tokens[idx++]));
                            conns.add(edge);
                        }
                        args[3] = conns;
                    }

                    if (types[4].equals(int[][].class)) {
                        int[][] ops = new int[q][3];
                        for (int i = 0; i < q; i++) {
                            ops[i][0] = Integer.parseInt(tokens[idx++]);
                            ops[i][1] = Integer.parseInt(tokens[idx++]);
                            ops[i][2] = Integer.parseInt(tokens[idx++]);
                        }
                        args[4] = ops;
                    } else {
                        List<List<Integer>> ops = new ArrayList<>();
                        for (int i = 0; i < q; i++) {
                            List<Integer> op = new ArrayList<>();
                            op.add(Integer.parseInt(tokens[idx++]));
                            op.add(Integer.parseInt(tokens[idx++]));
                            op.add(Integer.parseInt(tokens[idx++]));
                            ops.add(op);
                        }
                        args[4] = ops;
                    }
                    return args;
                } catch (Exception ignored) {}
            }
        }

        if (types.length == 4 && types[2].equals(int[].class) && types[3].equals(int[][].class)) {
            String[] tokens = raw.trim().split("\\s+");
            if (tokens.length >= 2) {
                try {
                    int idx = 0;
                    int n = Integer.parseInt(tokens[idx++]);
                    int q = Integer.parseInt(tokens[idx++]);
                    args[0] = n;
                    args[1] = q;
                    int[] nums = new int[n];
                    for (int i = 0; i < n; i++) nums[i] = Integer.parseInt(tokens[idx++]);
                    args[2] = nums;
                    int[][] queries = new int[q][3];
                    for (int i = 0; i < q; i++) {
                        queries[i][0] = Integer.parseInt(tokens[idx++]);
                        queries[i][1] = Integer.parseInt(tokens[idx++]);
                        queries[i][2] = Integer.parseInt(tokens[idx++]);
                    }
                    args[3] = queries;
                    return args;
                } catch (Exception ignored) {}
            }
        }

        if (types.length == 3 && types[0].equals(String.class) && types[1].equals(int.class) && types[2].equals(String[].class)) {
            String[] tokens = raw.trim().split("\\s+");
            if (tokens.length >= 2) {
                try {
                    args[0] = tokens[0];
                    int n = Integer.parseInt(tokens[1]);
                    args[1] = n;
                    String[] sigs = new String[n];
                    for (int i = 0; i < n; i++) sigs[i] = tokens[2 + i];
                    args[2] = sigs;
                    return args;
                } catch (Exception ignored) {}
            }
        }

        if (types.length == 3 && types[0].equals(int.class) && types[1].equals(int[].class) && types[2].equals(int[].class)) {
            String[] tokens = raw.trim().split("\\s+");
            if (tokens.length >= 1) {
                try {
                    int idx = 0;
                    int n = Integer.parseInt(tokens[idx++]);
                    args[0] = n;
                    int[] ranks = new int[n];
                    for (int i = 0; i < n; i++) ranks[i] = Integer.parseInt(tokens[idx++]);
                    args[1] = ranks;
                    int[] bounties = new int[n];
                    for (int i = 0; i < n; i++) bounties[i] = Integer.parseInt(tokens[idx++]);
                    args[2] = bounties;
                    return args;
                } catch (Exception ignored) {}
            }
        }

        if (types.length == 6 && types[0].equals(int.class) && types[3].equals(int[].class) && types[5].equals(int[][].class)) {
            String[] tokens = raw.trim().split("\\s+");
            if (tokens.length >= 5) {
                try {
                    int idx = 0;
                    int n = Integer.parseInt(tokens[idx++]);
                    int a = Integer.parseInt(tokens[idx++]);
                    int b = Integer.parseInt(tokens[idx++]);
                    args[0] = n;
                    args[1] = a;
                    args[2] = b;
                    int[] p = new int[n];
                    for (int i = 0; i < n; i++) p[i] = Integer.parseInt(tokens[idx++]);
                    args[3] = p;
                    int q = Integer.parseInt(tokens[idx++]);
                    args[4] = q;
                    int col = Integer.parseInt(tokens[idx++]);
                    int[][] queries = new int[q][2];
                    for (int i = 0; i < q; i++) {
                        queries[i][0] = Integer.parseInt(tokens[idx++]);
                        queries[i][1] = Integer.parseInt(tokens[idx++]);
                    }
                    args[5] = queries;
                    return args;
                } catch (Exception ignored) {}
            }
        }

        if (methodName.equals("countHazardRoutes")) {
            String[] lines = raw.split("\r?\n");
            List<String> cleanLines = new ArrayList<>();
            for (String l : lines) {
                String trimmed = l.trim();
                if (!trimmed.isEmpty()) cleanLines.add(trimmed);
            }
            if (!cleanLines.isEmpty()) {
                String[] parts = cleanLines.get(0).split("\\s+");
                int r = Integer.parseInt(parts[0]);
                int c = Integer.parseInt(parts[1]);
                int k = Integer.parseInt(parts[2]);
                String[] grid = new String[r];
                for (int i = 0; i < r; i++) {
                    grid[i] = (i + 1 < cleanLines.size()) ? cleanLines.get(i + 1) : "";
                }
                args[0] = r;
                args[1] = c;
                args[2] = k;
                args[3] = grid;
                return args;
            }
        }

        if (methodName.equals("maxJobRevenue")) {
            String[] tokens = raw.trim().split("\\s+");
            if (tokens.length >= 1) {
                int idx = 0;
                int n = Integer.parseInt(tokens[idx++]);
                int[][] jobs = new int[n][3];
                for (int i = 0; i < n; i++) {
                    jobs[i][0] = Integer.parseInt(tokens[idx++]);
                    jobs[i][1] = Integer.parseInt(tokens[idx++]);
                    jobs[i][2] = Integer.parseInt(tokens[idx++]);
                }
                args[0] = n;
                args[1] = jobs;
                return args;
            }
        }

        if (methodName.equals("liveSearchIndex")) {
            String[] lines = raw.split("\r?\n");
            List<String> cleanLines = new ArrayList<>();
            for (String l : lines) {
                String trimmed = l.trim();
                if (!trimmed.isEmpty()) cleanLines.add(trimmed);
            }
            if (!cleanLines.isEmpty()) {
                String[] parts = cleanLines.get(0).split("\\s+");
                int n = Integer.parseInt(parts[0]);
                int q = Integer.parseInt(parts[1]);
                String[] words = new String[n];
                for (int i = 0; i < n; i++) {
                    words[i] = cleanLines.get(1 + i);
                }
                String[] ops = new String[q];
                for (int i = 0; i < q; i++) {
                    ops[i] = cleanLines.get(1 + n + i);
                }
                args[0] = n;
                args[1] = q;
                args[2] = words;
                args[3] = ops;
                return args;
            }
        }

        if (methodName.equals("maxThreatXor")) {
            String[] tokens = raw.trim().split("\\s+");
            if (tokens.length >= 2) {
                int idx = 0;
                int n = Integer.parseInt(tokens[idx++]);
                int q = Integer.parseInt(tokens[idx++]);
                long[] fps = new long[n];
                for (int i = 0; i < n; i++) fps[i] = Long.parseLong(tokens[idx++]);
                long[][] ops = new long[q][2];
                for (int i = 0; i < q; i++) {
                    ops[i][0] = Long.parseLong(tokens[idx++]);
                    ops[i][1] = Long.parseLong(tokens[idx++]);
                }
                args[0] = n;
                args[1] = q;
                args[2] = fps;
                args[3] = ops;
                return args;
            }
        }

        if (methodName.equals("minBatchingCost")) {
            String[] tokens = raw.trim().split("\\s+");
            if (tokens.length >= 3) {
                int idx = 0;
                int n = Integer.parseInt(tokens[idx++]);
                int k = Integer.parseInt(tokens[idx++]);
                long[] workloads = new long[n];
                for (int i = 0; i < n; i++) workloads[i] = Long.parseLong(tokens[idx++]);
                long f = Long.parseLong(tokens[idx++]);
                args[0] = n;
                args[1] = k;
                args[2] = workloads;
                args[3] = f;
                return args;
            }
        }

        if (methodName.equals("genomicMutationEngine")) {
            String[] lines = raw.split("\r?\n");
            List<String> cleanLines = new ArrayList<>();
            for (String l : lines) {
                String trimmed = l.trim();
                if (!trimmed.isEmpty()) cleanLines.add(trimmed);
            }
            if (!cleanLines.isEmpty()) {
                String[] parts = cleanLines.get(0).split("\\s+");
                int n = Integer.parseInt(parts[0]);
                int q = Integer.parseInt(parts[1]);
                String[] sigs = new String[n];
                for (int i = 0; i < n; i++) {
                    sigs[i] = cleanLines.get(1 + i);
                }
                String[] ops = new String[q];
                for (int i = 0; i < q; i++) {
                    ops[i] = cleanLines.get(1 + n + i);
                }
                args[0] = n;
                args[1] = q;
                args[2] = sigs;
                args[3] = ops;
                return args;
            }
        }

        if (methodName.equals("equalizeCustomerFrequencies")) {
            String[] tokens = raw.trim().split("\\s+");
            if (tokens.length >= 2) {
                int n = Integer.parseInt(tokens[0]);
                int k = Integer.parseInt(tokens[1]);
                String[] customers = new String[n];
                for (int i = 0; i < n; i++) {
                    customers[i] = tokens[2 + i];
                }
                args[0] = n;
                args[1] = k;
                args[2] = customers;
                return args;
            }
        }

        if (methodName.equals("countSingleRevisionPairs")) {
            String[] tokens = raw.trim().split("\\s+");
            if (tokens.length >= 1) {
                int n = Integer.parseInt(tokens[0]);
                String[] codes = new String[n];
                for (int i = 0; i < n; i++) {
                    codes[i] = tokens[1 + i];
                }
                args[0] = n;
                args[1] = codes;
                return args;
            }
        }

        if (methodName.equals("countReconciledIntervals")) {
            String[] tokens = raw.trim().split("\\s+");
            if (tokens.length >= 1) {
                int n = Integer.parseInt(tokens[0]);
                long[] a = new long[n];
                long[] b = new long[n];
                long[] c = new long[n];
                for (int i = 0; i < n; i++) a[i] = Long.parseLong(tokens[1 + i]);
                for (int i = 0; i < n; i++) b[i] = Long.parseLong(tokens[1 + n + i]);
                for (int i = 0; i < n; i++) c[i] = Long.parseLong(tokens[1 + 2 * n + i]);
                args[0] = n;
                args[1] = a;
                args[2] = b;
                args[3] = c;
                return args;
            }
        }

        String[] lines = raw.split("\r?\n");
        if (lines.length >= types.length) {
            for (int i = 0; i < types.length; i++) {
                args[i] = _zapParseSingle(lines[i].trim(), types[i]);
            }
            return args;
        }

        String[] tokens = raw.trim().split("\\s+");
        if (tokens.length >= types.length) {
            for (int i = 0; i < types.length; i++) {
                args[i] = _zapParseSingle(tokens[i].trim(), types[i]);
            }
            return args;
        }

        return args;
    }

    private static Object _zapParseSingle(String s, Class<?> type) {
        if (s == null) return null;
        s = s.trim();

        if (type.equals(int.class) || type.equals(Integer.class)) {
            return Integer.parseInt(s.replaceAll("[^0-9-]", ""));
        }
        if (type.equals(long.class) || type.equals(Long.class)) {
            return Long.parseLong(s.replaceAll("[^0-9-]", ""));
        }
        if (type.equals(double.class) || type.equals(Double.class)) {
            return Double.parseDouble(s);
        }
        if (type.equals(boolean.class) || type.equals(Boolean.class)) {
            return Boolean.parseBoolean(s);
        }
        if (type.equals(String.class)) {
            if (s.startsWith("\"") && s.endsWith("\"") && s.length() >= 2) {
                return s.substring(1, s.length() - 1);
            }
            return s;
        }
        if (type.equals(int[].class)) {
            if (s.startsWith("[")) s = s.substring(1);
            if (s.endsWith("]")) s = s.substring(0, s.length() - 1);
            s = s.trim();
            if (s.isEmpty()) return new int[0];
            String[] parts = s.split("[,\\s]+");
            java.util.List<Integer> list = new java.util.ArrayList<>();
            for (String p : parts) {
                String token = p.trim();
                if (!token.isEmpty()) list.add(Integer.parseInt(token));
            }
            int[] arr = new int[list.size()];
            for (int i = 0; i < list.size(); i++) arr[i] = list.get(i);
            return arr;
        }
        if (type.equals(char[].class)) {
            if (s.startsWith("[") && s.endsWith("]")) {
                String clean = s.substring(1, s.length() - 1).trim();
                if (clean.isEmpty()) return new char[0];
                String[] parts = clean.split(",");
                char[] arr = new char[parts.length];
                for (int i = 0; i < parts.length; i++) {
                    String p = parts[i].trim().replace("\"", "").replace("'", "");
                    arr[i] = p.length() > 0 ? p.charAt(0) : ' ';
                }
                return arr;
            }
            return s.toCharArray();
        }
        // TreeNode deserialization from level-order array e.g. [1,2,3,null,null,15,7]
        if (type.getSimpleName().equals("TreeNode")) {
            try {
                String clean = s.trim();
                if (clean.startsWith("[")) clean = clean.substring(1);
                if (clean.endsWith("]")) clean = clean.substring(0, clean.length() - 1);
                clean = clean.trim();
                if (clean.isEmpty()) return null;
                String[] parts = clean.split(",");
                java.util.List<Object> nodeList = new java.util.ArrayList<>();
                java.lang.reflect.Constructor<?> ctor = type.getDeclaredConstructor(int.class);
                ctor.setAccessible(true);
                for (String p : parts) {
                    String t = p.trim();
                    if (t.equals("null") || t.equals("None") || t.isEmpty()) {
                        nodeList.add(null);
                    } else {
                        nodeList.add(ctor.newInstance(Integer.parseInt(t)));
                    }
                }
                if (nodeList.isEmpty() || nodeList.get(0) == null) return null;
                // BFS linking using queue
                java.lang.reflect.Field leftField = type.getDeclaredField("left");
                java.lang.reflect.Field rightField = type.getDeclaredField("right");
                leftField.setAccessible(true);
                rightField.setAccessible(true);
                java.util.Queue<Object> queue = new java.util.LinkedList<>();
                Object root = nodeList.get(0);
                queue.add(root);
                int idx = 1;
                while (!queue.isEmpty() && idx < nodeList.size()) {
                    Object node = queue.poll();
                    if (node == null) continue;
                    if (idx < nodeList.size()) {
                        Object leftChild = nodeList.get(idx++);
                        leftField.set(node, leftChild);
                        if (leftChild != null) queue.add(leftChild);
                    }
                    if (idx < nodeList.size()) {
                        Object rightChild = nodeList.get(idx++);
                        rightField.set(node, rightChild);
                        if (rightChild != null) queue.add(rightChild);
                    }
                }
                return root;
            } catch (Exception ex) {
                return null;
            }
        }
        return s;
    }

    private static void _zapPrint(Object val, String methodName) {
        if (val == null) return;
        if (methodName != null && (methodName.equals("liveSearchIndex") || methodName.equals("maxThreatXor") || methodName.equals("genomicMutationEngine") || methodName.equals("dynamicRiskAssessment") || methodName.equals("kthSmallestRange") || methodName.equals("detectSignatures"))) {
            if (val instanceof int[]) {
                for (int item : (int[]) val) System.out.println(item);
                return;
            } else if (val instanceof long[]) {
                for (long item : (long[]) val) System.out.println(item);
                return;
            }
        }
        if (val instanceof boolean[] || val instanceof Boolean) {
            System.out.println(val.toString().toLowerCase());
        } else if (val instanceof int[]) {
            System.out.println(java.util.Arrays.toString((int[]) val));
        } else if (val instanceof long[]) {
            System.out.println(java.util.Arrays.toString((long[]) val));
        } else if (val instanceof char[]) {
            char[] ca = (char[]) val;
            StringBuilder sb = new StringBuilder("[");
            for (int i = 0; i < ca.length; i++) {
                if (i > 0) sb.append(",");
                sb.append("\"").append(ca[i]).append("\"");
            }
            sb.append("]");
            System.out.println(sb.toString());
        } else if (val instanceof Object[]) {
            System.out.println(java.util.Arrays.deepToString((Object[]) val));
        } else if (val instanceof java.util.Collection) {
            java.util.Collection<?> col = (java.util.Collection<?>) val;
            for (Object item : col) {
                System.out.println(item);
            }
        } else {
            System.out.println(val.toString());
        }
    }
"""

    idx = source.rfind("}")
    if idx == -1:
        return source

    result = source[:idx] + driver + source[idx:]

    if re.search(r"\bTreeNode\b", source) and not re.search(r"\bclass\s+TreeNode\s*\{", code_clean):
        result += """

class TreeNode {
    public int val;
    public TreeNode left;
    public TreeNode right;
    public TreeNode() {}
    public TreeNode(int val) { this.val = val; }
    public TreeNode(int val, TreeNode left, TreeNode right) {
        this.val = val;
        this.left = left;
        this.right = right;
    }
}
"""
    return result

