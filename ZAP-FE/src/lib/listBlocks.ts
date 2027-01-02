export interface ListItem {
  marker: string;
  text: string;
  /** 0 for a point, 1 for a point under a point. */
  depth: number;
}

export type TextBlock = { kind: "text"; text: string } | { kind: "list"; items: ListItem[] };

// Not `*`: questions print star patterns such as "* * *".
const LIST_LINE = /^(\s*)([-•]|\d{1,2}[.)])\s+(\S.*)$/;

/** Splits text into paragraphs and lists. Text with no list comes back unchanged, as one block. */
export function splitLists(text: string): TextBlock[] {
  const blocks: TextBlock[] = [];
  let plain: string[] = [];
  let hasList = false;

  const flush = (last: boolean) => {
    let value = plain.join("\n");
    if (hasList) value = value.replace(/^(\s*\n)+/, "");
    if (!last) value = value.trimEnd();
    if (value.trim()) blocks.push({ kind: "text", text: value });
    plain = [];
  };

  for (const line of text.split("\n")) {
    const match = LIST_LINE.exec(line);
    if (!match) {
      plain.push(line);
      continue;
    }
    flush(false);
    hasList = true;
    const item = {
      marker: /\d/.test(match[2]) ? match[2] : "•",
      text: match[3],
      depth: match[1].length >= 2 ? 1 : 0,
    };
    const previous = blocks[blocks.length - 1];
    if (previous?.kind === "list") previous.items.push(item);
    else blocks.push({ kind: "list", items: [item] });
  }
  if (!hasList) return [{ kind: "text", text }];
  flush(true);
  return blocks;
}
