import assert from "node:assert/strict";
import test from "node:test";
import { ApiError, createApiClient, formatApiError } from "../apiClient.ts";
import { isTemporary } from "../submissionPolling.ts";

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(body === undefined ? "" : JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

test("sends Authorization, X-ZAP-ENV, and JSON body", async () => {
  const seen: Array<{ url: string; init: RequestInit | undefined }> = [];
  const client = createApiClient({
    baseUrl: () => "https://api.test",
    getToken: () => "tok-123",
    getEnv: () => "production",
    fetchImpl: async (input, init) => {
      seen.push({ url: String(input), init });
      return jsonResponse({ ok: true });
    },
  });

  const data = await client.post<{ ok: boolean }>("/api/v1/items", {
    body: { name: "alpha" },
  });
  assert.deepEqual(data, { ok: true });
  assert.equal(seen[0].url, "https://api.test/api/v1/items");
  const headers = new Headers(seen[0].init?.headers);
  assert.equal(headers.get("Authorization"), "Bearer tok-123");
  assert.equal(headers.get("X-ZAP-ENV"), "production");
  assert.equal(headers.get("Content-Type"), "application/json");
  assert.equal(seen[0].init?.body, JSON.stringify({ name: "alpha" }));
});

test("handles 204 and empty 200 answers", async () => {
  const client = createApiClient({
    baseUrl: () => "https://api.test",
    getToken: () => null,
    fetchImpl: async (_url, init) => {
      if (init?.method === "DELETE") return new Response(null, { status: 204 });
      return new Response("", { status: 200 });
    },
  });

  assert.equal(await client.delete("/api/v1/items/1"), undefined);
  assert.equal(await client.get("/api/v1/items/2"), undefined);
});

test("parses 409 clock detail, 422 validation list, and Retry-After", async () => {
  const client = createApiClient({
    baseUrl: () => "https://api.test",
    getToken: () => "tok",
    fetchImpl: async (input) => {
      const url = String(input);
      if (url.endsWith("/409")) {
        return jsonResponse(
          {
            detail: {
              message: "The contest is still running.",
              endsAt: "2026-12-28T12:00:00Z",
              serverNow: "2026-12-28T11:30:00Z",
            },
          },
          409
        );
      }
      if (url.endsWith("/422")) {
        return jsonResponse(
          {
            detail: [
              { loc: ["body", "password"], msg: "String should have at least 8 characters" },
              { loc: ["body", "email"], msg: "Field required" },
            ],
          },
          422
        );
      }
      return jsonResponse({ detail: "Too many requests" }, 429, { "Retry-After": "60" });
    },
  });

  await assert.rejects(
    () => client.post("/409"),
    (err: unknown) => {
      assert.ok(err instanceof ApiError);
      assert.equal(err.status, 409);
      assert.equal(err.message, "The contest is still running.");
      assert.deepEqual(err.detail, {
        message: "The contest is still running.",
        endsAt: "2026-12-28T12:00:00Z",
        serverNow: "2026-12-28T11:30:00Z",
      });
      return true;
    }
  );

  await assert.rejects(
    () => client.post("/422"),
    (err: unknown) => {
      assert.ok(err instanceof ApiError);
      assert.equal(err.status, 422);
      assert.equal(
        err.message,
        "password: String should have at least 8 characters; email: Field required"
      );
      return true;
    }
  );

  await assert.rejects(
    () => client.get("/429"),
    (err: unknown) => {
      assert.ok(err instanceof ApiError);
      assert.equal(err.status, 429);
      assert.equal(err.retryAfter, 60);
      assert.equal(isTemporary(err), true);
      return true;
    }
  );
});

test("network failure returns ApiError with status 0 and isTemporary true", async () => {
  const client = createApiClient({
    baseUrl: () => "https://api.test",
    fetchImpl: async () => {
      throw new TypeError("Failed to fetch");
    },
  });

  await assert.rejects(
    () => client.get("/api/v1/questions"),
    (err: unknown) => {
      assert.ok(err instanceof ApiError);
      assert.equal(err.status, 0);
      assert.equal(isTemporary(err), true);
      return true;
    }
  );
});

test("timeout throws ApiError with status 0", async () => {
  const client = createApiClient({
    baseUrl: () => "https://api.test",
    fetchImpl: async (_input, init) => {
      return await new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(new DOMException("Aborted", "AbortError"));
        });
      });
    },
  });

  await assert.rejects(
    () => client.get("/slow", { timeoutMs: 25 }),
    (err: unknown) => {
      assert.ok(err instanceof ApiError);
      assert.equal(err.status, 0);
      assert.match(err.message, /timed out/i);
      return true;
    }
  );
});

test("external AbortSignal cancels request without turning it into ApiError", async () => {
  const ac = new AbortController();
  const client = createApiClient({
    baseUrl: () => "https://api.test",
    fetchImpl: async (_input, init) => {
      return await new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(new DOMException("Cancelled by caller", "AbortError"));
        });
      });
    },
  });

  const promise = client.get("/cancel-me", { signal: ac.signal, timeoutMs: 5000 });
  ac.abort();
  await assert.rejects(
    () => promise,
    (err: unknown) => !(err instanceof ApiError) && (err as Error).name === "AbortError"
  );
});

test("five concurrent 401s trigger unauthorized handler once, and login 401 skips it", async () => {
  let calls = 0;
  const client = createApiClient({
    baseUrl: () => "https://api.test",
    getToken: () => "bad-tok",
    onUnauthorized: () => {
      calls += 1;
    },
    fetchImpl: async () => jsonResponse({ detail: "Please sign in again." }, 401),
  });

  // Login 401 must not trigger global unauthorized handler.
  await assert.rejects(() => client.post("/api/v1/auth/login", { body: {} }));
  assert.equal(calls, 0);

  const results = await Promise.allSettled([
    client.get("/api/v1/a"),
    client.get("/api/v1/b"),
    client.get("/api/v1/c"),
    client.get("/api/v1/d"),
    client.get("/api/v1/e"),
  ]);
  assert.ok(results.every((r) => r.status === "rejected"));
  assert.equal(calls, 1);

  // Reset allows the handler to fire again after a new sign-in.
  client.resetUnauthorizedGuard();
  await assert.rejects(() => client.get("/api/v1/f"));
  assert.equal(calls, 2);
});

test("formatApiError handles string, nested object, and fallback", () => {
  assert.equal(formatApiError("Bad input", 400), "Bad input");
  assert.equal(formatApiError({ detail: { message: "Custom" } }, 400), "Custom");
  assert.equal(formatApiError(null, 500, "Server down"), "Server down");
});
