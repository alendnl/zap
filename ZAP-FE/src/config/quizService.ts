/**
 * Address of the live quiz service (ZAP-QUIZ). Without it the quiz is hidden.
 * The name must be written out in full: Next.js puts the value in at build time.
 */
export const QUIZ_URL: string =
  process.env.NEXT_PUBLIC_QUIZ_URL?.replace(/\/+$/, "") ||
  (process.env.NODE_ENV === "development" ? "http://localhost:8090" : "");
