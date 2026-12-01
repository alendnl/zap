import re
from typing import Any, Dict, List, Optional
from executor.core.harness.schema import infer_c_schema, strip_c_comments


def _c_base_type(io_type: str) -> str:
    return {
        "int": "int",
        "long": "long long",
        "double": "double",
        "bool": "bool",
        "char": "char",
        "string": "char*",
        "TreeNode": "struct TreeNode*",
        "ListNode": "struct ListNode*",
    }[io_type]


def _c_extract_var(idx: int, io_type: str, val_expr: str) -> tuple[List[str], List[str]]:
    """Return (C setup statements, C call arguments) for one schema parameter."""
    v = f"_arg{idx}"
    s = f"_arg{idx}_sz"
    cs = f"_arg{idx}_csz"
    stmts: List[str] = []
    args: List[str] = []

    if io_type == "int":
        stmts.append(f"    int {v} = _zap_as_int({val_expr});\n")
        args.append(v)
    elif io_type == "long":
        stmts.append(f"    long long {v} = _zap_as_long({val_expr});\n")
        args.append(v)
    elif io_type == "double":
        stmts.append(f"    double {v} = _zap_as_double({val_expr});\n")
        args.append(v)
    elif io_type == "bool":
        stmts.append(f"    bool {v} = _zap_as_bool({val_expr});\n")
        args.append(v)
    elif io_type == "char":
        stmts.append(f"    char {v} = _zap_as_char({val_expr});\n")
        args.append(v)
    elif io_type == "string":
        stmts.append(f"    char* {v} = _zap_as_str({val_expr});\n")
        args.append(v)
    elif io_type == "TreeNode":
        stmts.append(f"    struct TreeNode* {v} = _zap_build_tree({val_expr});\n")
        args.append(v)
    elif io_type == "ListNode":
        stmts.append(f"    struct ListNode* {v} = _zap_build_list({val_expr});\n")
        args.append(v)
    elif io_type == "char[]":
        stmts.append(f"    int {s} = 0;\n")
        stmts.append(f"    char* {v} = _zap_as_char_arr({val_expr}, &{s});\n")
        args.extend([v, s])
    elif io_type.endswith("[][]"):
        base = io_type[:-4]
        ct = _c_base_type(base)
        stmts.append(f"    int {s} = 0;\n")
        stmts.append(f"    int* {cs} = NULL;\n")
        stmts.append(f"    {ct}** {v} = _zap_as_2d_{base}({val_expr}, &{s}, &{cs});\n")
        args.extend([v, s, cs])
    elif io_type.endswith("[]"):
        base = io_type[:-2]
        ct = _c_base_type(base)
        stmts.append(f"    int {s} = 0;\n")
        stmts.append(f"    {ct}* {v} = _zap_as_arr_{base}({val_expr}, &{s});\n")
        args.extend([v, s])
    return stmts, args


def _c_print_stmt(var_expr: str, io_type: str, size_expr: str, col_expr: str, output_format: str) -> str:
    is_lines = "1" if output_format == "LINES" else "0"
    if io_type == "int":
        return f'    printf("%d\\n", {var_expr});\n'
    if io_type == "long":
        return f'    printf("%lld\\n", {var_expr});\n'
    if io_type == "double":
        return f'    printf("%g\\n", {var_expr});\n'
    if io_type == "bool":
        return f'    printf("%s\\n", {var_expr} ? "true" : "false");\n'
    if io_type == "char":
        return f'    printf("%c\\n", {var_expr});\n'
    if io_type == "string":
        return f'    printf("%s\\n", {var_expr} ? {var_expr} : "");\n'
    if io_type == "TreeNode":
        return f"    _zap_print_tree({var_expr});\n"
    if io_type == "ListNode":
        return f"    _zap_print_list({var_expr});\n"
    if io_type == "char[]":
        return f"    _zap_print_arr_char({var_expr}, {size_expr}, {is_lines});\n"
    if io_type.endswith("[][]"):
        base = io_type[:-4]
        return f"    _zap_print_2d_{base}({var_expr}, {size_expr}, {col_expr});\n"
    if io_type.endswith("[]"):
        base = io_type[:-2]
        return f"    _zap_print_arr_{base}({var_expr}, {size_expr}, {is_lines});\n"
    return ""


