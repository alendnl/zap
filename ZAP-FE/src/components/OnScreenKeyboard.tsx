"use client";

import React, { useState } from "react";
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  CornerDownLeft,
  Delete,
  Space,
} from "lucide-react";
import { cn } from "@/lib/cn";

export type KeyboardAction =
  | { type: "char"; value: string }
  | { type: "backspace" }
  | { type: "delete" }
  | { type: "enter" }
  | { type: "tab" }
  | { type: "space" }
  | { type: "cursor"; direction: "left" | "right" | "up" | "down" | "home" | "end" };

interface OnScreenKeyboardProps {
  onKeyAction: (action: KeyboardAction) => void;
  disabled?: boolean;
}

interface CharKeyDef {
  kind: "char";
  normal: string;
  shifted: string;
  isLetter?: boolean;
  flex?: number;
}

interface SpecialKeyDef {
  kind: "backspace" | "delete" | "enter" | "tab" | "space" | "shift" | "caps" | "cursor";
  label: string;
  ariaLabel?: string;
  direction?: "left" | "right" | "up" | "down" | "home" | "end";
  flex?: number;
}

type KeyDef = CharKeyDef | SpecialKeyDef;

const letter = (ch: string): CharKeyDef => ({
  kind: "char",
  normal: ch,
  shifted: ch.toUpperCase(),
  isLetter: true,
});

const sym = (normal: string, shifted: string): CharKeyDef => ({
  kind: "char",
  normal,
  shifted,
});

const KEYBOARD_ROWS: KeyDef[][] = [
  [
    sym("`", "~"), sym("1", "!"), sym("2", "@"), sym("3", "#"), sym("4", "$"),
    sym("5", "%"), sym("6", "^"), sym("7", "&"), sym("8", "*"), sym("9", "("),
    sym("0", ")"), sym("-", "_"), sym("=", "+"),
    { kind: "backspace", label: "Bksp", ariaLabel: "Backspace", flex: 1.8 },
  ],
  [
    { kind: "tab", label: "Tab", ariaLabel: "Tab", flex: 1.4 },
    letter("q"), letter("w"), letter("e"), letter("r"), letter("t"),
    letter("y"), letter("u"), letter("i"), letter("o"), letter("p"),
    sym("[", "{"), sym("]", "}"), sym("\\", "|"),
  ],
  [
    { kind: "caps", label: "Caps", ariaLabel: "Caps Lock", flex: 1.6 },
    letter("a"), letter("s"), letter("d"), letter("f"), letter("g"),
    letter("h"), letter("j"), letter("k"), letter("l"),
    sym(";", ":"), sym("'", '"'),
    { kind: "enter", label: "Enter", ariaLabel: "Enter", flex: 2.0 },
  ],
  [
    { kind: "shift", label: "Shift", ariaLabel: "Left Shift", flex: 1.9 },
    letter("z"), letter("x"), letter("c"), letter("v"), letter("b"),
    letter("n"), letter("m"), sym(",", "<"), sym(".", ">"), sym("/", "?"),
    { kind: "cursor", direction: "up", label: "Up", ariaLabel: "Cursor Up" },
    { kind: "shift", label: "Shift", ariaLabel: "Right Shift", flex: 1.4 },
  ],
  [
    { kind: "cursor", direction: "home", label: "Home", ariaLabel: "Cursor Home", flex: 1.2 },
    { kind: "cursor", direction: "end", label: "End", ariaLabel: "Cursor End", flex: 1.2 },
    { kind: "delete", label: "Del", ariaLabel: "Delete", flex: 1.2 },
    { kind: "space", label: "Space", ariaLabel: "Spacebar", flex: 5.5 },
    { kind: "cursor", direction: "left", label: "Left", ariaLabel: "Cursor Left" },
    { kind: "cursor", direction: "down", label: "Down", ariaLabel: "Cursor Down" },
    { kind: "cursor", direction: "right", label: "Right", ariaLabel: "Cursor Right" },
  ],
];

/**
 * Mouse-clickable coding keypad for contest participants experiencing hardware keyboard issues.
 * Uses onMouseDown preventDefault so focus remains inside Monaco Editor across keystrokes.
 */
