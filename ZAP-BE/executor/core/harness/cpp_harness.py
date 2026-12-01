import re
from typing import Any, Dict, List, Optional
from executor.core.harness.schema import infer_cpp_schema, strip_c_comments


def _cpp_var_type(io_type: str) -> str:
    scalar = {
        "int": "int",
        "long": "long long",
        "double": "double",
        "bool": "bool",
        "char": "char",
        "string": "std::string",
        "TreeNode": "TreeNode*",
        "ListNode": "ListNode*",
    }
    if io_type in scalar:
        return scalar[io_type]
    if io_type.endswith("[][]"):
        return f"std::vector<std::vector<{scalar[io_type[:-4]]}>>"
    if io_type.endswith("[]"):
        return f"std::vector<{scalar[io_type[:-2]]}>"
    return "std::string"


def _cpp_extract_expr(io_type: str, val_expr: str) -> str:
    if io_type == "int":
        return f"_zap_as_int({val_expr})"
    if io_type == "long":
        return f"_zap_as_long({val_expr})"
    if io_type == "double":
        return f"_zap_as_double({val_expr})"
    if io_type == "bool":
        return f"_zap_as_bool({val_expr})"
    if io_type == "char":
        return f"_zap_as_char({val_expr})"
    if io_type == "string":
        return f"_zap_as_str({val_expr})"
    if io_type == "TreeNode":
        return f"_zap_build_tree({val_expr})"
    if io_type == "ListNode":
        return f"_zap_build_list({val_expr})"
    if io_type.endswith("[][]"):
        elem = io_type[:-2]
        return f"_zap_as_vec2d<{_cpp_var_type(elem[:-2])}>({val_expr}, [](const _ZapVal& v) {{ return {_cpp_extract_expr(elem[:-2], 'v')}; }})"
    if io_type.endswith("[]"):
        elem = io_type[:-2]
        return f"_zap_as_vec<{_cpp_var_type(elem)}>({val_expr}, [](const _ZapVal& v) {{ return {_cpp_extract_expr(elem, 'v')}; }})"
    return f"_zap_as_str({val_expr})"


def _cpp_print_stmt(var_name: str, io_type: str, output_format: str) -> str:
    is_lines = "true" if output_format == "LINES" else "false"
    if io_type == "TreeNode":
        return f"    _zap_print_tree({var_name});\n"
    if io_type == "ListNode":
        return f"    _zap_print_list({var_name});\n"
    if io_type == "bool":
        return f'    std::cout << ({var_name} ? "true" : "false") << "\\n";\n'
    if io_type in ("int", "long", "double", "char", "string"):
        return f'    std::cout << {var_name} << "\\n";\n'
    if io_type.endswith("[][]"):
        elem = io_type[:-4]
        return f"    _zap_print_vec2d({var_name}, {is_lines}, [](const {_cpp_var_type(elem)}& x) {{ _zap_print_elem_{elem}(x); }});\n"
    if io_type.endswith("[]"):
        elem = io_type[:-2]
        return f"    _zap_print_vec({var_name}, {is_lines}, [](const {_cpp_var_type(elem)}& x) {{ _zap_print_elem_{elem}(x); }});\n"
    return f'    std::cout << {var_name} << "\\n";\n'


def prepare_cpp_harness(source: str, io_schema: Optional[Dict[str, Any]] = None) -> str:
    if io_schema and io_schema.get("mode") == "PROGRAM":
        return source
    if "int main" in source or "main(" in source:
        return source
    if "class Solution" not in source:
        return source

    schema = io_schema or infer_cpp_schema(source)
    if not schema:
        return source

    code_clean = strip_c_comments(source)
    schema_types = {p["type"] for p in schema.get("params", [])}
    if schema.get("returnType"):
        schema_types.add(schema["returnType"])

    needs_tree = ("TreeNode" in schema_types or bool(re.search(r"\bTreeNode\b", source))) and not re.search(
        r"\b(struct|class)\s+TreeNode\s*\{", code_clean
    )
    needs_list = ("ListNode" in schema_types or bool(re.search(r"\bListNode\b", source))) and not re.search(
        r"\b(struct|class)\s+ListNode\s*\{", code_clean
    )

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
#include <cctype>
#include <cstdint>

using namespace std;

"""
    if needs_tree:
        prelude += """struct TreeNode {
    int val;
    TreeNode *left;
    TreeNode *right;
    TreeNode() : val(0), left(nullptr), right(nullptr) {}
    TreeNode(int x) : val(x), left(nullptr), right(nullptr) {}
    TreeNode(int x, TreeNode *left, TreeNode *right) : val(x), left(left), right(right) {}
};

