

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
