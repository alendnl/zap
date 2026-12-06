"use client";

import React, { createContext, useContext, useEffect, useState, useCallback } from "react";

export type Theme = "dark" | "light";

interface ThemeContextType {
  theme: Theme;
  mounted: boolean;
  toggleTheme: () => void;
  setTheme: (theme: Theme) => void;
}

const ThemeContext = createContext<ThemeContextType>({
  theme: "dark",
  mounted: false,
  toggleTheme: () => {},
  setTheme: () => {},
});

const THEME_STORAGE_KEYS = ["zap-theme", "zap_theme", "theme"] as const;

function readStoredTheme(): Theme {
  if (typeof window === "undefined") return "dark";
  try {
    for (const key of THEME_STORAGE_KEYS) {
      const val = localStorage.getItem(key);
      if (val === "light" || val === "dark") return val;
    }
    if (document.documentElement.classList.contains("light")) return "light";
    if (document.documentElement.classList.contains("dark")) return "dark";
  } catch {
    // Ignore storage read restrictions
  }
  return "dark";
}

function persistTheme(nextTheme: Theme): void {
  try {
    for (const key of THEME_STORAGE_KEYS) {
      localStorage.setItem(key, nextTheme);
    }
    document.cookie = `zap-theme=${nextTheme}; path=/; max-age=31536000; SameSite=Lax`;
  } catch {
    // Ignore storage write restrictions
  }
}

export const ThemeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  // Always initialize to "dark" on both SSR and first client render to prevent hydration mismatch.
  const [theme, setThemeState] = useState<Theme>("dark");
  const [mounted, setMounted] = useState<boolean>(false);

  const applyTheme = useCallback((nextTheme: Theme) => {
    if (typeof document === "undefined") return;
    const root = document.documentElement;
    if (nextTheme === "light") {
      root.classList.remove("dark");
      root.classList.add("light");
      root.style.colorScheme = "light";
      root.setAttribute("data-theme", "light");
    } else {
      root.classList.remove("light");
      root.classList.add("dark");
      root.style.colorScheme = "dark";
      root.setAttribute("data-theme", "dark");
    }
  }, []);

  const setTheme = useCallback(
    (newTheme: Theme) => {
      setThemeState(newTheme);
      persistTheme(newTheme);
      applyTheme(newTheme);
    },
    [applyTheme]
  );

  const toggleTheme = useCallback(() => {
    setThemeState((prev) => {
      const next: Theme = prev === "dark" ? "light" : "dark";
      persistTheme(next);
      applyTheme(next);
      return next;
    });
  }, [applyTheme]);

  useEffect(() => {
    const resolved = readStoredTheme();
    setThemeState(resolved);
    applyTheme(resolved);
    setMounted(true);

    const handleStorage = (e: StorageEvent) => {
      if (
        e.key &&
        (THEME_STORAGE_KEYS as readonly string[]).includes(e.key) &&
        (e.newValue === "light" || e.newValue === "dark")
      ) {
        setThemeState(e.newValue);
        applyTheme(e.newValue);
      }
    };

    window.addEventListener("storage", handleStorage);
    return () => window.removeEventListener("storage", handleStorage);
  }, [applyTheme]);

  return (
    <ThemeContext.Provider value={{ theme, mounted, toggleTheme, setTheme }}>
      {children}
    </ThemeContext.Provider>
  );
};

export const useTheme = () => useContext(ThemeContext);
