/**
 * Both are off until they are needed. The API keeps its attendance calls.
 * To turn one on, set its variable to "true" and build again.
 *
 * Next.js puts a value into the page only if the name is written out in full.
 */
const isOn = (value: string | undefined): boolean => value === "true" || value === "1";

/** Attendance with a QR code. Off: students and admins see nothing about attendance. */
export const ATTENDANCE_ENABLED = isOn(process.env.NEXT_PUBLIC_ENABLE_ATTENDANCE);

/** Face check after the QR code. The API needs ENABLE_FACE_AUTH=true as well and has the last word. */
export const DEFAULT_FACE_AUTH_ENABLED =
  ATTENDANCE_ENABLED && isOn(process.env.NEXT_PUBLIC_ENABLE_FACE_AUTH);
