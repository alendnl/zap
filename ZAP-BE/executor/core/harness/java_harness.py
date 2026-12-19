import json
import re
from typing import Any, Dict, Optional
from executor.core.harness.schema import strip_c_comments


def prepare_java_harness(source: str, io_schema: Optional[Dict[str, Any]] = None) -> str:
    if io_schema and io_schema.get("mode") == "PROGRAM":
        return source
    if "static void main" in source or "class Solution" not in source:
        return source

    code_clean = strip_c_comments(source)
    if not re.search(r"import\s+java\.util", source):
        source = "import java.util.*;\nimport java.io.*;\n\n" + source

    schema_types = {p["type"] for p in (io_schema or {}).get("params", [])}
    if io_schema and io_schema.get("returnType"):
        schema_types.add(io_schema["returnType"])

    needs_tree = ("TreeNode" in schema_types or bool(re.search(r"\bTreeNode\b", source))) and not re.search(
        r"\bclass\s+TreeNode\s*\{", code_clean
    )
    needs_list = ("ListNode" in schema_types or bool(re.search(r"\bListNode\b", source))) and not re.search(
        r"\bclass\s+ListNode\s*\{", code_clean
    )

    has_schema = io_schema is not None
    preferred_method = (io_schema or {}).get("methodName") or ""
    param_types_list = [p["type"] for p in (io_schema or {}).get("params", [])]
    return_type = (io_schema or {}).get("returnType") or ""
    mutate_idx = int((io_schema or {}).get("mutateParamIndex") or 0)
    output_format = (io_schema or {}).get("outputFormat") or "JSON"

    java_schema_array = ", ".join(f'"{t}"' for t in param_types_list)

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

    private static final boolean _ZAP_HAS_SCHEMA = __HAS_SCHEMA__;
    private static final String _ZAP_METHOD_NAME = __METHOD_NAME__;
    private static final String[] _ZAP_PARAM_TYPES = new String[]{__PARAM_TYPES__};
    private static final String _ZAP_RETURN_TYPE = __RETURN_TYPE__;
    private static final int _ZAP_MUTATE_IDX = __MUTATE_IDX__;
    private static final String _ZAP_OUTPUT_FORMAT = __OUTPUT_FORMAT__;

    private static java.lang.reflect.Method _zapFindTargetMethod() {
        java.lang.reflect.Method[] declared = Solution.class.getDeclaredMethods();
        if (_ZAP_HAS_SCHEMA && !_ZAP_METHOD_NAME.isEmpty()) {
            for (java.lang.reflect.Method m : declared) {
                if (m.getName().equals(_ZAP_METHOD_NAME) && !m.isSynthetic()) return m;
            }
        }
        for (java.lang.reflect.Method m : declared) {
            if (!m.getName().equals("main") && !m.getName().startsWith("_zap") && !m.isSynthetic()) {
                if (m.getName().equals("solve")) return m;
            }
        }
        for (java.lang.reflect.Method m : declared) {
            if (!m.getName().equals("main") && !m.getName().startsWith("_zap") && !m.isSynthetic()) {
                if (java.lang.reflect.Modifier.isPublic(m.getModifiers())) return m;
            }
        }
        for (java.lang.reflect.Method m : declared) {
            if (!m.getName().equals("main") && !m.getName().startsWith("_zap") && !m.isSynthetic()) {
                return m;
            }
        }
        return null;
    }

    private static void _zapDriverRun() throws Exception {
        java.lang.reflect.Method target = _zapFindTargetMethod();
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

        Class<?>[] paramClasses = target.getParameterTypes();
        java.lang.reflect.Type[] genericTypes = target.getGenericParameterTypes();
        if (paramClasses.length == 0) {
            Object res = target.invoke(instance);
            if (!_ZAP_HAS_SCHEMA || !_ZAP_RETURN_TYPE.equals("void_stdout")) {
                _zapPrint(res, _ZAP_OUTPUT_FORMAT, _ZAP_RETURN_TYPE);
            }
            return;
        }

        Object[] invokedArgs = _zapParseArgs(rawStdin, paramClasses, genericTypes);
        Object res = target.invoke(instance, invokedArgs);

        if (_ZAP_HAS_SCHEMA) {
            if (_ZAP_RETURN_TYPE.equals("void_stdout")) {
                return;
            }
            if (_ZAP_RETURN_TYPE.equals("void_inplace")) {
                if (_ZAP_MUTATE_IDX >= 0 && _ZAP_MUTATE_IDX < invokedArgs.length) {
                    _zapPrint(invokedArgs[_ZAP_MUTATE_IDX], _ZAP_OUTPUT_FORMAT, "");
                }
                return;
            }
            _zapPrint(res, _ZAP_OUTPUT_FORMAT, _ZAP_RETURN_TYPE);
        } else {
            if (target.getReturnType().equals(void.class)) {
                if (invokedArgs.length > 0 && invokedArgs[0] != null) {
                    _zapPrint(invokedArgs[0], "JSON", "");
                }
            } else {
                _zapPrint(res, "JSON", "");
            }
        }
    }

    private static final class _ZapJsonParser {
        private final String src;
        private int pos = 0;

        _ZapJsonParser(String src) {
            this.src = src;
        }

        void skipWs() {
            while (pos < src.length()) {
                char c = src.charAt(pos);
                if (c == ' ' || c == '\t' || c == '\n' || c == '\r') pos++;
                else break;
            }
        }

        Object parseValue() {
            skipWs();
            if (pos >= src.length()) return null;
            char c = src.charAt(pos);
            if (c == '[') return parseArray();
            if (c == '"') return parseString();
            if (c == 't') { pos += 4; return Boolean.TRUE; }
            if (c == 'f') { pos += 5; return Boolean.FALSE; }
            if (c == 'n') { pos += 4; return null; }
            return parseNumber();
        }

        List<Object> parseArray() {
            pos++; // '['
            List<Object> list = new ArrayList<>();
            skipWs();
            if (pos < src.length() && src.charAt(pos) == ']') {
                pos++;
                return list;
            }
            while (pos < src.length()) {
                list.add(parseValue());
                skipWs();
                if (pos < src.length() && src.charAt(pos) == ',') {
                    pos++;
                } else if (pos < src.length() && src.charAt(pos) == ']') {
                    pos++;
                    break;
                } else {
                    break;
                }
            }
            return list;
        }

        String parseString() {
            pos++; // '"'
            StringBuilder out = new StringBuilder();
            while (pos < src.length()) {
                char c = src.charAt(pos++);
                if (c == '"') break;
                if (c == '\\' && pos < src.length()) {
                    char esc = src.charAt(pos++);
                    if (esc == '"' || esc == '\\' || esc == '/') out.append(esc);
                    else if (esc == 'b') out.append('\b');
                    else if (esc == 'f') out.append('\f');
                    else if (esc == 'n') out.append('\n');
                    else if (esc == 'r') out.append('\r');
                    else if (esc == 't') out.append('\t');
                    else if (esc == 'u' && pos + 4 <= src.length()) {
                        out.append((char) Integer.parseInt(src.substring(pos, pos + 4), 16));
                        pos += 4;
                    } else out.append(esc);
                } else {
                    out.append(c);
                }
            }
            return out.toString();
        }

        Number parseNumber() {
            int start = pos;
            boolean isFloat = false;
            while (pos < src.length()) {
                char c = src.charAt(pos);
                if (c == '-' || c == '+' || (c >= '0' && c <= '9')) {
                    pos++;
                } else if (c == '.' || c == 'e' || c == 'E') {
                    isFloat = true;
                    pos++;
                } else {
                    break;
                }
            }
            String num = src.substring(start, pos);
            if (isFloat) return Double.parseDouble(num);
            return Long.parseLong(num);
        }
    }

    private static Object[] _zapParseArgs(String raw, Class<?>[] types, java.lang.reflect.Type[] genericTypes) {
        Object[] args = new Object[types.length];
        if (_ZAP_HAS_SCHEMA) {
            Object parsed = new _ZapJsonParser(raw).parseValue();
            if (!(parsed instanceof List)) {
                throw new IllegalArgumentException("Expected JSON array input for schema-driven method");
            }
            List<?> rawList = (List<?>) parsed;
            if (rawList.size() != _ZAP_PARAM_TYPES.length) {
                throw new IllegalArgumentException("Argument count mismatch: expected " + _ZAP_PARAM_TYPES.length + ", got " + rawList.size());
            }
            for (int i = 0; i < types.length; i++) {
                args[i] = _zapConvertFromJson(rawList.get(i), _ZAP_PARAM_TYPES[i], types[i], genericTypes[i]);
            }
            return args;
        }

        if (types.length == 1) {
            args[0] = _zapParseSingleFallback(raw, types[0], genericTypes[0]);
            return args;
        }

        if (raw.startsWith("[")) {
            Object parsed = new _ZapJsonParser(raw).parseValue();
            if (parsed instanceof List && ((List<?>) parsed).size() == types.length) {
                List<?> rawList = (List<?>) parsed;
                for (int i = 0; i < types.length; i++) {
                    args[i] = _zapConvertFromJson(rawList.get(i), "", types[i], genericTypes[i]);
                }
                return args;
            }
        }

        String[] lines = raw.split("\r?\n");
        if (lines.length >= types.length) {
            for (int i = 0; i < types.length; i++) {
                args[i] = _zapParseSingleFallback(lines[i].trim(), types[i], genericTypes[i]);
            }
            return args;
        }
        String[] tokens = raw.trim().split("\\s+");
        for (int i = 0; i < Math.min(tokens.length, types.length); i++) {
            args[i] = _zapParseSingleFallback(tokens[i], types[i], genericTypes[i]);
        }
        return args;
    }

    private static Object _zapParseSingleFallback(String raw, Class<?> t, java.lang.reflect.Type gt) {
        String s = raw.trim();
        if (s.startsWith("[") || s.startsWith("\"") || s.equals("true") || s.equals("false") || s.equals("null")) {
            Object parsed = new _ZapJsonParser(s).parseValue();
            return _zapConvertFromJson(parsed, "", t, gt);
        }
        if (t == int.class || t == Integer.class) return Integer.parseInt(s);
        if (t == long.class || t == Long.class) return Long.parseLong(s);
        if (t == double.class || t == Double.class) return Double.parseDouble(s);
        if (t == boolean.class || t == Boolean.class) return Boolean.parseBoolean(s);
        if (t == char.class || t == Character.class) return s.isEmpty() ? '\0' : s.charAt(0);
        return s;
    }

    @SuppressWarnings("unchecked")
    private static Object _zapConvertList(Object val, String ioType, java.lang.reflect.Type gt) {
        String gStr = gt == null ? "" : gt.getTypeName();
        List<?> src = (List<?>) val;
        if (ioType.endsWith("[][]") || gStr.contains("java.util.List<java.util.List<")) {
            String innerType = ioType.endsWith("[][]") ? ioType.substring(0, ioType.length() - 2) : "";
            java.lang.reflect.Type innerGt = null;
            if (gt instanceof java.lang.reflect.ParameterizedType) {
                java.lang.reflect.Type[] args = ((java.lang.reflect.ParameterizedType) gt).getActualTypeArguments();
                if (args.length > 0) innerGt = args[0];
            }
            List<Object> out = new ArrayList<>(src.size());
            for (Object row : src) out.add(_zapConvertList(row, innerType, innerGt));
            return out;
        }
        boolean asInt = ioType.equals("int[]") || gStr.contains("Integer");
        boolean asDouble = ioType.equals("double[]") || gStr.contains("Double");
        List<Object> out = new ArrayList<>(src.size());
        for (Object item : src) {
            if (asInt && item instanceof Number) out.add(((Number) item).intValue());
            else if (asDouble && item instanceof Number) out.add(((Number) item).doubleValue());
            else out.add(item);
        }
        return out;
    }

    @SuppressWarnings("unchecked")
    private static Object _zapConvertFromJson(Object val, String ioType, Class<?> cls, java.lang.reflect.Type gt) {
        if (ioType.equals("TreeNode") || cls.getSimpleName().equals("TreeNode")) {
            return _zapBuildTree((List<Object>) val);
        }
        if (ioType.equals("ListNode") || cls.getSimpleName().equals("ListNode")) {
            return _zapBuildList((List<Object>) val);
        }
        if (cls == int.class) return ((Number) val).intValue();
        if (cls == Integer.class) return val == null ? null : ((Number) val).intValue();
        if (cls == long.class || cls == Long.class) return ((Number) val).longValue();
        if (cls == double.class || cls == Double.class) return ((Number) val).doubleValue();
        if (cls == boolean.class || cls == Boolean.class) return (Boolean) val;
        if (cls == char.class || cls == Character.class) {
            String s = val == null ? "" : val.toString();
            return s.isEmpty() ? '\0' : s.charAt(0);
        }
        if (cls == String.class) return val == null ? "" : val.toString();

        if (cls == int[].class) {
            List<?> arr = (List<?>) val;
            int[] out = new int[arr.size()];
            for (int i = 0; i < arr.size(); i++) out[i] = ((Number) arr.get(i)).intValue();
            return out;
        }
        if (cls == Integer[].class) {
            List<?> arr = (List<?>) val;
            Integer[] out = new Integer[arr.size()];
            for (int i = 0; i < arr.size(); i++) out[i] = arr.get(i) == null ? null : ((Number) arr.get(i)).intValue();
            return out;
        }
        if (cls == long[].class) {
            List<?> arr = (List<?>) val;
            long[] out = new long[arr.size()];
            for (int i = 0; i < arr.size(); i++) out[i] = ((Number) arr.get(i)).longValue();
            return out;
        }
        if (cls == double[].class) {
            List<?> arr = (List<?>) val;
            double[] out = new double[arr.size()];
            for (int i = 0; i < arr.size(); i++) out[i] = ((Number) arr.get(i)).doubleValue();
            return out;
        }
        if (cls == boolean[].class) {
            List<?> arr = (List<?>) val;
            boolean[] out = new boolean[arr.size()];
            for (int i = 0; i < arr.size(); i++) out[i] = (Boolean) arr.get(i);
            return out;
        }
        if (cls == char[].class) {
            List<?> arr = (List<?>) val;
            char[] out = new char[arr.size()];
            for (int i = 0; i < arr.size(); i++) {
                String s = arr.get(i).toString();
                out[i] = s.isEmpty() ? '\0' : s.charAt(0);
            }
            return out;
        }
        if (cls == String[].class) {
            List<?> arr = (List<?>) val;
            String[] out = new String[arr.size()];
            for (int i = 0; i < arr.size(); i++) out[i] = arr.get(i) == null ? "" : arr.get(i).toString();
            return out;
        }
        if (cls == int[][].class) {
            List<?> rows = (List<?>) val;
            int[][] out = new int[rows.size()][];
            for (int i = 0; i < rows.size(); i++) out[i] = (int[]) _zapConvertFromJson(rows.get(i), "", int[].class, null);
            return out;
        }
        if (cls == Integer[][].class) {
            List<?> rows = (List<?>) val;
            Integer[][] out = new Integer[rows.size()][];
            for (int i = 0; i < rows.size(); i++) out[i] = (Integer[]) _zapConvertFromJson(rows.get(i), "", Integer[].class, null);
            return out;
        }
        if (cls == long[][].class) {
            List<?> rows = (List<?>) val;
            long[][] out = new long[rows.size()][];
            for (int i = 0; i < rows.size(); i++) out[i] = (long[]) _zapConvertFromJson(rows.get(i), "", long[].class, null);
            return out;
        }
        if (cls == double[][].class) {
            List<?> rows = (List<?>) val;
            double[][] out = new double[rows.size()][];
            for (int i = 0; i < rows.size(); i++) out[i] = (double[]) _zapConvertFromJson(rows.get(i), "", double[].class, null);
            return out;
        }
        if (cls == boolean[][].class) {
            List<?> rows = (List<?>) val;
            boolean[][] out = new boolean[rows.size()][];
            for (int i = 0; i < rows.size(); i++) out[i] = (boolean[]) _zapConvertFromJson(rows.get(i), "", boolean[].class, null);
            return out;
        }
        if (cls == char[][].class) {
            List<?> rows = (List<?>) val;
            char[][] out = new char[rows.size()][];
            for (int i = 0; i < rows.size(); i++) out[i] = (char[]) _zapConvertFromJson(rows.get(i), "", char[].class, null);
            return out;
        }
        if (cls == String[][].class) {
            List<?> rows = (List<?>) val;
            String[][] out = new String[rows.size()][];
            for (int i = 0; i < rows.size(); i++) out[i] = (String[]) _zapConvertFromJson(rows.get(i), "", String[].class, null);
            return out;
        }
        if (List.class.isAssignableFrom(cls)) {
            return _zapConvertList(val, ioType, gt);
        }
        return val;
    }

    private static Object _zapBuildTree(List<Object> vals) {
        if (vals == null || vals.isEmpty() || vals.get(0) == null) return null;
        try {
            Class<?> tc = Class.forName("TreeNode");
            java.lang.reflect.Constructor<?> ctor = tc.getConstructor(int.class);
            Object root = ctor.newInstance(((Number) vals.get(0)).intValue());
            Queue<Object> q = new LinkedList<>();
            q.add(root);
            int idx = 1;
            java.lang.reflect.Field leftF = tc.getField("left");
            java.lang.reflect.Field rightF = tc.getField("right");
            while (!q.isEmpty() && idx < vals.size()) {
                Object curr = q.poll();
                if (idx < vals.size()) {
                    Object v = vals.get(idx++);
                    if (v != null) {
                        Object ln = ctor.newInstance(((Number) v).intValue());
                        leftF.set(curr, ln);
                        q.add(ln);
                    }
                }
                if (idx < vals.size()) {
                    Object v = vals.get(idx++);
                    if (v != null) {
                        Object rn = ctor.newInstance(((Number) v).intValue());
                        rightF.set(curr, rn);
                        q.add(rn);
                    }
                }
            }
            return root;
        } catch (Exception ex) {
            return null;
        }
    }

    private static Object _zapBuildList(List<Object> vals) {
        if (vals == null || vals.isEmpty()) return null;
        try {
            Class<?> lc = Class.forName("ListNode");
            java.lang.reflect.Constructor<?> ctor = lc.getConstructor(int.class);
            java.lang.reflect.Field nextF = lc.getField("next");
            Object head = ctor.newInstance(((Number) vals.get(0)).intValue());
            Object curr = head;
            for (int i = 1; i < vals.size(); i++) {
                Object nxt = ctor.newInstance(((Number) vals.get(i)).intValue());
                nextF.set(curr, nxt);
                curr = nxt;
            }
            return head;
        } catch (Exception ex) {
            return null;
        }
    }

    private static String _zapEscapeStr(String s) {
        StringBuilder out = new StringBuilder("\"");
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c == '"') out.append("\\\"");
            else if (c == '\\') out.append("\\\\");
            else if (c == '\n') out.append("\\n");
            else if (c == '\r') out.append("\\r");
            else if (c == '\t') out.append("\\t");
            else out.append(c);
        }
        out.append("\"");
        return out.toString();
    }

    private static void _zapPrint(Object val, String outputFormat, String ioType) {
        if (val == null) {
            if ("TreeNode".equals(ioType) || "ListNode".equals(ioType)) {
                System.out.println("[]");
            }
            return;
        }
        String clsName = val.getClass().getSimpleName();
        if ("TreeNode".equals(ioType) || "TreeNode".equals(clsName)) {
            System.out.println(_zapSerializeTree(val));
            return;
        }
        if ("ListNode".equals(ioType) || "ListNode".equals(clsName)) {
            System.out.println(_zapSerializeList(val));
            return;
        }
        if ("LINES".equals(outputFormat)) {
            if (val instanceof int[]) { for (int x : (int[]) val) System.out.println(x); return; }
            if (val instanceof long[]) { for (long x : (long[]) val) System.out.println(x); return; }
            if (val instanceof double[]) { for (double x : (double[]) val) System.out.println(x); return; }
            if (val instanceof boolean[]) { for (boolean x : (boolean[]) val) System.out.println(x); return; }
            if (val instanceof String[]) { for (String x : (String[]) val) System.out.println(x); return; }
            if (val instanceof Collection) {
                for (Object x : (Collection<?>) val) {
                    System.out.println((x instanceof String) ? (String) x : _zapFormatJson(x));
                }
                return;
            }
        }
        if (val instanceof String) {
            System.out.println((String) val);
            return;
        }
        System.out.println(_zapFormatJson(val));
    }

    private static String _zapFormatJson(Object val) {
        if (val == null) return "null";
        String simpleName = val.getClass().getSimpleName();
        if ("TreeNode".equals(simpleName)) return _zapSerializeTree(val);
        if ("ListNode".equals(simpleName)) return _zapSerializeList(val);
        if (val instanceof Boolean) return ((Boolean) val) ? "true" : "false";
        if (val instanceof Character) return "\"" + val + "\"";
        if (val instanceof String) return _zapEscapeStr((String) val);
        if (val instanceof Number) return val.toString();
        if (val instanceof int[]) return Arrays.toString((int[]) val);
        if (val instanceof long[]) return Arrays.toString((long[]) val);
        if (val instanceof double[]) return Arrays.toString((double[]) val);
        if (val instanceof boolean[]) return Arrays.toString((boolean[]) val);
        if (val instanceof char[]) {
            char[] ca = (char[]) val;
            StringBuilder sb = new StringBuilder("[");
            for (int i = 0; i < ca.length; i++) {
                if (i > 0) sb.append(",");
                sb.append("\"").append(ca[i]).append("\"");
            }
            sb.append("]");
            return sb.toString();
        }
        if (val instanceof Object[]) {
            Object[] arr = (Object[]) val;
            StringBuilder sb = new StringBuilder("[");
            for (int i = 0; i < arr.length; i++) {
                if (i > 0) sb.append(",");
                sb.append(_zapFormatJson(arr[i]));
            }
            sb.append("]");
            return sb.toString();
        }
        if (val instanceof Collection) {
            StringBuilder sb = new StringBuilder("[");
            boolean first = true;
            for (Object item : (Collection<?>) val) {
                if (!first) sb.append(",");
                first = false;
                sb.append(_zapFormatJson(item));
            }
            sb.append("]");
            return sb.toString();
        }
        return val.toString();
    }

    private static String _zapSerializeTree(Object root) {
        try {
            Class<?> tc = root.getClass();
            java.lang.reflect.Field valF = tc.getField("val");
            java.lang.reflect.Field leftF = tc.getField("left");
            java.lang.reflect.Field rightF = tc.getField("right");
            List<String> out = new ArrayList<>();
            Queue<Object> q = new LinkedList<>();
            q.add(root);
            while (!q.isEmpty()) {
                Object node = q.poll();
                if (node == null) {
                    out.add("null");
                } else {
                    out.add(String.valueOf(valF.get(node)));
                    q.add(leftF.get(node));
                    q.add(rightF.get(node));
                }
            }
            while (!out.isEmpty() && out.get(out.size() - 1).equals("null")) {
                out.remove(out.size() - 1);
            }
            return "[" + String.join(",", out) + "]";
        } catch (Exception ex) {
            return "[]";
        }
    }

    private static String _zapSerializeList(Object head) {
        try {
            Class<?> lc = head.getClass();
            java.lang.reflect.Field valF = lc.getField("val");
            java.lang.reflect.Field nextF = lc.getField("next");
            List<String> out = new ArrayList<>();
            Object curr = head;
            while (curr != null) {
                out.add(String.valueOf(valF.get(curr)));
                curr = nextF.get(curr);
            }
            return "[" + String.join(",", out) + "]";
        } catch (Exception ex) {
            return "[]";
        }
    }
"""
    driver = (
        driver.replace("__HAS_SCHEMA__", "true" if has_schema else "false")
        .replace("__METHOD_NAME__", json.dumps(preferred_method))
        .replace("__PARAM_TYPES__", java_schema_array)
        .replace("__RETURN_TYPE__", json.dumps(return_type))
        .replace("__MUTATE_IDX__", str(mutate_idx))
        .replace("__OUTPUT_FORMAT__", json.dumps(output_format))
    )

    idx = source.rfind("}")
    if idx == -1:
        return source
    result = source[:idx] + driver + source[idx:]

    if needs_tree:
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
    if needs_list:
        result += """

class ListNode {
    public int val;
    public ListNode next;
    public ListNode() {}
    public ListNode(int val) { this.val = val; }
    public ListNode(int val, ListNode next) {
        this.val = val;
        this.next = next;
    }
}
"""
    return result