"""
    if needs_list:
        prelude += """struct ListNode {
    int val;
    ListNode *next;
    ListNode() : val(0), next(nullptr) {}
    ListNode(int x) : val(x), next(nullptr) {}
    ListNode(int x, ListNode *next) : val(x), next(next) {}
};

"""

    runtime = r"""

// ==================== ZAP AUTOMATED DRIVER HARNESS ====================
struct _ZapVal {
    enum Kind { J_NULL, J_BOOL, J_INT, J_DBL, J_STR, J_ARR } kind = J_NULL;
    bool b = false;
    long long i = 0;
    double d = 0.0;
    std::string s;
    std::vector<_ZapVal> arr;
};

static void _zap_skip_ws(const std::string& src, size_t& p) {
    while (p < src.size() && (src[p] == ' ' || src[p] == '\t' || src[p] == '\n' || src[p] == '\r')) p++;
}

static std::string _zap_parse_str(const std::string& src, size_t& p) {
    p++; // '"'
    std::string out;
    while (p < src.size()) {
        char c = src[p++];
        if (c == '"') break;
        if (c == '\\' && p < src.size()) {
            char e = src[p++];
            if (e == '"' || e == '\\' || e == '/') out.push_back(e);
            else if (e == 'b') out.push_back('\b');
            else if (e == 'f') out.push_back('\f');
            else if (e == 'n') out.push_back('\n');
            else if (e == 'r') out.push_back('\r');
            else if (e == 't') out.push_back('\t');
            else out.push_back(e);
        } else {
            out.push_back(c);
        }
    }
    return out;
}

static _ZapVal _zap_parse_val(const std::string& src, size_t& p) {
    _zap_skip_ws(src, p);
    _ZapVal v;
    if (p >= src.size()) return v;
    char c = src[p];
    if (c == '[') {
        v.kind = _ZapVal::J_ARR;
        p++;
        _zap_skip_ws(src, p);
        if (p < src.size() && src[p] == ']') { p++; return v; }
        while (p < src.size()) {
            v.arr.push_back(_zap_parse_val(src, p));
            _zap_skip_ws(src, p);
            if (p < src.size() && src[p] == ',') p++;
            else if (p < src.size() && src[p] == ']') { p++; break; }
            else break;
        }
        return v;
    }
    if (c == '"') {
        v.kind = _ZapVal::J_STR;
        v.s = _zap_parse_str(src, p);
        return v;
    }
    if (src.compare(p, 4, "true") == 0) { v.kind = _ZapVal::J_BOOL; v.b = true; p += 4; return v; }
    if (src.compare(p, 5, "false") == 0) { v.kind = _ZapVal::J_BOOL; v.b = false; p += 5; return v; }
    if (src.compare(p, 4, "null") == 0) { v.kind = _ZapVal::J_NULL; p += 4; return v; }
    size_t start = p;
    bool is_float = false;
    while (p < src.size()) {
        char nc = src[p];
        if (nc == '-' || nc == '+' || (nc >= '0' && nc <= '9')) p++;
        else if (nc == '.' || nc == 'e' || nc == 'E') { is_float = true; p++; }
        else break;
    }
    std::string tok = src.substr(start, p - start);
    if (!tok.empty()) {
        if (is_float) { v.kind = _ZapVal::J_DBL; v.d = std::stod(tok); }
        else { v.kind = _ZapVal::J_INT; v.i = std::stoll(tok); v.d = (double)v.i; }
    }
    return v;
}

static int _zap_as_int(const _ZapVal& v) { return (v.kind == _ZapVal::J_DBL) ? (int)v.d : (int)v.i; }
static long long _zap_as_long(const _ZapVal& v) { return (v.kind == _ZapVal::J_DBL) ? (long long)v.d : v.i; }
static double _zap_as_double(const _ZapVal& v) { return (v.kind == _ZapVal::J_INT) ? (double)v.i : v.d; }
static bool _zap_as_bool(const _ZapVal& v) { return v.b; }
static char _zap_as_char(const _ZapVal& v) { return v.s.empty() ? '\0' : v.s[0]; }
static std::string _zap_as_str(const _ZapVal& v) { return v.s; }

template <typename T, typename Fn>
static std::vector<T> _zap_as_vec(const _ZapVal& v, Fn fn) {
    std::vector<T> out;
    out.reserve(v.arr.size());
    for (const auto& item : v.arr) out.push_back(fn(item));
    return out;
}

template <typename T, typename Fn>
static std::vector<std::vector<T>> _zap_as_vec2d(const _ZapVal& v, Fn fn) {
    std::vector<std::vector<T>> out;
    out.reserve(v.arr.size());
    for (const auto& row : v.arr) {
        std::vector<T> inner;
        inner.reserve(row.arr.size());
        for (const auto& item : row.arr) inner.push_back(fn(item));
        out.push_back(std::move(inner));
    }
    return out;
}

