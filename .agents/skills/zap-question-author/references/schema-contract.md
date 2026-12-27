# ZAP Question `ioSchema` & Starter Code Contract

## Supported `ioSchema` Fields
- `mode`: `"FUNCTION"` | `"PROGRAM"`
- `methodName`: identifier (default `"solve"`)
- `params`: `[{ "name": "<ident>", "type": "<IOType>" }]`
- `returnType`: `<IOType>` | `"void_stdout"` | `"void_inplace"`
- `mutateParamIndex`: integer index into `params` (keep `0` by default; used when `returnType == "void_inplace"`)
- `outputFormat`: `"JSON"` (default) | `"LINES"`
- `compareMode`: `"EXACT"` (default) | `"UNORDERED"` | `"FLOAT_1E6"`

> **API constraint:** Always use `bool` (never `boolean` — `/api/v1/questions` rejects `boolean`). For portable contest problems, prefer `int`, `bool`, `string`, `int[]`, `string[]` (use `long` / `double` / `2D[][]` / `TreeNode` / `ListNode` only when needed or requested). Avoid `Object[]`.

## `expectedOutput` Serialization (`JSON` Mode)
- `int` / `long`: `"5"`
- `bool`: `"true"` / `"false"`
- `int[]`: `"[1,2,3]"`
- `string`: `"\"result\""` (the judge's `matcher.py` also accepts unquoted `"result"` when converting raw cases)

## Limits
- `languageLimits.<language>` with `timeMs` (100 to 30000), `memoryMb` (16 to 1536) and `outputKb` (1 to 16384). Languages: `python`, `node` (JavaScript), `java`, `cpp`, `c`.
- Languages and numbers may be left out. Each missing number comes from `executionLimits` if the JSON has it there, otherwise from the default: 1000 ms, 1024 KB, and 256 MB or 512 MB for `java` and `node`.
- If the original problem has one limit for all languages, use it in `executionLimits` and for every language.
- `--strict-contest` requires an entry for every language.

## Cross-Language Type Mapping

| `IOType` | Python | Node.js | C++23 | Java 21 | C17 Parameters |
|---|---|---|---|---|---|
| `int` | `int` | `number` | `int` | `int` | `int p` |
| `long` | `int` | `number` | `long long` | `long` | `long long p` |
| `double` | `float` | `number` | `double` | `double` | `double p` |
| `bool` | `bool` | `boolean` | `bool` | `boolean` | `bool p` |
| `char` | `str` | `string` | `char` | `char` | `char p` |
| `string` | `str` | `string` | `const string&` | `String` | `char* p` |
| `T[]` (`char[]`) | `list[str]` | `string[]` | `vector<char>&` | `char[]` | `char* p, int pSize` |
| `T[]` (`string[]`) | `list[str]` | `string[]` | `vector<string>&` | `String[]` | `char** p, int pSize` |
| `T[]` (numeric/bool) | `list[...]` | `...[]` | `vector<...>&` | `...[]` | `T* p, int pSize` |
| `T[][]` | `list[list[...]]` | `...[][]` | `vector<vector<...>>&` | `...[][]` | `T** p, int pSize, int* pColSize` |
| `TreeNode` | `Optional[TreeNode]` | `TreeNode` | `TreeNode*` | `TreeNode` | `struct TreeNode* p` |
| `ListNode` | `Optional[ListNode]` | `ListNode` | `ListNode*` | `ListNode` | `struct ListNode* p` |

For C return types:
- `T[]` return appends `int* returnSize` as the final parameter.
- `T[][]` return appends `int* returnSize, int** returnColumnSizes` as the final two parameters.
- `char[]` return returns `char*` with `int* returnSize`.

## Conversion Examples

### Example A: Standard Return Value
- Raw input: `nums = [2, 7, 11, 15], target = 9`, expected `[0, 1]`
- `ioSchema`: `mode: "FUNCTION"`, `methodName: "solve"`, `params: [{"name": "nums", "type": "int[]"}, {"name": "target", "type": "int"}]`, `returnType: "int[]"`, `compareMode: "UNORDERED"`
- `testCases[0].input`: `"[[2, 7, 11, 15], 9]"`, `expectedOutput`: `"[0, 1]"`

### Example B: Multi-line Query Output (`LINES`)
- Raw input: `3 7\n1 2 7\n3 4\n...`, expected `"6\n12\n12\n5"`
- `ioSchema`: `params: [n:int, q:int, fingerprints:long[], operations:long[][]]`, `returnType: "long[]"`, `outputFormat: "LINES"`
- `testCases[0].input`: `"[3, 7, [1, 2, 7], [[3, 4], [1, 8], ...]]"`, `expectedOutput`: `"6\n12\n12\n5"`

### Example C: Custom Multi-Token Print (`void_stdout`)
- Raw input: `8 2\na a a a b b c c`, expected `"2 2 3"`
- `ioSchema`: `params: [n:int, k:int, customers:string[]]`, `returnType: "void_stdout"`
- `testCases[0].input`: `"[8, 2, [\"a\", \"a\", \"a\", \"a\", \"b\", \"b\", \"c\", \"c\"]]"`
