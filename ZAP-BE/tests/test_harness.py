import json
import shutil
import pytest
from executor.core.harness import outputs_match
from executor.judge.judge import JudgeEngine
from executor.languages import get_runner


def _skip_if_unavailable(lang: str) -> None:
    if lang == "node" and not shutil.which("node"):
        pytest.skip("Node.js not installed")
    elif lang == "cpp" and not (shutil.which("g++") or shutil.which("clang++")):
        pytest.skip("C++ compiler (g++/clang++) not installed")
    elif lang == "c" and not (shutil.which("gcc") or shutil.which("clang")):
        pytest.skip("C compiler (gcc/clang) not installed")
    elif lang == "java" and not (shutil.which("javac") and shutil.which("java")):
        pytest.skip("Java JDK not installed")


# ==================== Backwards-Compatible / No-Schema Tests ====================

def test_harness_python_longest_palindrome():
    runner = get_runner("python")
    judge = JudgeEngine()
    code = """
class Solution:
    def longestPalindrome(self, s: str) -> str:
        return s[:3] if s else ""
"""
    test_cases = [
        {"id": "tc1", "visibility": "PUBLIC", "input": "babad", "expectedOutput": "bab", "enabled": True},
        {"id": "tc2", "visibility": "PUBLIC", "input": "cbbd", "expectedOutput": "cbb", "enabled": True},
    ]
    result = judge.judge(runner, code, test_cases)
    assert result.verdict == "ACCEPTED"
    assert result.passed_tests == 2


def test_harness_python_two_sum_array_return():
    runner = get_runner("python")
    judge = JudgeEngine()
    code = """
class Solution:
    def twoSum(self, nums: list[int], target: int) -> list[int]:
        lookup = {}
        for i, n in enumerate(nums):
            diff = target - n
            if diff in lookup:
                return [lookup[diff], i]
            lookup[n] = i
        return []
"""
    test_cases = [
        {"id": "tc1", "visibility": "PUBLIC", "input": "[2, 7, 11, 15]\n9", "expectedOutput": "[0, 1]", "enabled": True},
        {"id": "tc2", "visibility": "PUBLIC", "input": "[3, 2, 4]\n6", "expectedOutput": "1 2", "enabled": True},
    ]
    result = judge.judge(runner, code, test_cases)
    assert result.verdict == "ACCEPTED"
    assert result.passed_tests == 2


def test_harness_python_boolean_return():
    runner = get_runner("python")
    judge = JudgeEngine()
    code = """
class Solution:
    def isPalindrome(self, s: str) -> bool:
        cleaned = ''.join(c.lower() for c in s if c.isalnum())
        return cleaned == cleaned[::-1]
"""
    test_cases = [
        {"id": "tc1", "visibility": "PUBLIC", "input": "racecar", "expectedOutput": "true", "enabled": True},
        {"id": "tc2", "visibility": "PUBLIC", "input": "hello", "expectedOutput": "false", "enabled": True},
    ]
    result = judge.judge(runner, code, test_cases)
    assert result.verdict == "ACCEPTED"
    assert result.passed_tests == 2


def test_harness_backwards_compatibility_standard_stdin():
    runner = get_runner("python")
    judge = JudgeEngine()
    code = """
import sys

def main():
    data = sys.stdin.read().split()
    if data:
        print(int(data[0]) + int(data[1]))

if __name__ == "__main__":
    main()
"""
    test_cases = [
        {"id": "tc1", "visibility": "PUBLIC", "input": "10 20", "expectedOutput": "30", "enabled": True},
    ]
    result = judge.judge(runner, code, test_cases)
    assert result.verdict == "ACCEPTED"
    assert result.test_results[0].actual_output == "30"


def test_harness_zero_arg_function_with_print_and_return():
    runner = get_runner("python")
    judge = JudgeEngine()
    code = """
class Solution:
    def solution(self):
        print("Testing")
        return
"""
    test_cases = [
        {"id": "tc1", "visibility": "PUBLIC", "input": "raw stdin", "expectedOutput": "Testing", "enabled": True},
        {"id": "tc2", "visibility": "PUBLIC", "input": "", "expectedOutput": "Testing", "enabled": True},
    ]
    result = judge.judge(runner, code, test_cases)
    assert result.verdict == "ACCEPTED"
    assert result.passed_tests == 2


