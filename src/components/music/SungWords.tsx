import { useLayoutEffect, useMemo, useRef, type CSSProperties } from "react";
import type { LyricWord } from "../../lib/music-api";

const RTL = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufeff]/;
/** Scripts written without spaces, where a line may break between any two letters. */
const UNSPACED = /[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff\u0e00-\u0e7f]/;
/** Half the width of the soft edge between sung and unsung, in % of a word. */
const EDGE = 6;

/** Syllables that make up one written word stay together. */
export function wholeWords(words: LyricWord[]): LyricWord[][] {
  const groups: LyricWord[][] = [];
  for (const word of words) {
    const group = groups[groups.length - 1];
    const before = group?.[group.length - 1].text;
    const joined = before && !/\s$/.test(before) && !UNSPACED.test(before.slice(-1)) && !UNSPACED.test(word.text[0] ?? "");
    if (joined) group.push(word);
    else groups.push([word]);
  }
  return groups;
}

/** How much of a word has been sung, 0 to 1. */
export function sungShare(word: LyricWord, ms: number): number {
  if (ms <= word.startMs) return 0;
  if (ms >= word.endMs) return 1;
  return (ms - word.startMs) / (word.endMs - word.startMs);
}

/**
 * A line that fills in letter by letter as it is sung. `clock` gives the time
 * in the lyrics' own milliseconds. It paints the words directly on each frame:
 * React only renders when the line changes.
 *
 * With `follow`, a line wider than its parent scrolls along with the singing.
 */
export function SungWords({ words, clock, running, follow = false }: {
  words: LyricWord[];
  clock: () => number;
  running: boolean;
  follow?: boolean;
}) {
  const root = useRef<HTMLSpanElement>(null);
  const read = useRef(clock);
  read.current = clock;
  const groups = useMemo(() => wholeWords(words), [words]);
  // Words set apart as blocks would be reordered inside right-to-left text.
  const rtl = useMemo(() => words.some((word) => RTL.test(word.text)), [words]);

  const paint = useRef(() => {});
  paint.current = () => {
    const box = root.current;
    if (!box) return;
    const ms = read.current();
    let current: HTMLElement | null = null;
    box.querySelectorAll<HTMLElement>(".sung-part").forEach((part, index) => {
      const word = words[index];
      if (!word) return;
      const share = sungShare(word, ms);
      const value = `${(share * (100 + 2 * EDGE) - EDGE).toFixed(1)}%`;
      if (part.style.getPropertyValue("--sung") !== value) part.style.setProperty("--sung", value);
      if (ms >= word.startMs) current = part;
    });
    box.querySelectorAll<HTMLElement>(".sung-word").forEach((element, index) => {
      element.classList.toggle("is-sung", ms >= (groups[index]?.[0].startMs ?? Infinity));
    });
    const frame = box.parentElement;
    if (follow && frame && frame.scrollWidth > frame.clientWidth) {
      const target = (current ?? box.querySelector<HTMLElement>(".sung-part"))?.getBoundingClientRect();
      const view = frame.getBoundingClientRect();
      if (target) {
        const off = target.left + target.width / 2 - (view.left + view.width / 2);
        if (Math.abs(off) > 1) frame.scrollLeft += Math.sign(off) * Math.ceil(Math.abs(off) * 0.12);
      }
    }
  };

  // Paused, the time only moves when the listener seeks, which renders this.
  useLayoutEffect(() => paint.current());
  useLayoutEffect(() => {
    if (!running) return;
    let frame = requestAnimationFrame(function tick() {
      paint.current();
      frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [running]);

  return (
    <span ref={root} className={`sung${rtl ? " is-rtl" : ""}`} style={{ "--edge": `${EDGE}%` } as CSSProperties}>
      {groups.map((group, index) => {
        const last = group[group.length - 1];
        return (
          <span key={`${group[0].startMs}-${index}`}>
            <span className="sung-word">
              {group.map((word, part) => (
                <span key={part} className={`sung-part${RTL.test(word.text) ? " is-rtl" : ""}`}>{word.text.trimEnd()}</span>
              ))}
            </span>
            {/\s$/.test(last.text) ? " " : ""}
          </span>
        );
      })}
    </span>
  );
}