export const OnScreenKeyboard: React.FC<OnScreenKeyboardProps> = ({
  onKeyAction,
  disabled = false,
}) => {
  const [isShift, setIsShift] = useState(false);
  const [isCaps, setIsCaps] = useState(false);

  const handleKeyPress = (key: KeyDef) => {
    if (disabled) return;
    if (key.kind === "shift") {
      setIsShift((prev) => !prev);
      return;
    }
    if (key.kind === "caps") {
      setIsCaps((prev) => !prev);
      return;
    }
    if (key.kind === "char") {
      const useUpper = key.isLetter ? isShift !== isCaps : isShift;
      onKeyAction({ type: "char", value: useUpper ? key.shifted : key.normal });
      if (isShift) setIsShift(false);
      return;
    }
    if (key.kind === "cursor" && key.direction) {
      onKeyAction({ type: "cursor", direction: key.direction });
      return;
    }
    if (
      key.kind === "backspace" ||
      key.kind === "delete" ||
      key.kind === "enter" ||
      key.kind === "tab" ||
      key.kind === "space"
    ) {
      onKeyAction({ type: key.kind });
      if (isShift) setIsShift(false);
    }
  };

  const renderSpecialContent = (key: SpecialKeyDef) => {
    switch (key.kind) {
      case "backspace":
        return (
          <span className="inline-flex items-center gap-1">
            <Delete className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">{key.label}</span>
          </span>
        );
      case "enter":
        return (
          <span className="inline-flex items-center gap-1">
            <CornerDownLeft className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">{key.label}</span>
          </span>
        );
      case "space":
        return (
          <span className="inline-flex items-center gap-1 text-[11px] text-[var(--muted)]">
            <Space className="w-3.5 h-3.5" />
            <span>Space</span>
          </span>
        );
      case "cursor":
        if (key.direction === "left") return <ArrowLeft className="w-3.5 h-3.5" />;
        if (key.direction === "right") return <ArrowRight className="w-3.5 h-3.5" />;
        if (key.direction === "up") return <ArrowUp className="w-3.5 h-3.5" />;
        if (key.direction === "down") return <ArrowDown className="w-3.5 h-3.5" />;
        return <span>{key.label}</span>;
      default:
        return <span>{key.label}</span>;
    }
  };

  const baseKeyClass =
    "h-full rounded-lg border text-xs font-mono font-semibold flex items-center justify-center transition-colors select-none cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed active:scale-[0.97]";
  const defaultKeyColors =
    "bg-[var(--surface)] border-[var(--border)] text-[var(--ink)] hover:bg-[var(--surface-hover)] hover:border-[var(--border-strong)] shadow-sm";
  const modifierActiveColors =
    "bg-[var(--accent)] border-transparent text-[var(--accent-ink)] hover:bg-[var(--accent-hover)] shadow-sm";

  return (
    <div
      role="group"
      aria-label="On-screen coding keyboard"
      className="w-full overflow-x-auto select-none"
      onMouseDown={(e) => e.preventDefault()}
    >
      <div className="w-full min-w-[460px] sm:min-w-0 max-w-4xl mx-auto h-full min-h-[174px] max-h-[290px] my-auto flex flex-col justify-center gap-1.5">
        {KEYBOARD_ROWS.map((row, rowIdx) => (
          <div key={rowIdx} className="flex-1 min-h-[32px] max-h-[50px] flex items-center gap-1 sm:gap-1.5 w-full">
            {row.map((key, keyIdx) => {
              const isModifier = key.kind === "shift" || key.kind === "caps";
              const isActiveModifier = (key.kind === "shift" && isShift) || (key.kind === "caps" && isCaps);

              if (key.kind === "char") {
                const useUpper = key.isLetter ? isShift !== isCaps : isShift;
                const primary = useUpper ? key.shifted : key.normal;
                return (
                  <button
                    key={`${rowIdx}-${keyIdx}`}
                    type="button"
                    disabled={disabled}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => handleKeyPress(key)}
                    style={{ flex: key.flex ?? 1 }}
                    aria-label={key.isLetter ? `Key ${primary}` : `Symbol ${primary} (${key.normal} / ${key.shifted})`}
                    className={cn(baseKeyClass, defaultKeyColors, "relative min-w-0 px-1")}
                    title={key.isLetter ? primary : `${key.normal} / ${key.shifted}`}
                  >
                    {!key.isLetter && (
                      <span className="absolute top-0.5 right-1 text-[9px] leading-none text-[var(--subtle)] font-normal">
                        {useUpper ? key.normal : key.shifted}
                      </span>
                    )}
                    <span className="text-[13px] leading-none">{primary}</span>
                  </button>
                );
              }

              return (
                <button
                  key={`${rowIdx}-${keyIdx}`}
                  type="button"
                  disabled={disabled}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => handleKeyPress(key)}
                  style={{ flex: key.flex ?? 1 }}
                  aria-label={key.ariaLabel ?? key.label}
                  aria-pressed={isModifier ? isActiveModifier : undefined}
                  className={cn(baseKeyClass, isActiveModifier ? modifierActiveColors : defaultKeyColors, "min-w-0 px-1.5 text-[11px]")}
                >
                  {renderSpecialContent(key)}
                </button>
              );
            })}
          </div>
        ))}
      </div>
    </div>
  );
};