def test_harness_python_empty_function_without_pass():
    runner = get_runner("python")
    judge = JudgeEngine()
    code = """
class Solution:
    def solution(self):
        # Write your solution here
"""
    test_cases = [
        {"id": "tc1", "visibility": "PUBLIC", "input": "", "expectedOutput": "anything", "enabled": True},
    ]
    result = judge.judge(runner, code, test_cases)
    assert result.verdict != "COMPILE_ERROR"
    assert "IndentationError" not in (result.error_message or "")


def test_harness_java_two_sum():
    _skip_if_unavailable("java")
    runner = get_runner("java")
    judge = JudgeEngine()
    code = """
import java.util.*;

class Solution {
    public int[] twoSum(int[] nums, int target) {
        Map<Integer, Integer> map = new HashMap<>();
        for (int i = 0; i < nums.length; i++) {
            int comp = target - nums[i];
            if (map.containsKey(comp)) return new int[]{map.get(comp), i};
            map.put(nums[i], i);
        }
        return new int[]{};
    }
}
"""
    test_cases = [
        {"id": "tc1", "visibility": "PUBLIC", "input": "[2, 7, 11, 15]\n9", "expectedOutput": "[0, 1]", "enabled": True},
        {"id": "tc2", "visibility": "PUBLIC", "input": "[3, 2, 4]\n6", "expectedOutput": "[1, 2]", "enabled": True},
    ]
    result = judge.judge(runner, code, test_cases)
    assert result.verdict == "ACCEPTED"
    assert result.passed_tests == 2


def test_harness_java_zero_arg():
    _skip_if_unavailable("java")
    runner = get_runner("java")
    judge = JudgeEngine()
    code = """
class Solution {
    public void solution() {
        System.out.println("Java OK");
    }
}
"""
    test_cases = [{"id": "tc1", "visibility": "PUBLIC", "input": "", "expectedOutput": "Java OK", "enabled": True}]
    result = judge.judge(runner, code, test_cases)
    assert result.verdict == "ACCEPTED"
    assert result.passed_tests == 1


def test_harness_c_two_sum():
    _skip_if_unavailable("c")
    runner = get_runner("c")
    judge = JudgeEngine()
    code = """
#include <stdlib.h>

int* twoSum(int* nums, int numsSize, int target, int* returnSize) {
    int* res = (int*)malloc(2 * sizeof(int));
    *returnSize = 2;
    for (int i = 0; i < numsSize; i++) {
        for (int j = i + 1; j < numsSize; j++) {
            if (nums[i] + nums[j] == target) {
                res[0] = i;
                res[1] = j;
                return res;
            }
        }
    }
    return res;
}
"""
    test_cases = [
        {"id": "tc1", "visibility": "PUBLIC", "input": "[2, 7, 11, 15]\n9", "expectedOutput": "[0, 1]", "enabled": True},
        {"id": "tc2", "visibility": "PUBLIC", "input": "[3, 2, 4]\n6", "expectedOutput": "[1, 2]", "enabled": True},
    ]
    result = judge.judge(runner, code, test_cases)
    assert result.verdict == "ACCEPTED"
    assert result.passed_tests == 2


# ==================== Schema-Driven Universal Harness Tests ====================

@pytest.mark.parametrize("lang", ["python", "node", "cpp", "c", "java"])
def test_schema_program_mode_all_languages(lang):
    _skip_if_unavailable(lang)
    codes = {
        "python": "import sys\nprint(sys.stdin.read().strip())\n",
        "node": "const fs = require('fs');\nconsole.log(fs.readFileSync(0, 'utf-8').trim());\n",
        "cpp": "#include <iostream>\n#include <string>\nusing namespace std;\nint main() { string s; getline(cin, s); cout << s << '\\n'; return 0; }\n",
        "c": "#include <stdio.h>\nint main() { char s[128]; if (fgets(s, sizeof(s), stdin)) printf(\"%s\", s); return 0; }\n",
        "java": "import java.util.*;\nclass Solution { public static void main(String[] args) { Scanner sc = new Scanner(System.in); if (sc.hasNextLine()) System.out.println(sc.nextLine()); } }\n",
    }
    io_schema = {"mode": "PROGRAM"}
    tcs = [{"id": "tc1", "visibility": "PUBLIC", "input": "hello world\n", "expectedOutput": "hello world", "enabled": True}]
    res = JudgeEngine().judge(get_runner(lang), codes[lang], tcs, io_schema=io_schema)
    assert res.verdict == "ACCEPTED"
    assert res.passed_tests == 1


