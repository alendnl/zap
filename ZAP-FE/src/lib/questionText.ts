export interface Picture {
  /** What the picture shows, for screen readers and when it cannot load. */
  alt: string;
  src: string;
}

const PICTURE = /^!\[([^\]\n]*)\]\(([^()\s]+)\)\s*$/;
const PARTS = /(```[\s\S]*?```|^!\[[^\]\n]*\]\([^()\s]+\)[ \t]*$)/gm;

/** Cuts a question's text at its ``` blocks and at its pictures, `![what it shows](address)` on a line of their own. */
export function splitQuestionText(text: string): string[] {
  return text.split(PARTS);
}

/** The picture of such a line. Null for other text, and for an address that is not a picture's. */
export function parsePicture(part: string): Picture | null {
  const match = PICTURE.exec(part);
  if (!match || !/^(https:\/\/|\/images\/|data:image\/)/.test(match[2])) return null;
  return { alt: match[1], src: match[2] };
}
