"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  transpilePythonToJava,
  type TranspileResult,
} from "@/lib/pythonToJava";

export function usePythonToJava() {
  const [isConverting, setIsConverting] = useState(false);
  const [conversionResult, setConversionResult] =
    useState<TranspileResult | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  const convert = useCallback((pythonSource: string) => {
    if (timerRef.current) clearTimeout(timerRef.current);
    setIsConverting(true);
    // Brief yield so the loading state renders smoothly before synchronous AST transpilation completes
    timerRef.current = setTimeout(() => {
      const res = transpilePythonToJava(pythonSource);
      setConversionResult(res);
      setIsConverting(false);
      timerRef.current = null;
    }, 180);
  }, []);

  const resetConversion = useCallback(() => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
    setIsConverting(false);
    setConversionResult(null);
  }, []);

  return {
    isConverting,
    conversionResult,
    convert,
    resetConversion,
  };
}