@pytest.mark.parametrize("lang", ["python", "node", "cpp", "c", "java"])
def test_schema_void_stdout_with_string_arrays_all_languages(lang):
    _skip_if_unavailable(lang)
    io_schema = {
        "mode": "FUNCTION",
        "methodName": "equalizeCustomerFrequencies",
        "params": [
            {"name": "n", "type": "int"},
            {"name": "k", "type": "int"},
            {"name": "customers", "type": "string[]"},
        ],
        "returnType": "void_stdout",
        "outputFormat": "JSON",
        "compareMode": "EXACT",
    }
    codes = {
        "python": """
from collections import Counter
class Solution:
    def a_helper_should_not_shadow(self):
        return None
    def equalizeCustomerFrequencies(self, n: int, k: int, customers: list[str]) -> None:
        freqs = sorted(Counter(customers).values(), reverse=True)
        if len(freqs) < k:
            print(-1)
            return
        best_del, best_t, best_ret = n + 1, -1, 0
        for i in range(k - 1, len(freqs)):
            t = freqs[i]
            if i + 1 < len(freqs) and freqs[i + 1] == t:
                continue
            ret = i + 1
            d = n - ret * t
            if d < best_del or (d == best_del and t > best_t):
                best_del, best_t, best_ret = d, t, ret
        print(f"{best_del} {best_t} {best_ret}")
""",
        "node": """
class Solution {
    aHelper() { return 0; }
    equalizeCustomerFrequencies(n, k, customers) {
        const counts = new Map();
        for (const c of customers) counts.set(c, (counts.get(c) || 0) + 1);
        const freqs = Array.from(counts.values()).sort((a, b) => b - a);
        if (freqs.length < k) { console.log(-1); return; }
        let bestDel = Infinity, bestT = -1, bestRet = 0;
        for (let i = k - 1; i < freqs.length; i++) {
            const t = freqs[i];
            if (i + 1 < freqs.length && freqs[i + 1] === t) continue;
            const ret = i + 1, d = n - ret * t;
            if (d < bestDel || (d === bestDel && t > bestT)) {
                bestDel = d; bestT = t; bestRet = ret;
            }
        }
        console.log(`${bestDel} ${bestT} ${bestRet}`);
    }
}
""",
        "cpp": """
class Solution {
public:
    void equalizeCustomerFrequencies(int n, int k, const vector<string>& customers) {
        unordered_map<string, int> counts;
        for (const auto& c : customers) counts[c]++;
        vector<int> freqs;
        for (const auto& kv : counts) freqs.push_back(kv.second);
        sort(freqs.rbegin(), freqs.rend());
        if ((int)freqs.size() < k) { cout << -1 << '\\n'; return; }
        long long bestDel = -1, bestT = -1, bestRet = 0;
        for (int i = k - 1; i < (int)freqs.size(); i++) {
            long long t = freqs[i];
            if (i + 1 < (int)freqs.size() && freqs[i + 1] == t) continue;
            long long ret = i + 1, d = (long long)n - ret * t;
            if (bestDel == -1 || d < bestDel || (d == bestDel && t > bestT)) {
                bestDel = d; bestT = t; bestRet = ret;
            }
        }
        cout << bestDel << ' ' << bestT << ' ' << bestRet << '\\n';
    }
};
""",
        "c": """
static int cmp_s(const void* a, const void* b) { return strcmp(*(const char* const*)a, *(const char* const*)b); }
static int cmp_i(const void* a, const void* b) { return (*(const int*)b) - (*(const int*)a); }
void equalizeCustomerFrequencies(int n, int k, char** customers, int customersSize) {
    qsort(customers, customersSize, sizeof(char*), cmp_s);
    int* freqs = (int*)malloc(customersSize * sizeof(int));
    int m = 0;
    for (int i = 0; i < customersSize; ) {
        int j = i;
        while (j < customersSize && strcmp(customers[i], customers[j]) == 0) j++;
        freqs[m++] = j - i;
        i = j;
    }
    qsort(freqs, m, sizeof(int), cmp_i);
    if (m < k) { printf("-1\\n"); free(freqs); return; }
    long long bestDel = -1, bestT = -1, bestRet = 0;
    for (int i = k - 1; i < m; i++) {
        long long t = freqs[i];
        if (i + 1 < m && freqs[i + 1] == t) continue;
        long long ret = i + 1, d = (long long)n - ret * t;
        if (bestDel == -1 || d < bestDel || (d == bestDel && t > bestT)) {
            bestDel = d; bestT = t; bestRet = ret;
        }
    }
    printf("%lld %lld %lld\\n", bestDel, bestT, bestRet);
    free(freqs);
}
""",
        "java": """
import java.util.*;
class Solution {
    private void aHelper() {}
    public void equalizeCustomerFrequencies(int n, int k, String[] customers) {
        Map<String, Integer> counts = new HashMap<>();
        for (String c : customers) counts.put(c, counts.getOrDefault(c, 0) + 1);
        if (counts.size() < k) { System.out.println(-1); return; }
        List<Integer> freqs = new ArrayList<>(counts.values());
        freqs.sort(Collections.reverseOrder());
        long bestDel = Long.MAX_VALUE, bestT = -1, bestRet = 0;
        for (int i = k - 1; i < freqs.size(); i++) {
            long t = freqs.get(i);
            if (i + 1 < freqs.size() && freqs.get(i + 1) == t) continue;
            long ret = i + 1, d = (long)n - ret * t;
            if (d < bestDel || (d == bestDel && t > bestT)) {
                bestDel = d; bestT = t; bestRet = ret;
            }
        }
        System.out.println(bestDel + " " + bestT + " " + bestRet);
    }
}
""",
    }
    tcs = [
        {"id": "tc1", "visibility": "PUBLIC", "input": json.dumps([8, 2, ["a", "a", "a", "a", "b", "b", "c", "c"]]), "expectedOutput": "2 2 3", "enabled": True},
        {"id": "tc2", "visibility": "HIDDEN", "input": json.dumps([10, 2, ["a", "a", "a", "a", "a", "b", "b", "b", "c", "c"]]), "expectedOutput": "4 3 2", "enabled": True},
    ]
    res = JudgeEngine().judge(get_runner(lang), codes[lang], tcs, io_schema=io_schema)
    assert res.verdict == "ACCEPTED"
    assert res.passed_tests == 2


