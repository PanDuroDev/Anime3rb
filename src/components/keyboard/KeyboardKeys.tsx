import { useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import {
  capitals, keyboardRows, languageInfo, type KeyboardKey, type KeyboardLanguage, type KeyboardPlane, type ReturnAction,
} from "../../lib/keyboard-layouts";
import {
  deleteBack, fieldKind, insertText, moveCursor, pressReturn, returnAction, startsSentence, textBefore, type TextField,
} from "../../lib/keyboard-typing";
import { dropSuggestedSpace, finishWord, undoCorrection } from "../../lib/keyboard-correction";
import { Icon, type IconName } from "../../ui/Icon";
import { choiceAt, KeyboardBalloon, type HeldKey } from "./KeyboardBalloon";

/** A press this long opens a key's other letters, or turns the space bar into a trackpad. */
const HOLD_MS = 400;
/** Deleting repeats, and after a while takes whole words. */
const REPEAT_MS = 90;
const WORD_REPEAT_MS = 240;
const REPEATS_BEFORE_WORDS = 20;
/** The balloon of a quick tap stays this long, or it would not be seen. */
const BALLOON_MS = 70;
const DOUBLE_TAP_MS = 350;
const DOUBLE_SPACE_MS = 700;
/** Finger travel that moves the cursor by one letter. */
const TRACK_STEP = 9;

const RETURN_ICONS: Record<ReturnAction, IconName> = {
  search: "search-line", go: "arrow-right", next: "arrow-right", done: "check", return: "return",
};
const RETURN_NAMES: Record<ReturnAction, string> = {
  search: "Search", go: "Go", next: "Next", done: "Done", return: "Return",
};
const PLANE_NAMES: Record<KeyboardPlane, string> = {
  letters: "Letters", numbers: "Numbers", symbols: "Symbols", pad: "Numbers",
};

/** The letters under the digits of the number pad. */
const PAD_LETTERS = ["", "", "ABC", "DEF", "GHI", "JKL", "MNO", "PQRS", "TUV", "WXYZ"];

type Shift = "off" | "once" | "lock";

type Touch = {
  pointer: number;
  key: KeyboardKey;
  timer: number;
  /** The plane to go back to when a symbol was reached by sliding from a plane key. */
  home: KeyboardPlane | null;
  tracking: boolean;
  x: number;
};

export default function KeyboardKeys({ field, language, onEmoji }: {
  field: TextField;
  language: KeyboardLanguage;
  onEmoji: () => void;
}) {
  const kind = fieldKind(field);
  const action = returnAction(field);
  const firstPlane: KeyboardPlane = kind === "number" ? "pad" : "letters";
  const board = useRef<HTMLDivElement>(null);
  const [plane, setPlane] = useState<KeyboardPlane>(firstPlane);
  const [shift, setShift] = useState<Shift>(() => (startsSentence(field) ? "once" : "off"));
  const [held, setHeld] = useState<HeldKey | null>(null);
  const [tracking, setTracking] = useState(false);
  const [empty, setEmpty] = useState(() => !field.value);
  // As on the iPhone, there is nothing to search for yet.
  const idle = action === "search" && empty;
  const rows = useMemo(() => keyboardRows(language, plane, kind), [language, plane, kind]);
  const touch = useRef<Touch | null>(null);
  const last = useRef({ id: "", at: 0 });
  // Read by timers, and by quick presses that come before the next render.
  const now = useRef({ plane, shift, held, symbolTyped: false });

  const goTo = (next: KeyboardPlane) => {
    now.current.plane = next;
    now.current.symbolTyped = false;
    setPlane(next);
  };
  const turnShift = (next: Shift) => { now.current.shift = next; setShift(next); };
  const lingering = useRef(0);
  const hold = (next: HeldKey | null) => {
    const before = now.current.held;
    now.current.held = next;
    window.clearTimeout(lingering.current);
    if (!next && before?.key.kind === "char" && !before.more) {
      lingering.current = window.setTimeout(() => setHeld(null), BALLOON_MS);
    } else {
      setHeld(next);
    }
  };

  useEffect(() => {
    goTo(firstPlane);
    turnShift(startsSentence(field) ? "once" : "off");
    const place = () => `${field.selectionStart} ${field.value}`;
    let last = place();
    setEmpty(!field.value);
    // Capitals follow the text and the cursor, but a shift pressed by hand stays.
    const follow = () => {
      const next = place();
      if (next === last) return;
      last = next;
      setEmpty(!field.value);
      if (now.current.shift !== "lock") turnShift(startsSentence(field) ? "once" : "off");
    };
    field.addEventListener("input", follow);
    document.addEventListener("selectionchange", follow);
    return () => {
      field.removeEventListener("input", follow);
      document.removeEventListener("selectionchange", follow);
    };
  }, [field, firstPlane]);
  useEffect(() => () => {
    window.clearTimeout(touch.current?.timer);
    window.clearTimeout(lingering.current);
    touch.current = null;
  }, []);

  const shown = (text: string) => (now.current.shift === "off" ? text : capitals(language, text));

  const type = (text: string) => {
    const typed = shown(text);
    if (/^[.,!?;:،؟؛۔…]$/.test(typed)) {
      dropSuggestedSpace(field);
      finishWord(field, language, typed);
    } else {
      insertText(field, typed);
    }
    if (now.current.plane !== "numbers" && now.current.plane !== "symbols") return;
    // As on the iPhone, an apostrophe goes back to the letters, and so does a space after a symbol.
    if (text === "'") goTo("letters");
    else now.current.symbolTyped = true;
  };

  const space = () => {
    const quick = last.current.id === "space" && performance.now() - last.current.at < DOUBLE_SPACE_MS;
    // Two quick spaces end a sentence, but a search has none.
    if (quick && kind === "text" && action !== "search" && /[^\s.,،؟?!] $/.test(textBefore(field))) {
      deleteBack(field);
      insertText(field, ". ");
    } else {
      finishWord(field, language, " ");
    }
    if (now.current.symbolTyped) goTo("letters");
  };

  /** What a key does when the finger leaves it. Delete, shift and the planes act on the way down. */
  const commit = (key: KeyboardKey) => {
    const open = now.current.held;
    if (key.kind === "char") type(open?.more ? [key.text, ...key.more][open.choice] : key.text);
    else if (key.kind === "space") space();
    else if (key.kind === "return") { if (field.value || action !== "search") pressReturn(field); }
    else if (key.kind === "emoji") onEmoji();
    last.current = { id: key.id, at: performance.now() };
  };

  const remove = (count: number) => {
    const words = count > REPEATS_BEFORE_WORDS;
    if (count > 0 || !undoCorrection(field)) deleteBack(field, words);
    const wait = count === 0 ? HOLD_MS : words ? WORD_REPEAT_MS : REPEAT_MS;
    if (touch.current) touch.current.timer = window.setTimeout(() => remove(count + 1), wait);
  };

  const pressShift = () => {
    const double = last.current.id === "shift" && performance.now() - last.current.at < DOUBLE_TAP_MS;
    turnShift(double ? "lock" : now.current.shift === "off" ? "once" : "off");
    last.current = { id: "shift", at: performance.now() };
  };

  /** The key nearest to a point, so the gaps between keys belong to one of them too. */
  const keyAt = (x: number, y: number): { key: KeyboardKey; box: DOMRect } | null => {
    const lines = Array.from(board.current?.querySelectorAll<HTMLElement>(".keyboard-row") ?? []);
    const boxes = lines.map((line) => line.getBoundingClientRect());
    if (!boxes[0]?.width) return null;
    const row = Math.max(0, boxes.filter((box) => y >= box.top).length - 1);
    let found: { key: KeyboardKey; box: DOMRect } | null = null;
    let distance = Infinity;
    for (const element of lines[row].querySelectorAll<HTMLElement>("[data-key]")) {
      const box = element.getBoundingClientRect();
      const away = Math.max(box.left - x, x - box.right, 0);
      const key = keyOf(element);
      if (key && away < distance) { found = { key, box }; distance = away; }
    }
    return found;
  };
  /** The plane on screen, which is not always the one of this render. */
  const keyOf = (element: HTMLElement) => keyboardRows(language, now.current.plane, kind)
    .flatMap((row) => row.keys).find((key) => key.id === element.dataset.key);

  const rest = (key: KeyboardKey, box: DOMRect) => {
    const current = touch.current;
    if (!current) return;
    window.clearTimeout(current.timer);
    current.key = key;
    hold({ key, box, more: false, choice: 0 });
    if (key.kind === "char" && key.more.length) {
      current.timer = window.setTimeout(() => hold({ key, box, more: true, choice: 0 }), HOLD_MS);
    } else if (key.kind === "space") {
      current.timer = window.setTimeout(() => {
        current.tracking = true;
        setTracking(true);
        hold(null);
      }, HOLD_MS);
    }
  };

  const finish = (accept: boolean) => {
    const current = touch.current;
    if (!current) return;
    touch.current = null;
    window.clearTimeout(current.timer);
    const { key, home } = current;
    if (accept && !current.tracking) commit(key);
    if (home && key.kind === "char") goTo(home);
    if (current.tracking) setTracking(false);
    hold(null);
  };

  const onDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    // Two thumbs: the next key going down finishes the one before it.
    finish(true);
    const target = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-key]") : null;
    const pressed = target && keyOf(target);
    const hit = pressed ? { key: pressed, box: target.getBoundingClientRect() } : keyAt(event.clientX, event.clientY);
    if (!hit) return;
    const { key, box } = hit;
    touch.current = { pointer: event.pointerId, key, timer: 0, home: null, tracking: false, x: event.clientX };
    board.current?.setPointerCapture?.(event.pointerId);
    if (key.kind === "delete") {
      hold({ key, box, more: false, choice: 0 });
      remove(0);
    } else if (key.kind === "shift") {
      pressShift();
    } else if (key.kind === "plane" && key.to) {
      touch.current.home = now.current.plane;
      goTo(key.to);
    } else {
      rest(key, box);
    }
  };

  const onMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const current = touch.current;
    if (!current || current.pointer !== event.pointerId) return;
    if (current.tracking) {
      const steps = Math.trunc((event.clientX - current.x) / TRACK_STEP);
      current.x += steps * TRACK_STEP;
      for (let step = 0; step < Math.abs(steps); step += 1) moveCursor(field, steps > 0 ? "right" : "left");
      return;
    }
    const open = now.current.held;
    if (open?.more) {
      const choice = choiceAt(open, event.clientX);
      if (choice !== open.choice) hold({ ...open, choice });
      return;
    }
    // A finger slides between letters, or from a plane key to a symbol. A slip
    // off a letter onto another kind of key keeps the letter.
    if (current.key.kind !== "char" && current.key.kind !== "plane") return;
    const hit = keyAt(event.clientX, event.clientY);
    if (hit?.key.kind === "char" && hit.key.id !== current.key.id) rest(hit.key, hit.box);
  };

  const onEnd = (event: ReactPointerEvent<HTMLDivElement>, accept: boolean) => {
    if (touch.current?.pointer === event.pointerId) finish(accept);
  };

  /** Screen readers press a key without a finger on it. */
  const onPress = (key: KeyboardKey) => {
    if (key.kind === "delete") { if (!undoCorrection(field)) deleteBack(field); }
    else if (key.kind === "shift") pressShift();
    else if (key.kind === "plane" && key.to) goTo(key.to);
    else commit(key);
  };

  const keyName = (key: KeyboardKey): string => {
    switch (key.kind) {
      case "char": return shown(key.text);
      case "shift": return "Shift";
      case "delete": return "Delete";
      case "emoji": return "Emoji";
      case "space": return "Space";
      case "return": return RETURN_NAMES[action];
      case "plane": return PLANE_NAMES[key.to ?? "letters"];
    }
  };

  const keyFace = (key: KeyboardKey) => {
    switch (key.kind) {
      case "char": return plane === "pad"
        ? <>{key.text}<small>{PAD_LETTERS[Number(key.text)]}</small></>
        : shown(key.text);
      case "plane": return key.label;
      case "shift": return <Icon name={shift === "off" ? "shift" : "shift-on"} size={22} />;
      case "delete": return <Icon name={held?.key.id === key.id ? "backspace-on" : "backspace"} size={23} />;
      case "emoji": return <><Icon name="grin" size={23} /><Icon name="grin-on" size={23} /></>;
      case "return": return <Icon name={RETURN_ICONS[action]} size={22} />;
      // The language's name shows for a moment; its code stays in the corner.
      case "space": return (
        <>
          <i className="keyboard-language">{languageInfo(language).name}</i>
          <i className="keyboard-code">{language.toUpperCase()}</i>
        </>
      );
    }
  };

  const keyClass = (key: KeyboardKey) => [
    "keyboard-key",
    `is-${key.kind}`,
    held?.key.id === key.id ? "is-held" : "",
    key.kind === "shift" && shift === "lock" ? "is-locked" : "",
    key.kind === "return" && action !== "return" && !idle ? "is-action" : "",
  ].filter(Boolean).join(" ");

  // The iPhone shows no balloons over a password, where others could read along.
  const balloon = held?.key.kind === "char" && plane !== "pad" && (held.more || kind !== "password");

  return (
    <div
      ref={board}
      className={`keyboard-keys${tracking ? " is-tracking" : ""}`}
      data-script={languageInfo(language).arabic ? "arabic" : undefined}
      data-plane={plane}
      data-capitals={shift === "off" ? undefined : ""}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={(event) => onEnd(event, true)}
      onPointerCancel={(event) => onEnd(event, false)}
    >
      {rows.map((row, index) => (
        <div key={index} className="keyboard-row" style={{ "--side": row.side, "--gap": row.gap } as CSSProperties}>
          {row.keys.map((key) => (
            <button
              key={key.id}
              type="button"
              tabIndex={-1}
              data-key={key.id}
              className={keyClass(key)}
              style={{ flexGrow: key.width }}
              aria-label={keyName(key)}
              aria-disabled={key.kind === "return" && idle ? true : undefined}
              aria-pressed={key.kind === "shift" ? shift !== "off" : undefined}
              onClick={(event) => { if (event.detail === 0) onPress(key); }}
            >
              <span className="keyboard-cap">{keyFace(key)}</span>
            </button>
          ))}
        </div>
      ))}
      {balloon && <KeyboardBalloon held={held} shown={shown} />}
    </div>
  );
}
