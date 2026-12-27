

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