@pytest.mark.parametrize("lang", ["python", "node", "cpp", "c", "java"])
def test_schema_2d_long_lines_output_all_languages(lang):
    _skip_if_unavailable(lang)
    io_schema = {
        "mode": "FUNCTION",
        "methodName": "solve",
        "params": [
            {"name": "n", "type": "int"},
            {"name": "queries", "type": "long[][]"},
        ],
        "returnType": "long[]",
        "outputFormat": "LINES",
        "compareMode": "EXACT",
    }
    codes = {
        "python": "class Solution:\n    def solve(self, n: int, queries: list[list[int]]) -> list[int]:\n        return [a + b + n for a, b in queries]\n",
        "node": "class Solution {\n    solve(n, queries) { return queries.map(([a, b]) => a + b + n); }\n}\n",
        "cpp": "class Solution {\npublic:\n    vector<long long> solve(int n, vector<vector<long long>>& queries) {\n        vector<long long> out;\n        for (auto& q : queries) out.push_back(q[0] + q[1] + n);\n        return out;\n    }\n};\n",
        "c": "long long* solve(int n, long long** queries, int queriesSize, int* queriesColSize, int* returnSize) {\n    *returnSize = queriesSize;\n    long long* out = (long long*)malloc(queriesSize * sizeof(long long));\n    for (int i = 0; i < queriesSize; i++) out[i] = queries[i][0] + queries[i][1] + n;\n    return out;\n}\n",
        "java": "class Solution {\n    public long[] solve(int n, long[][] queries) {\n        long[] out = new long[queries.length];\n        for (int i = 0; i < queries.length; i++) out[i] = queries[i][0] + queries[i][1] + n;\n        return out;\n    }\n}\n",
    }
    tcs = [
        {
            "id": "tc1",
            "visibility": "PUBLIC",
            "input": json.dumps([10, [[1000000000, 2000000000], [-5, 15]]]),
            "expectedOutput": "3000000010\n20",
            "enabled": True,
        }
    ]
    res = JudgeEngine().judge(get_runner(lang), codes[lang], tcs, io_schema=io_schema)
    assert res.verdict == "ACCEPTED"
    assert res.test_results[0].actual_output == "3000000010\n20"


