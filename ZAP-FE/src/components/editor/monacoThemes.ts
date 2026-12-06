import type { BeforeMount } from "@monaco-editor/react";

export const MIN_EDITOR_FONT_SIZE = 11;
export const MAX_EDITOR_FONT_SIZE = 20;

export const defineZapMonacoThemes: BeforeMount = (monaco) => {
  monaco.editor.defineTheme("zap-dusk", {
    base: "vs-dark",
    inherit: true,
    rules: [
      { token: "comment", foreground: "7c808e", fontStyle: "italic" },
      { token: "keyword", foreground: "34d399", fontStyle: "bold" },
      { token: "string", foreground: "a7f3d0" },
      { token: "number", foreground: "fbbf24" },
      { token: "type", foreground: "38bdf8" },
      { token: "identifier", foreground: "f4f5f7" },
    ],
    colors: {
      "editor.background": "#15161a",
      "editor.foreground": "#f4f5f7",
      "editor.lineHighlightBackground": "#222329",
      "editor.selectionBackground": "#34d39933",
      "editor.inactiveSelectionBackground": "#34d3991c",
      "editorCursor.foreground": "#34d399",
      "editorGutter.background": "#15161a",
      "editorLineNumber.foreground": "#7c808e",
      "editorLineNumber.activeForeground": "#f4f5f7",
      "editorIndentGuide.background1": "#26272e",
      "editorIndentGuide.activeBackground1": "#3f414d",
      "editorWidget.background": "#222329",
      "editorWidget.border": "#363842",
      "editorSuggestWidget.background": "#222329",
      "editorSuggestWidget.border": "#363842",
      "editorSuggestWidget.selectedBackground": "#2f3039",
    },
  });

  monaco.editor.defineTheme("zap-paper", {
    base: "vs",
    inherit: true,
    rules: [
      { token: "comment", foreground: "787882", fontStyle: "italic" },
      { token: "keyword", foreground: "047857", fontStyle: "bold" },
      { token: "string", foreground: "065f46" },
      { token: "number", foreground: "b45309" },
      { token: "type", foreground: "0284c7" },
      { token: "identifier", foreground: "141416" },
    ],
    colors: {
      "editor.background": "#efede7",
      "editor.foreground": "#141416",
      "editor.lineHighlightBackground": "#e6e3db",
      "editor.selectionBackground": "#04785726",
      "editor.inactiveSelectionBackground": "#04785714",
      "editorCursor.foreground": "#047857",
      "editorGutter.background": "#efede7",
      "editorLineNumber.foreground": "#787882",
      "editorLineNumber.activeForeground": "#141416",
      "editorIndentGuide.background1": "#dcd9d0",
      "editorIndentGuide.activeBackground1": "#c4c0b4",
      "editorWidget.background": "#ffffff",
      "editorWidget.border": "#d6d3ca",
      "editorSuggestWidget.background": "#ffffff",
      "editorSuggestWidget.border": "#d6d3ca",
      "editorSuggestWidget.selectedBackground": "#f2f0eb",
    },
  });
};