def prepare_c_harness(source: str, io_schema: Optional[Dict[str, Any]] = None) -> str:
    if io_schema and io_schema.get("mode") == "PROGRAM":
        return source
    if "int main" in source or "main(" in source:
        return source

    schema = io_schema or infer_c_schema(source)
    if not schema:
        return source

    code_clean = strip_c_comments(source)
    schema_types = {p["type"] for p in schema.get("params", [])}
    if schema.get("returnType"):
        schema_types.add(schema["returnType"])

    needs_tree = ("TreeNode" in schema_types or bool(re.search(r"\bTreeNode\b", source))) and not re.search(
        r"\bstruct\s+TreeNode\s*\{", code_clean
    )
    needs_list = ("ListNode" in schema_types or bool(re.search(r"\bListNode\b", source))) and not re.search(
        r"\bstruct\s+ListNode\s*\{", code_clean
    )

    prelude = """#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <limits.h>
#include <stdbool.h>
#include <math.h>
#include <ctype.h>
#include <stdint.h>

"""
    if needs_tree:
        prelude += """struct TreeNode {
    int val;
    struct TreeNode *left;
    struct TreeNode *right;
};

"""
    if needs_list:
        prelude += """struct ListNode {
    int val;
    struct ListNode *next;
};

"""

    runtime = r"""

// ==================== ZAP AUTOMATED DRIVER HARNESS ====================
typedef enum { _ZJ_NULL, _ZJ_BOOL, _ZJ_INT, _ZJ_DBL, _ZJ_STR, _ZJ_ARR } _ZKind;

typedef struct _ZVal {
    _ZKind kind;
    bool b;
    long long i;
    double d;
    char* s;
    struct _ZVal* arr;
    int len;
} _ZVal;

static char* _zap_read_all(void) {
    size_t cap = 4096, len = 0;
    char* buf = (char*)malloc(cap);
    size_t n;
    while ((n = fread(buf + len, 1, cap - len - 1, stdin)) > 0) {
        len += n;
        if (cap - len - 1 < 1024) {
            cap *= 2;
            buf = (char*)realloc(buf, cap);
        }
    }
    buf[len] = '\0';
    return buf;
}

static void _zap_skip_ws(const char* src, size_t* p) {
    while (src[*p] == ' ' || src[*p] == '\t' || src[*p] == '\n' || src[*p] == '\r') (*p)++;
}

static char* _zap_parse_str(const char* src, size_t* p) {
    (*p)++; // '"'
    size_t cap = 64, len = 0;
    char* out = (char*)malloc(cap);
    while (src[*p]) {
        char c = src[(*p)++];
        if (c == '"') break;
        if (c == '\\' && src[*p]) {
            char e = src[(*p)++];
            if (e == 'n') c = '\n';
            else if (e == 'r') c = '\r';
            else if (e == 't') c = '\t';
            else if (e == 'b') c = '\b';
            else if (e == 'f') c = '\f';
            else c = e;
        }
        if (len + 2 >= cap) { cap *= 2; out = (char*)realloc(out, cap); }
        out[len++] = c;
    }
    out[len] = '\0';
    return out;
}

static _ZVal _zap_parse_val(const char* src, size_t* p) {
    _zap_skip_ws(src, p);
    _ZVal v;
    memset(&v, 0, sizeof(v));
    char c = src[*p];
    if (!c) { v.kind = _ZJ_NULL; return v; }
    if (c == '[') {
        v.kind = _ZJ_ARR;
        (*p)++;
        _zap_skip_ws(src, p);
        if (src[*p] == ']') { (*p)++; return v; }
        int cap = 8;
        v.arr = (_ZVal*)malloc(cap * sizeof(_ZVal));
        while (src[*p]) {
            if (v.len == cap) { cap *= 2; v.arr = (_ZVal*)realloc(v.arr, cap * sizeof(_ZVal)); }
            v.arr[v.len++] = _zap_parse_val(src, p);
            _zap_skip_ws(src, p);
            if (src[*p] == ',') (*p)++;
            else if (src[*p] == ']') { (*p)++; break; }
            else break;
        }
        return v;
    }
    if (c == '"') {
        v.kind = _ZJ_STR;
        v.s = _zap_parse_str(src, p);
        return v;
    }
    if (strncmp(src + *p, "true", 4) == 0) { v.kind = _ZJ_BOOL; v.b = true; *p += 4; return v; }
    if (strncmp(src + *p, "false", 5) == 0) { v.kind = _ZJ_BOOL; v.b = false; *p += 5; return v; }
    if (strncmp(src + *p, "null", 4) == 0) { v.kind = _ZJ_NULL; *p += 4; return v; }
    size_t start = *p;
    bool is_float = false;
    while (src[*p]) {
        char nc = src[*p];
        if (nc == '-' || nc == '+' || (nc >= '0' && nc <= '9')) (*p)++;
        else if (nc == '.' || nc == 'e' || nc == 'E') { is_float = true; (*p)++; }
        else break;
    }
    size_t tok_len = *p - start;
    if (tok_len > 0) {
        char* tmp = (char*)malloc(tok_len + 1);
        memcpy(tmp, src + start, tok_len);
        tmp[tok_len] = '\0';
        if (is_float) { v.kind = _ZJ_DBL; v.d = strtod(tmp, NULL); }
        else { v.kind = _ZJ_INT; v.i = strtoll(tmp, NULL, 10); v.d = (double)v.i; }
        free(tmp);
    }
    return v;
}

static int _zap_as_int(_ZVal v) { return (v.kind == _ZJ_DBL) ? (int)v.d : (int)v.i; }
static long long _zap_as_long(_ZVal v) { return (v.kind == _ZJ_DBL) ? (long long)v.d : v.i; }
static double _zap_as_double(_ZVal v) { return (v.kind == _ZJ_INT) ? (double)v.i : v.d; }
static bool _zap_as_bool(_ZVal v) { return v.b; }
static char _zap_as_char(_ZVal v) { return (v.s && v.s[0]) ? v.s[0] : '\0'; }
static char* _zap_as_str(_ZVal v) {
    if (!v.s) { char* e = (char*)malloc(1); e[0] = '\0'; return e; }
    size_t l = strlen(v.s);
    char* copy = (char*)malloc(l + 1);
    memcpy(copy, v.s, l + 1);
    return copy;
}

static char* _zap_as_char_arr(_ZVal v, int* sz) {
    *sz = v.len;
    char* out = (char*)malloc((v.len + 1) * sizeof(char));
    for (int i = 0; i < v.len; i++) out[i] = _zap_as_char(v.arr[i]);
    out[v.len] = '\0';
    return out;
}

static int* _zap_as_arr_int(_ZVal v, int* sz) {
    *sz = v.len;
    int* out = (int*)malloc((v.len > 0 ? v.len : 1) * sizeof(int));
    for (int i = 0; i < v.len; i++) out[i] = _zap_as_int(v.arr[i]);
    return out;
}
static long long* _zap_as_arr_long(_ZVal v, int* sz) {
    *sz = v.len;
    long long* out = (long long*)malloc((v.len > 0 ? v.len : 1) * sizeof(long long));
    for (int i = 0; i < v.len; i++) out[i] = _zap_as_long(v.arr[i]);
    return out;
}
static double* _zap_as_arr_double(_ZVal v, int* sz) {
    *sz = v.len;
    double* out = (double*)malloc((v.len > 0 ? v.len : 1) * sizeof(double));
    for (int i = 0; i < v.len; i++) out[i] = _zap_as_double(v.arr[i]);
    return out;
}
static bool* _zap_as_arr_bool(_ZVal v, int* sz) {
    *sz = v.len;
    bool* out = (bool*)malloc((v.len > 0 ? v.len : 1) * sizeof(bool));
    for (int i = 0; i < v.len; i++) out[i] = _zap_as_bool(v.arr[i]);
    return out;
}
static char** _zap_as_arr_string(_ZVal v, int* sz) {
    *sz = v.len;
    char** out = (char**)malloc((v.len > 0 ? v.len : 1) * sizeof(char*));
    for (int i = 0; i < v.len; i++) out[i] = _zap_as_str(v.arr[i]);
    return out;
}

static int** _zap_as_2d_int(_ZVal v, int* sz, int** col_sz) {
    *sz = v.len;
    int** out = (int**)malloc((v.len > 0 ? v.len : 1) * sizeof(int*));
    *col_sz = (int*)malloc((v.len > 0 ? v.len : 1) * sizeof(int));
    for (int i = 0; i < v.len; i++) out[i] = _zap_as_arr_int(v.arr[i], &(*col_sz)[i]);
    return out;
}
static long long** _zap_as_2d_long(_ZVal v, int* sz, int** col_sz) {
    *sz = v.len;
    long long** out = (long long**)malloc((v.len > 0 ? v.len : 1) * sizeof(long long*));
    *col_sz = (int*)malloc((v.len > 0 ? v.len : 1) * sizeof(int));
    for (int i = 0; i < v.len; i++) out[i] = _zap_as_arr_long(v.arr[i], &(*col_sz)[i]);
    return out;
}
static double** _zap_as_2d_double(_ZVal v, int* sz, int** col_sz) {
    *sz = v.len;
    double** out = (double**)malloc((v.len > 0 ? v.len : 1) * sizeof(double*));
    *col_sz = (int*)malloc((v.len > 0 ? v.len : 1) * sizeof(int));
    for (int i = 0; i < v.len; i++) out[i] = _zap_as_arr_double(v.arr[i], &(*col_sz)[i]);
    return out;
}
static bool** _zap_as_2d_bool(_ZVal v, int* sz, int** col_sz) {
    *sz = v.len;
    bool** out = (bool**)malloc((v.len > 0 ? v.len : 1) * sizeof(bool*));
    *col_sz = (int*)malloc((v.len > 0 ? v.len : 1) * sizeof(int));
    for (int i = 0; i < v.len; i++) out[i] = _zap_as_arr_bool(v.arr[i], &(*col_sz)[i]);
    return out;
}
static char*** _zap_as_2d_string(_ZVal v, int* sz, int** col_sz) {
    *sz = v.len;
    char*** out = (char***)malloc((v.len > 0 ? v.len : 1) * sizeof(char**));
    *col_sz = (int*)malloc((v.len > 0 ? v.len : 1) * sizeof(int));
    for (int i = 0; i < v.len; i++) out[i] = _zap_as_arr_string(v.arr[i], &(*col_sz)[i]);
    return out;
}

static void _zap_print_escaped_str(const char* s) {
    putchar('"');
    if (s) {
        for (size_t i = 0; s[i]; i++) {
            if (s[i] == '"') printf("\\\"");
            else if (s[i] == '\\') printf("\\\\");
            else if (s[i] == '\n') printf("\\n");
            else putchar(s[i]);
        }
    }
    putchar('"');
}

static void _zap_print_arr_int(const int* a, int sz, int lines) {
    if (lines) { for (int i = 0; i < sz; i++) printf("%d\n", a[i]); return; }
    putchar('[');
    for (int i = 0; i < sz; i++) printf("%s%d", i ? "," : "", a[i]);
    printf("]\n");
}
static void _zap_print_arr_long(const long long* a, int sz, int lines) {
    if (lines) { for (int i = 0; i < sz; i++) printf("%lld\n", a[i]); return; }
    putchar('[');
    for (int i = 0; i < sz; i++) printf("%s%lld", i ? "," : "", a[i]);
    printf("]\n");
}
static void _zap_print_arr_double(const double* a, int sz, int lines) {
    if (lines) { for (int i = 0; i < sz; i++) printf("%g\n", a[i]); return; }
    putchar('[');
    for (int i = 0; i < sz; i++) printf("%s%g", i ? "," : "", a[i]);
    printf("]\n");
}
static void _zap_print_arr_bool(const bool* a, int sz, int lines) {
    if (lines) { for (int i = 0; i < sz; i++) printf("%s\n", a[i] ? "true" : "false"); return; }
    putchar('[');
    for (int i = 0; i < sz; i++) printf("%s%s", i ? "," : "", a[i] ? "true" : "false");
    printf("]\n");
}
static void _zap_print_arr_char(const char* a, int sz, int lines) {
    if (lines) { for (int i = 0; i < sz; i++) printf("%c\n", a[i]); return; }
    putchar('[');
    for (int i = 0; i < sz; i++) printf("%s\"%c\"", i ? "," : "", a[i]);
    printf("]\n");
}
static void _zap_print_arr_string(char* const* a, int sz, int lines) {
    if (lines) { for (int i = 0; i < sz; i++) printf("%s\n", a[i] ? a[i] : ""); return; }
    putchar('[');
    for (int i = 0; i < sz; i++) { if (i) putchar(','); _zap_print_escaped_str(a[i]); }
    printf("]\n");
}
static void _zap_print_2d_int(int** a, int sz, const int* col_sz) {
    putchar('[');
    for (int i = 0; i < sz; i++) {
        if (i) putchar(',');
        putchar('[');
        for (int j = 0; j < col_sz[i]; j++) printf("%s%d", j ? "," : "", a[i][j]);
        putchar(']');
    }
    printf("]\n");
}
static void _zap_print_2d_long(long long** a, int sz, const int* col_sz) {
    putchar('[');
    for (int i = 0; i < sz; i++) {
        if (i) putchar(',');
        putchar('[');
        for (int j = 0; j < col_sz[i]; j++) printf("%s%lld", j ? "," : "", a[i][j]);
        putchar(']');
    }
    printf("]\n");
}
static void _zap_print_2d_double(double** a, int sz, const int* col_sz) {
    putchar('[');
    for (int i = 0; i < sz; i++) {
        if (i) putchar(',');
        putchar('[');
        for (int j = 0; j < col_sz[i]; j++) printf("%s%g", j ? "," : "", a[i][j]);
        putchar(']');
    }
    printf("]\n");
}
static void _zap_print_2d_bool(bool** a, int sz, const int* col_sz) {
    putchar('[');
    for (int i = 0; i < sz; i++) {
        if (i) putchar(',');
        putchar('[');
        for (int j = 0; j < col_sz[i]; j++) printf("%s%s", j ? "," : "", a[i][j] ? "true" : "false");
        putchar(']');
    }
    printf("]\n");
}
static void _zap_print_2d_string(char*** a, int sz, const int* col_sz) {
    putchar('[');
    for (int i = 0; i < sz; i++) {
        if (i) putchar(',');
        putchar('[');
        for (int j = 0; j < col_sz[i]; j++) { if (j) putchar(','); _zap_print_escaped_str(a[i][j]); }
        putchar(']');
    }
    printf("]\n");
}
"""

    if needs_tree or "TreeNode" in schema_types:
        runtime += r"""
static struct TreeNode* _zap_build_tree(_ZVal v) {
    if (v.kind != _ZJ_ARR || v.len == 0 || v.arr[0].kind == _ZJ_NULL) return NULL;
    struct TreeNode* root = (struct TreeNode*)malloc(sizeof(struct TreeNode));
    root->val = _zap_as_int(v.arr[0]); root->left = NULL; root->right = NULL;
    struct TreeNode** q = (struct TreeNode**)malloc((v.len + 2) * sizeof(struct TreeNode*));
    int head = 0, tail = 0, idx = 1;
    q[tail++] = root;
    while (head < tail && idx < v.len) {
        struct TreeNode* curr = q[head++];
        if (idx < v.len) {
            _ZVal lv = v.arr[idx++];
            if (lv.kind != _ZJ_NULL) {
                curr->left = (struct TreeNode*)malloc(sizeof(struct TreeNode));
                curr->left->val = _zap_as_int(lv); curr->left->left = NULL; curr->left->right = NULL;
                q[tail++] = curr->left;
            }
        }
        if (idx < v.len) {
            _ZVal rv = v.arr[idx++];
            if (rv.kind != _ZJ_NULL) {
                curr->right = (struct TreeNode*)malloc(sizeof(struct TreeNode));
                curr->right->val = _zap_as_int(rv); curr->right->left = NULL; curr->right->right = NULL;
                q[tail++] = curr->right;
            }
        }
    }
    free(q);
    return root;
}
static void _zap_print_tree(struct TreeNode* root) {
    if (!root) { printf("[]\n"); return; }
    int cap = 64, head = 0, tail = 0;
    struct TreeNode** q = (struct TreeNode**)malloc(cap * sizeof(struct TreeNode*));
    q[tail++] = root;
    while (head < tail) {
        struct TreeNode* n = q[head++];
        if (n) {
            if (tail + 2 >= cap) { cap *= 2; q = (struct TreeNode**)realloc(q, cap * sizeof(struct TreeNode*)); }
            q[tail++] = n->left;
            q[tail++] = n->right;
        }
    }
    int last = tail - 1;
    while (last >= 0 && q[last] == NULL) last--;
    putchar('[');
    for (int i = 0; i <= last; i++) {
        if (i) putchar(',');
        if (q[i]) printf("%d", q[i]->val);
        else printf("null");
    }
    printf("]\n");
    free(q);
}
"""
    if needs_list or "ListNode" in schema_types:
        runtime += r"""
static struct ListNode* _zap_build_list(_ZVal v) {
    if (v.kind != _ZJ_ARR || v.len == 0) return NULL;
    struct ListNode dummy; dummy.next = NULL;
    struct ListNode* curr = &dummy;
    for (int i = 0; i < v.len; i++) {
        struct ListNode* node = (struct ListNode*)malloc(sizeof(struct ListNode));
        node->val = _zap_as_int(v.arr[i]); node->next = NULL;
        curr->next = node; curr = node;
    }
    return dummy.next;
}
static void _zap_print_list(struct ListNode* head) {
    putchar('[');
    bool first = true;
    while (head) {
        if (!first) putchar(',');
        first = false;
        printf("%d", head->val);
        head = head->next;
    }
    printf("]\n");
}
"""

    params: List[Dict[str, str]] = schema.get("params", [])
    method_name = schema["methodName"]
    ret_type = schema.get("returnType", "void_stdout")
    out_fmt = schema.get("outputFormat", "JSON")
    mutate_idx = int(schema.get("mutateParamIndex") or 0)

    main_lines = [
        "\nint main(void) {\n",
        "    char* _raw = _zap_read_all();\n",
    ]

    if not params:
        if ret_type == "void_stdout":
            main_lines.append(f"    {method_name}();\n")
        elif ret_type.endswith("[][]"):
            ct = _c_base_type(ret_type[:-4])
            main_lines.append("    int _retSize = 0; int* _retColSizes = NULL;\n")
            main_lines.append(f"    {ct}** _res = {method_name}(&_retSize, &_retColSizes);\n")
            main_lines.append(_c_print_stmt("_res", ret_type, "_retSize", "_retColSizes", out_fmt))
        elif ret_type.endswith("[]"):
            ct = _c_base_type(ret_type[:-2])
            main_lines.append("    int _retSize = 0;\n")
            main_lines.append(f"    {ct}* _res = {method_name}(&_retSize);\n")
            main_lines.append(_c_print_stmt("_res", ret_type, "_retSize", "NULL", out_fmt))
        else:
            ct = _c_base_type(ret_type)
            main_lines.append(f"    {ct} _res = {method_name}();\n")
            main_lines.append(_c_print_stmt("_res", ret_type, "0", "NULL", out_fmt))
    else:
        if io_schema is not None:
            main_lines.append("    size_t _pos = 0;\n")
            main_lines.append("    _ZVal _root = _zap_parse_val(_raw, &_pos);\n")
        else:
            main_lines.append("    _ZVal _root; memset(&_root, 0, sizeof(_root)); _root.kind = _ZJ_ARR;\n")
            main_lines.append("    size_t _pos = 0; _zap_skip_ws(_raw, &_pos);\n")
            if len(params) == 1:
                main_lines.append("    _root.len = 1; _root.arr = (_ZVal*)malloc(sizeof(_ZVal));\n")
                main_lines.append("    if (_raw[_pos] == '[' || _raw[_pos] == '\"' || _raw[_pos] == 't' || _raw[_pos] == 'f' || _raw[_pos] == '-' || isdigit((unsigned char)_raw[_pos])) {\n")
                main_lines.append("        _root.arr[0] = _zap_parse_val(_raw, &_pos);\n")
                main_lines.append("    } else {\n")
                main_lines.append("        _root.arr[0].kind = _ZJ_STR; _root.arr[0].s = _raw;\n")
                main_lines.append("    }\n")
            else:
                main_lines.append("    _ZVal _parsed = _zap_parse_val(_raw, &_pos);\n")
                main_lines.append(f"    if (_parsed.kind == _ZJ_ARR && _parsed.len == {len(params)}) {{\n")
                main_lines.append("        _root = _parsed;\n")
                main_lines.append("    } else {\n")
                main_lines.append(f"        _root.arr = (_ZVal*)malloc({len(params)} * sizeof(_ZVal));\n")
                main_lines.append("        char* _save = NULL; char* _line = strtok_r(_raw, \"\\r\\n\", &_save);\n")
                main_lines.append(f"        while (_line && _root.len < {len(params)}) {{\n")
                main_lines.append("            size_t _lp = 0; _zap_skip_ws(_line, &_lp);\n")
                main_lines.append("            if (_line[_lp]) _root.arr[_root.len++] = _zap_parse_val(_line, &_lp);\n")
                main_lines.append("            _line = strtok_r(NULL, \"\\r\\n\", &_save);\n")
                main_lines.append("        }\n")
                main_lines.append("    }\n")

        all_call_args: List[str] = []
        for idx, p in enumerate(params):
            stmts, c_args = _c_extract_var(idx, p["type"], f"_root.arr[{idx}]")
            main_lines.extend(stmts)
            all_call_args.extend(c_args)

        if ret_type == "void_stdout":
            main_lines.append(f"    {method_name}({', '.join(all_call_args)});\n")
        elif ret_type == "void_inplace":
            main_lines.append(f"    {method_name}({', '.join(all_call_args)});\n")
            t_idx = mutate_idx if 0 <= mutate_idx < len(params) else 0
            t_type = params[t_idx]["type"]
            main_lines.append(_c_print_stmt(f"_arg{t_idx}", t_type, f"_arg{t_idx}_sz", f"_arg{t_idx}_csz", out_fmt))
        elif ret_type.endswith("[][]"):
            ct = _c_base_type(ret_type[:-4])
            main_lines.append("    int _retSize = 0; int* _retColSizes = NULL;\n")
            all_call_args.extend(["&_retSize", "&_retColSizes"])
            main_lines.append(f"    {ct}** _res = {method_name}({', '.join(all_call_args)});\n")
            main_lines.append(_c_print_stmt("_res", ret_type, "_retSize", "_retColSizes", out_fmt))
        elif ret_type.endswith("[]"):
            ct = _c_base_type(ret_type[:-2])
            main_lines.append("    int _retSize = 0;\n")
            all_call_args.append("&_retSize")
            main_lines.append(f"    {ct}* _res = {method_name}({', '.join(all_call_args)});\n")
            main_lines.append(_c_print_stmt("_res", ret_type, "_retSize", "NULL", out_fmt))
        else:
            ct = _c_base_type(ret_type)
            main_lines.append(f"    {ct} _res = {method_name}({', '.join(all_call_args)});\n")
            main_lines.append(_c_print_stmt("_res", ret_type, "0", "NULL", out_fmt))

    main_lines.append("    free(_raw);\n    return 0;\n}\n")
    return prelude + source + runtime + "".join(main_lines)