@pytest.mark.parametrize("lang", ["python", "node", "cpp", "c", "java"])
def test_schema_void_inplace_char_array_all_languages(lang):
    _skip_if_unavailable(lang)
    io_schema = {
        "mode": "FUNCTION",
        "methodName": "reverseString",
        "params": [{"name": "s", "type": "char[]"}],
        "returnType": "void_inplace",
        "mutateParamIndex": 0,
        "outputFormat": "JSON",
        "compareMode": "EXACT",
    }
    codes = {
        "python": "class Solution:\n    def reverseString(self, s: list[str]) -> None:\n        s.reverse()\n",
        "node": "class Solution {\n    reverseString(s) { s.reverse(); }\n}\n",
        "cpp": "class Solution {\npublic:\n    void reverseString(vector<char>& s) { reverse(s.begin(), s.end()); }\n};\n",
        "c": "void reverseString(char* s, int sSize) { for (int i = 0; i < sSize / 2; i++) { char t = s[i]; s[i] = s[sSize - 1 - i]; s[sSize - 1 - i] = t; } }\n",
        "java": "class Solution {\n    public void reverseString(char[] s) { for (int i = 0; i < s.length / 2; i++) { char t = s[i]; s[i] = s[s.length - 1 - i]; s[s.length - 1 - i] = t; } }\n}\n",
    }
    tcs = [
        {"id": "tc1", "visibility": "PUBLIC", "input": json.dumps([["h", "e", "l", "l", "o"]]), "expectedOutput": '["o","l","l","e","h"]', "enabled": True},
    ]
    res = JudgeEngine().judge(get_runner(lang), codes[lang], tcs, io_schema=io_schema)
    assert res.verdict == "ACCEPTED"
    assert res.passed_tests == 1


@pytest.mark.parametrize("lang", ["python", "node", "cpp", "c", "java"])
def test_schema_treenode_and_listnode_roundtrip_all_languages(lang):
    _skip_if_unavailable(lang)
    tree_schema = {
        "mode": "FUNCTION",
        "methodName": "invertTree",
        "params": [{"name": "root", "type": "TreeNode"}],
        "returnType": "TreeNode",
        "outputFormat": "JSON",
        "compareMode": "EXACT",
    }
    tree_codes = {
        "python": "class Solution:\n    def invertTree(self, root):\n        if root:\n            root.left, root.right = self.invertTree(root.right), self.invertTree(root.left)\n        return root\n",
        "node": "class Solution {\n    invertTree(root) { if (!root) return null; [root.left, root.right] = [this.invertTree(root.right), this.invertTree(root.left)]; return root; }\n}\n",
        "cpp": "class Solution {\npublic:\n    TreeNode* invertTree(TreeNode* root) { if (!root) return nullptr; auto l = invertTree(root->right); auto r = invertTree(root->left); root->left = l; root->right = r; return root; }\n};\n",
        "c": "struct TreeNode* invertTree(struct TreeNode* root) { if (!root) return NULL; struct TreeNode* l = invertTree(root->right); struct TreeNode* r = invertTree(root->left); root->left = l; root->right = r; return root; }\n",
        "java": "class Solution {\n    public TreeNode invertTree(TreeNode root) { if (root == null) return null; TreeNode l = invertTree(root.right); TreeNode r = invertTree(root.left); root.left = l; root.right = r; return root; }\n}\n",
    }
    tree_tcs = [{"id": "tc1", "visibility": "PUBLIC", "input": "[[4, 2, 7, 1, 3, 6, 9]]", "expectedOutput": "[4,7,2,9,6,3,1]", "enabled": True}]
    res = JudgeEngine().judge(get_runner(lang), tree_codes[lang], tree_tcs, io_schema=tree_schema)
    assert res.verdict == "ACCEPTED"

    list_schema = {
        "mode": "FUNCTION",
        "methodName": "reverseList",
        "params": [{"name": "head", "type": "ListNode"}],
        "returnType": "ListNode",
        "outputFormat": "JSON",
        "compareMode": "EXACT",
    }
    list_codes = {
        "python": "class Solution:\n    def reverseList(self, head):\n        prev = None\n        while head:\n            nxt = head.next; head.next = prev; prev = head; head = nxt\n        return prev\n",
        "node": "class Solution {\n    reverseList(head) { let prev = null; while (head) { const nxt = head.next; head.next = prev; prev = head; head = nxt; } return prev; }\n}\n",
        "cpp": "class Solution {\npublic:\n    ListNode* reverseList(ListNode* head) { ListNode* prev = nullptr; while (head) { auto nxt = head->next; head->next = prev; prev = head; head = nxt; } return prev; }\n};\n",
        "c": "struct ListNode* reverseList(struct ListNode* head) { struct ListNode* prev = NULL; while (head) { struct ListNode* nxt = head->next; head->next = prev; prev = head; head = nxt; } return prev; }\n",
        "java": "class Solution {\n    public ListNode reverseList(ListNode head) { ListNode prev = null; while (head != null) { ListNode nxt = head.next; head.next = prev; prev = head; head = nxt; } return prev; }\n}\n",
    }
    list_tcs = [{"id": "tc1", "visibility": "PUBLIC", "input": "[[1, 2, 3, 4, 5]]", "expectedOutput": "[5,4,3,2,1]", "enabled": True}]
    res2 = JudgeEngine().judge(get_runner(lang), list_codes[lang], list_tcs, io_schema=list_schema)
    assert res2.verdict == "ACCEPTED"