static void _zap_print_elem_int(int x) { std::cout << x; }
static void _zap_print_elem_long(long long x) { std::cout << x; }
static void _zap_print_elem_double(double x) { std::cout << x; }
static void _zap_print_elem_bool(bool x) { std::cout << (x ? "true" : "false"); }
static void _zap_print_elem_char(char x) { std::cout << '"' << x << '"'; }
static void _zap_print_elem_string(const std::string& x) {
    std::cout << '"';
    for (char c : x) {
        if (c == '"') std::cout << "\\\"";
        else if (c == '\\') std::cout << "\\\\";
        else if (c == '\n') std::cout << "\\n";
        else std::cout << c;
    }
    std::cout << '"';
}

template <typename T, typename Fn>
static void _zap_print_line_elem(const T& x, Fn fn) {
    fn(x);
}
template <typename Fn>
static void _zap_print_line_elem(const std::string& x, Fn) {
    std::cout << x;
}

template <typename T, typename Fn>
static void _zap_print_vec(const std::vector<T>& vec, bool lines, Fn fn) {
    if (lines) {
        for (const auto& x : vec) {
            _zap_print_line_elem(x, fn);
            std::cout << '\n';
        }
        return;
    }
    std::cout << '[';
    for (size_t i = 0; i < vec.size(); i++) {
        if (i > 0) std::cout << ',';
        fn(vec[i]);
    }
    std::cout << "]\n";
}

template <typename T, typename Fn>
static void _zap_print_vec2d(const std::vector<std::vector<T>>& vec, bool lines, Fn fn) {
    std::cout << '[';
    for (size_t i = 0; i < vec.size(); i++) {
        if (i > 0) std::cout << ',';
        std::cout << '[';
        for (size_t j = 0; j < vec[i].size(); j++) {
            if (j > 0) std::cout << ',';
            fn(vec[i][j]);
        }
        std::cout << ']';
    }
    std::cout << "]\n";
}
"""

    if needs_tree or "TreeNode" in schema_types:
        runtime += r"""
static TreeNode* _zap_build_tree(const _ZapVal& v) {
    if (v.kind != _ZapVal::J_ARR || v.arr.empty() || v.arr[0].kind == _ZapVal::J_NULL) return nullptr;
    TreeNode* root = new TreeNode((int)v.arr[0].i);
    std::queue<TreeNode*> q;
    q.push(root);
    size_t idx = 1;
    while (!q.empty() && idx < v.arr.size()) {
        TreeNode* curr = q.front(); q.pop();
        if (idx < v.arr.size()) {
            const auto& lv = v.arr[idx++];
            if (lv.kind != _ZapVal::J_NULL) {
                curr->left = new TreeNode((int)lv.i);
                q.push(curr->left);
            }
        }
        if (idx < v.arr.size()) {
            const auto& rv = v.arr[idx++];
            if (rv.kind != _ZapVal::J_NULL) {
                curr->right = new TreeNode((int)rv.i);
                q.push(curr->right);
            }
        }
    }
    return root;
}
static void _zap_print_tree(TreeNode* root) {
    if (!root) { std::cout << "[]\n"; return; }
    std::vector<std::string> out;
    std::queue<TreeNode*> q;
    q.push(root);
    while (!q.empty()) {
        TreeNode* n = q.front(); q.pop();
        if (!n) out.push_back("null");
        else { out.push_back(std::to_string(n->val)); q.push(n->left); q.push(n->right); }
    }
    while (!out.empty() && out.back() == "null") out.pop_back();
    std::cout << '[';
    for (size_t i = 0; i < out.size(); i++) {
        if (i > 0) std::cout << ',';
        std::cout << out[i];
    }
    std::cout << "]\n";
}
"""
    if needs_list or "ListNode" in schema_types:
        runtime += r"""
