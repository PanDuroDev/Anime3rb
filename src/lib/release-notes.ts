export type NoteSpan = { text: string; strong?: boolean };
export type NoteLine = { kind: "heading" | "text" | "item"; level: number; spans: NoteSpan[] };

const spans = (source: string): NoteSpan[] =>
  source
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .split(/(\*\*[^*]+\*\*|__[^_]+__)/)
    .filter(Boolean)
    .map((part) => {
      const strong = /^(?:\*\*|__)([\s\S]+)(?:\*\*|__)$/.exec(part);
      return strong ? { text: strong[1].replace(/`/g, ""), strong: true } : { text: part.replace(/`/g, "") };
    });

/**
 * Reads the small part of Markdown that the release notes use: headings, bullets
 * (one level deep) and bold. Links keep their words. Everything stays plain text.
 */
export function parseReleaseNotes(notes: string): NoteLine[] {
  const lines: { kind: NoteLine["kind"]; level: number; text: string }[] = [];
  let joinable = false;
  for (const raw of notes.replace(/<!--[\s\S]*?-->/g, "").split(/\r?\n/)) {
    const text = raw.trim();
    if (!text || /^(?:-{3,}|\*{3,})$/.test(text)) {
      joinable = false;
      continue;
    }
    const heading = /^#{1,6}\s+(.+)$/.exec(text);
    const item = /^(\s*)[-*+]\s+(.+)$/.exec(raw);
    if (heading) lines.push({ kind: "heading", level: 0, text: heading[1] });
    else if (item) lines.push({ kind: "item", level: item[1].length >= 2 ? 1 : 0, text: item[2].trim() });
    else if (joinable) lines[lines.length - 1].text += ` ${text}`;
    else lines.push({ kind: "text", level: 0, text });
    joinable = !heading;
  }
  return lines.map(({ kind, level, text }) => ({ kind, level, spans: spans(text) }));
}