@pytest.mark.parametrize("lang", ["python", "node", "cpp", "c", "java"])
def test_schema_large_array_and_string_edge_cases(lang):
    _skip_if_unavailable(lang)
    io_schema = {
        "mode": "FUNCTION",
        "methodName": "solve",
        "params": [
            {"name": "arr", "type": "int[]"},
            {"name": "label", "type": "string"},
        ],
        "returnType": "string",
        "outputFormat": "JSON",
        "compareMode": "EXACT",
    }
    codes = {
        "python": "class Solution:\n    def solve(self, arr: list[int], label: str) -> str:\n        return f'{label}:{sum(arr)}'\n",
        "node": "class Solution {\n    solve(arr, label) { return `${label}:${arr.reduce((a, b) => a + b, 0)}`; }\n}\n",
        "cpp": "class Solution {\npublic:\n    string solve(const vector<int>& arr, const string& label) {\n        long long s = 0; for (int x : arr) s += x; return label + \":\" + to_string(s);\n    }\n};\n",
        "c": "char* solve(int* arr, int arrSize, char* label) {\n    long long s = 0; for (int i = 0; i < arrSize; i++) s += arr[i];\n    char* out = (char*)malloc(strlen(label) + 32);\n    sprintf(out, \"%s:%lld\", label, s);\n    return out;\n}\n",
        "java": "class Solution {\n    public String solve(int[] arr, String label) {\n        long s = 0; for (int x : arr) s += x; return label + \":\" + s;\n    }\n}\n",
    }
    big_arr = [1] * 10000
    tcs = [
        {"id": "tc1", "visibility": "PUBLIC", "input": json.dumps([big_arr, "hello world"]), "expectedOutput": "hello world:10000", "enabled": True},
        {"id": "tc2", "visibility": "PUBLIC", "input": json.dumps([[], ""]), "expectedOutput": ":0", "enabled": True},
    ]
    res = JudgeEngine().judge(get_runner(lang), codes[lang], tcs, io_schema=io_schema)
    assert res.verdict == "ACCEPTED"
    assert res.passed_tests == 2


def test_outputs_match_compare_modes():
    assert outputs_match("[1, 0]", "[0, 1]", compare_mode="UNORDERED")
    assert outputs_match("b\na", "a\nb", compare_mode="UNORDERED")
    assert not outputs_match("[1, 2]", "[1, 3]", compare_mode="UNORDERED")
    assert outputs_match("3.1415926", "3.1415930", compare_mode="FLOAT_1E6")
    assert outputs_match("[1.0, 2.5000001]", "[1.0, 2.5]", compare_mode="FLOAT_1E6")
    assert not outputs_match("3.14", "3.15", compare_mode="FLOAT_1E6")


