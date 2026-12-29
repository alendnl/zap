/**
 * Returns a safe same-origin relative path for post-login redirects.
 * Rejects protocol-relative URLs (`//...`), external URLs (`https://...`),
 * backslash tricks (`/\...`), and control characters.
 */
export function sanitizeNextPath(value: string | null | undefined): string {
  if (!value) return "/";
  const trimmed = value.trim();
  if (!trimmed) return "/";
  if (!trimmed.startsWith("/")) return "/";
  if (trimmed.startsWith("//") || trimmed.startsWith("/\\")) return "/";
  if (/[\r\n\t\0]/.test(trimmed)) return "/";
  try {
    const parsed = new URL(trimmed, "https://zap.invalid");
    if (parsed.origin !== "https://zap.invalid") return "/";
    if (parsed.pathname.replace(/\/+$/, "") === "/login") return "/";
    const normalized = `${parsed.pathname}${parsed.search}${parsed.hash}`;
    if (!normalized.startsWith("/") || normalized.startsWith("//") || normalized.startsWith("/\\")) {
      return "/";
    }
    return normalized;
  } catch {
    return "/";
  }
}

export function buildLoginHref(currentPathWithSearch: string): string {
  const safeNext = sanitizeNextPath(currentPathWithSearch);
  if (safeNext === "/") return "/login";
  return `/login?next=${encodeURIComponent(safeNext)}`;
}
