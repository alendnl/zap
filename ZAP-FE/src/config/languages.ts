export type SupportedLanguageId = "python" | "node" | "java" | "cpp" | "c";

export interface LanguageConfig {
  id: SupportedLanguageId;
  label: string;
  shortLabel: string;
  monacoLanguage: string;
  filename: string;
  badge: string;
  defaultTemplate: string;
  starterFallback: string;
}

export const LANGUAGE_CONFIGS: Record<SupportedLanguageId, LanguageConfig> = {
  python: {
    id: "python",
    label: "Python (3.14)",
    shortLabel: "Python",
    monacoLanguage: "python",
    filename: "solution.py",
    badge: "PY",
    defaultTemplate: `# Python 3
print("Hello, World!")
`,
    starterFallback: `class Solution:
    def solve(self) -> None:
        # Write your solution here
        pass
`,
  },
  node: {
    id: "node",
    label: "Node.js (22.8)",
    shortLabel: "Node.js",
    monacoLanguage: "javascript",
    filename: "solution.js",
    badge: "JS",
    defaultTemplate: `// Node.js
console.log("Hello, World!");
`,
    starterFallback: `class Solution {
    solve() {
        // Write your solution here
    }
}
`,
  },
  java: {
    id: "java",
    label: "Java (21)",
    shortLabel: "Java",
    monacoLanguage: "java",
    filename: "Solution.java",
    badge: "JAVA",
    defaultTemplate: `public class Solution {
    public static void main(String[] args) {
        System.out.println("Hello, World!");
    }
}
`,
    starterFallback: `import java.util.*;

class Solution {
    public void solve() {
        // Write your solution here
    }
}
`,
  },
  cpp: {
    id: "cpp",
    label: "C++ (23)",
    shortLabel: "C++",
    monacoLanguage: "cpp",
    filename: "solution.cpp",
    badge: "C++",
    defaultTemplate: `#include <iostream>

using namespace std;

int main() {
    cout << "Hello, World!" << endl;
    return 0;
}
`,
    starterFallback: `#include <iostream>
using namespace std;

class Solution {
public:
    void solve() {
        // Write your solution here
    }
};
`,
  },
  c: {
    id: "c",
    label: "C (GCC)",
    shortLabel: "C",
    monacoLanguage: "c",
    filename: "solution.c",
    badge: "C",
    defaultTemplate: `#include <stdio.h>

int main() {
    printf("Hello, World!\\n");
    return 0;
}
`,
    starterFallback: `#include <stdio.h>

void solve(void) {
    // Write your solution here
}
`,
  },
};

export const SUPPORTED_LANGUAGES: LanguageConfig[] = [
  LANGUAGE_CONFIGS.python,
  LANGUAGE_CONFIGS.node,
  LANGUAGE_CONFIGS.java,
  LANGUAGE_CONFIGS.cpp,
  LANGUAGE_CONFIGS.c,
];

const LANGUAGE_ALIASES: Record<string, SupportedLanguageId> = {
  python: "python",
  py: "python",
  python3: "python",
  node: "node",
  nodejs: "node",
  javascript: "node",
  js: "node",
  java: "java",
  cpp: "cpp",
  "c++": "cpp",
  c: "c",
};

export function normalizeLanguageId(lang?: string): SupportedLanguageId {
  if (!lang) return "python";
  const key = lang.trim().toLowerCase();
  return LANGUAGE_ALIASES[key] ?? "python";
}

export function getLanguageConfig(lang?: string): LanguageConfig {
  return LANGUAGE_CONFIGS[normalizeLanguageId(lang)];
}

export function getMonacoLanguage(lang?: string): string {
  if (!lang) return "plaintext";
  const key = lang.trim().toLowerCase();
  if (key in LANGUAGE_ALIASES) {
    return LANGUAGE_CONFIGS[LANGUAGE_ALIASES[key]].monacoLanguage;
  }
  return key === "plaintext" || key === "sql" || key === "typescript" ? key : "plaintext";
}