@pytest.mark.parametrize("lang", ["python", "java"])
def test_schema_nullable_integer_array_python_and_java(lang):
    _skip_if_unavailable(lang)
    io_schema = {
        "mode": "FUNCTION",
        "methodName": "solve",
        "params": [{"name": "nums", "type": "Integer[]"}],
        "returnType": "int",
        "outputFormat": "JSON",
        "compareMode": "EXACT",
    }
    codes = {
        "python": "class Solution:\n    def solve(self, nums: list[Optional[int]]) -> int:\n        return sum(x for x in nums if x is not None)\n",
        "java": "class Solution {\n    public int solve(Integer[] nums) {\n        int s = 0; for (Integer x : nums) if (x != null) s += x; return s;\n    }\n}\n",
    }
    tcs = [{"id": "tc1", "visibility": "PUBLIC", "input": "[[1, null, 2, null, 3]]", "expectedOutput": "6", "enabled": True}]
    res = JudgeEngine().judge(get_runner(lang), codes[lang], tcs, io_schema=io_schema)
    assert res.verdict == "ACCEPTED"


@pytest.mark.parametrize("lang", ["python", "node", "cpp", "c", "java"])
def test_schema_empty_treenode_roundtrip_all_languages(lang):
    _skip_if_unavailable(lang)
    io_schema = {
        "mode": "FUNCTION",
        "methodName": "solve",
        "params": [{"name": "root", "type": "TreeNode"}],
        "returnType": "TreeNode",
        "outputFormat": "JSON",
        "compareMode": "EXACT",
    }
    codes = {
        "python": "class Solution:\n    def solve(self, root):\n        return root\n",
        "node": "class Solution {\n    solve(root) { return root; }\n}\n",
        "cpp": "class Solution {\npublic:\n    TreeNode* solve(TreeNode* root) { return root; }\n};\n",
        "c": "struct TreeNode* solve(struct TreeNode* root) { return root; }\n",
        "java": "class Solution {\n    public TreeNode solve(TreeNode root) { return root; }\n}\n",
    }
    tcs = [{"id": "tc1", "visibility": "PUBLIC", "input": "[[]]", "expectedOutput": "[]", "enabled": True}]
    res = JudgeEngine().judge(get_runner(lang), codes[lang], tcs, io_schema=io_schema)
    assert res.verdict == "ACCEPTED"


@pytest.mark.parametrize("lang", ["python", "java"])
def test_schema_object_array_with_treenode_and_int(lang):
    _skip_if_unavailable(lang)
    io_schema = {
        "mode": "FUNCTION",
        "methodName": "solve",
        "params": [{"name": "nums", "type": "int[]"}],
        "returnType": "Object[]",
        "outputFormat": "JSON",
        "compareMode": "EXACT",
    }
    codes = {
        "python": (
            "class TreeNode:\n"
            "    def __init__(self, val=0, left=None, right=None):\n"
            "        self.val, self.left, self.right = val, left, right\n\n"
            "class Solution:\n"
            "    def solve(self, nums: list[int]) -> list:\n"
            "        root = TreeNode(nums[0], TreeNode(nums[1]), TreeNode(nums[2]))\n"
            "        return [root, sum(nums)]\n"
        ),
        "java": (
            "class TreeNode {\n"
            "    public int val;\n"
            "    public TreeNode left, right;\n"
            "    public TreeNode(int v, TreeNode l, TreeNode r) { val = v; left = l; right = r; }\n"
            "}\n"
            "class Solution {\n"
            "    public Object[] solve(int[] nums) {\n"
            "        TreeNode root = new TreeNode(nums[0], new TreeNode(nums[1], null, null), new TreeNode(nums[2], null, null));\n"
            "        return new Object[]{ root, nums[0] + nums[1] + nums[2] };\n"
            "    }\n"
            "}\n"
        ),
    }
    tcs = [{"id": "tc1", "visibility": "PUBLIC", "input": "[[1, 2, 3]]", "expectedOutput": "[[1,2,3],6]", "enabled": True}]
    res = JudgeEngine().judge(get_runner(lang), codes[lang], tcs, io_schema=io_schema)
    assert res.verdict == "ACCEPTED"
