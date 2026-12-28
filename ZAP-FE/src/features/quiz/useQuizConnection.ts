"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { QUIZ_URL } from "@/config/quizService";
import { TOKEN_STORAGE_KEY } from "@/lib/apiClient";
import {
  QuizSocket,
  type AnyQuizState,
  type QuizConnection,
  type QuizEnd,
} from "./lib/quizSocket";

/** A short break is not worth a message. */
const SHOW_OFFLINE_AFTER_MS = 2000;

const readToken = () => {
  try {
    return localStorage.getItem(TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
};

interface Options<S extends AnyQuizState> {
  /** null: no connection. */
  quizId: string | null;
  initialState?: S;
  host?: boolean;
  fetchState: (id: string) => Promise<S>;
  /** Nothing more will come, so the connection can be closed. */
  isOver: (state: S) => boolean;
  onEnd: (end: QuizEnd, reason: string) => void;
}

/** The newest state of a running quiz. The service pushes it, see lib/quizSocket.ts. */
export function useQuizConnection<S extends AnyQuizState>(options: Options<S>) {
  const { quizId, host } = options;
  const [state, setState] = useState<S | null>(options.initialState ?? null);
  const [connection, setConnection] = useState<QuizConnection>("connecting");
  const [offline, setOffline] = useState(false);
  const socketRef = useRef<QuizSocket<S> | null>(null);
  const latest = useRef(options);
  latest.current = options;

  useEffect(() => {
    if (!quizId) return;
    const socket = new QuizSocket<S>({
      url: QUIZ_URL,
      quizId,
      host,
      getToken: readToken,
      fetchState: () => latest.current.fetchState(quizId),
      onState: (next) => {
        setState(next);
        if (latest.current.isOver(next)) socket.stop();
      },
      onCounts: (counts) =>
        setState((s) => {
          if (!s) return s;
          const { connected, ...rest } = counts;
          return { ...s, ...rest, ...(connected === undefined ? {} : { connected }) };
        }),
      onConnection: setConnection,
      onEnd: (end, reason) => {
        if (end !== "finished") latest.current.onEnd(end, reason);
      },
    });
    socketRef.current = socket;
    const initial = latest.current.initialState;
    if (initial) socket.accept(initial);
    if (!initial || !latest.current.isOver(initial)) socket.start();

    const wake = () => {
      if (document.visibilityState === "visible") socket.wake();
    };
    document.addEventListener("visibilitychange", wake);
    window.addEventListener("online", wake);
    return () => {
      document.removeEventListener("visibilitychange", wake);
      window.removeEventListener("online", wake);
      socket.stop();
      socketRef.current = null;
    };
  }, [quizId, host]);

  useEffect(() => {
    if (connection !== "connecting") {
      setOffline(false);
      return;
    }
    const timer = setTimeout(() => setOffline(true), SHOW_OFFLINE_AFTER_MS);
    return () => clearTimeout(timer);
  }, [connection]);

  const serverNow = useCallback(() => socketRef.current?.serverNow() ?? Date.now(), []);
  /** Changes the shown state until the next one comes. */
  const patch = useCallback((change: (state: S) => S) => setState((s) => (s ? change(s) : s)), []);
  /** Takes a state from the answer to a button. */
  const accept = useCallback((next: S) => {
    socketRef.current?.accept(next);
  }, []);

  return { state, offline, serverNow, patch, accept };
}

/** Milliseconds until a moment in the time of the service, never below 0. */
export function useCountdown(endsAt: number, serverNow: () => number, everyMs: number): number {
  const [remaining, setRemaining] = useState(0);
  useEffect(() => {
    if (!endsAt) {
      setRemaining(0);
      return;
    }
    const tick = () => setRemaining(Math.max(0, endsAt - serverNow()));
    tick();
    const id = setInterval(tick, everyMs);
    return () => clearInterval(id);
  }, [endsAt, everyMs, serverNow]);
  return remaining;
}