static ListNode* _zap_build_list(const _ZapVal& v) {
    if (v.kind != _ZapVal::J_ARR || v.arr.empty()) return nullptr;
    ListNode dummy(0);
    ListNode* curr = &dummy;
    for (const auto& item : v.arr) {
        curr->next = new ListNode((int)item.i);
        curr = curr->next;
    }
    return dummy.next;
}
static void _zap_print_list(ListNode* head) {
    std::cout << '[';
    bool first = true;
    while (head) {
        if (!first) std::cout << ',';
        first = false;
        std::cout << head->val;
        head = head->next;
    }
    std::cout << "]\n";
}
"""

    params: List[Dict[str, str]] = schema.get("params", [])
    method_name = schema["methodName"]
    ret_type = schema.get("returnType", "void_stdout")
    out_fmt = schema.get("outputFormat", "JSON")
    mutate_idx = int(schema.get("mutateParamIndex") or 0)

    main_lines = [
        "\nint main() {\n",
        "    std::ios::sync_with_stdio(false);\n",
        "    std::cin.tie(nullptr);\n",
        "    std::string _raw((std::istreambuf_iterator<char>(std::cin)), std::istreambuf_iterator<char>());\n",
        "    Solution _sol;\n",
    ]

    if not params:
        if ret_type in ("void_stdout", "void_inplace"):
            main_lines.append(f"    _sol.{method_name}();\n")
        else:
            main_lines.append(f"    auto _res = _sol.{method_name}();\n")
            main_lines.append(_cpp_print_stmt("_res", ret_type, out_fmt))
    else:
        if io_schema is not None:
            main_lines.append("    size_t _pos = 0;\n")
            main_lines.append("    _ZapVal _root = _zap_parse_val(_raw, _pos);\n")
            arg_names: List[str] = []
            for idx, p in enumerate(params):
                aname = f"_arg{idx}"
                arg_names.append(aname)
                main_lines.append(f"    {_cpp_var_type(p['type'])} {aname} = {_cpp_extract_expr(p['type'], f'_root.arr[{idx}]')};\n")
        else:
            main_lines.append("    _ZapVal _root;\n")
            main_lines.append("    _root.kind = _ZapVal::J_ARR;\n")
            main_lines.append("    size_t _pos = 0;\n")
            main_lines.append("    _zap_skip_ws(_raw, _pos);\n")
            if len(params) == 1:
                main_lines.append("    if (_pos < _raw.size() && (_raw[_pos] == '[' || _raw[_pos] == '\"' || _raw[_pos] == 't' || _raw[_pos] == 'f' || _raw[_pos] == '-' || std::isdigit((unsigned char)_raw[_pos]))) {\n")
                main_lines.append("        _root.arr.push_back(_zap_parse_val(_raw, _pos));\n")
                main_lines.append("    } else {\n")
                main_lines.append("        _ZapVal _sv; _sv.kind = _ZapVal::J_STR; _sv.s = _raw;\n")
                main_lines.append("        while (!_sv.s.empty() && (_sv.s.back() == '\\n' || _sv.s.back() == '\\r')) _sv.s.pop_back();\n")
                main_lines.append("        _root.arr.push_back(_sv);\n")
                main_lines.append("    }\n")
            else:
                main_lines.append("    _ZapVal _parsed = _zap_parse_val(_raw, _pos);\n")
                main_lines.append(f"    if (_parsed.kind == _ZapVal::J_ARR && _parsed.arr.size() == {len(params)}) {{\n")
                main_lines.append("        _root = std::move(_parsed);\n")
                main_lines.append("    } else {\n")
                main_lines.append("        std::istringstream _iss(_raw);\n")
                main_lines.append("        std::string _line;\n")
                main_lines.append("        while (std::getline(_iss, _line)) {\n")
                main_lines.append("            if (_line.find_first_not_of(\" \\t\\r\\n\") == std::string::npos) continue;\n")
                main_lines.append("            size_t _lp = 0;\n")
                main_lines.append("            _root.arr.push_back(_zap_parse_val(_line, _lp));\n")
                main_lines.append("        }\n")
                main_lines.append("    }\n")
            arg_names = []
            for idx, p in enumerate(params):
                aname = f"_arg{idx}"
                arg_names.append(aname)
                main_lines.append(f"    {_cpp_var_type(p['type'])} {aname} = {_cpp_extract_expr(p['type'], f'_root.arr[{idx}]')};\n")

        call_args = ", ".join(arg_names)
        if ret_type == "void_stdout":
            main_lines.append(f"    _sol.{method_name}({call_args});\n")
        elif ret_type == "void_inplace":
            main_lines.append(f"    _sol.{method_name}({call_args});\n")
            target_arg = arg_names[mutate_idx] if 0 <= mutate_idx < len(arg_names) else arg_names[0]
            target_type = params[mutate_idx]["type"] if 0 <= mutate_idx < len(params) else params[0]["type"]
            main_lines.append(_cpp_print_stmt(target_arg, target_type, out_fmt))
        else:
            main_lines.append(f"    auto _res = _sol.{method_name}({call_args});\n")
            main_lines.append(_cpp_print_stmt("_res", ret_type, out_fmt))

    main_lines.append("    return 0;\n}\n")
    return prelude + source + runtime + "".join(main_lines)
