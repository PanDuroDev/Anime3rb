import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  clearClips, deleteClip, deletePin, getClips, getPins, pinClip, readClipboard, subscribeClips, unpinClip,
} from "../../lib/keyboard-clipboard";
import { KEYBOARD_LANGUAGES, languageInfo, lettersLabel, type KeyboardLanguage } from "../../lib/keyboard-layouts";
import { wordKey } from "../../lib/keyboard-suggestions";
import { createOwnField, deleteBack, insertText, isPasswordField, type TextField } from "../../lib/keyboard-typing";
import { readStored, writeStored, type KeyboardWords } from "../../lib/keyboard-words";
import { correctsWords, setCorrectsWords } from "../../lib/keyboard-correction";
import { Icon, type IconName } from "../../ui/Icon";
import KeyboardKeys from "./KeyboardKeys";

/* ---------- Emoji ---------- */

const RECENT_KEY = "kurogane-keyboard-emoji";
const RECENT_LIMIT = 30;

/** A held delete starts to repeat after the first, and goes on at the second. */
const HOLD_MS = 400;
const REPEAT_MS = 90;

/** As in phone-keyboard.css. */
const ROWS = 4;
const COLUMN = 44;
const SECTION_GAP = 20;

const GROUPS = [
  ["recent", "history"], ["smileys", "grin"], ["nature", "leaf"], ["food", "hamburger"], ["activity", "football"],
  ["travel", "car"], ["objects", "bulb"], ["symbols", "heart-outline"], ["flags", "flag"],
] as const satisfies readonly (readonly [string, IconName])[];
type Group = (typeof GROUPS)[number][0];
type Lists = Partial<Record<Group, readonly string[]>>;

function recentEmoji(): string[] {
  return readStored(RECENT_KEY).split(" ").filter(Boolean).slice(0, RECENT_LIMIT);
}

type PanelProps = { field: TextField; words: KeyboardWords; language: KeyboardLanguage };

const NAMES: Record<KeyboardLanguage, () => Promise<{ EMOJI_NAMES: string }>> = {
  en: () => import("../../lib/keyboard-data/emoji-en"), ar: () => import("../../lib/keyboard-data/emoji-ar"),
  fa: () => import("../../lib/keyboard-data/emoji-fa"), ur: () => import("../../lib/keyboard-data/emoji-ur"),
  tr: () => import("../../lib/keyboard-data/emoji-tr"), fr: () => import("../../lib/keyboard-data/emoji-fr"),
  es: () => import("../../lib/keyboard-data/emoji-es"), de: () => import("../../lib/keyboard-data/emoji-de"),
  it: () => import("../../lib/keyboard-data/emoji-it"), pt: () => import("../../lib/keyboard-data/emoji-pt"),
  id: () => import("../../lib/keyboard-data/emoji-id"), ru: () => import("../../lib/keyboard-data/emoji-ru"),
};
const FOUND_LIMIT = 60;

type Named = { emoji: string; names: readonly string[] };

async function namedEmoji(language: KeyboardLanguage): Promise<Named[]> {
  const [{ EMOJI }, own, english] = await Promise.all([import("../../lib/emoji"), NAMES[language](), NAMES.en()]);
  const lists = [...new Set([own.EMOJI_NAMES, english.EMOJI_NAMES])].map((names) => names.split("|"));
  // The names are in the order of the emoji.
  return Object.values(EMOJI).flatMap((list) => list.split(" ")).map((emoji, index) => ({
    emoji,
    names: lists.flatMap((names) => names[index]?.split(" ").map(wordKey) ?? []),
  }));
}

/** Emoji with a name for every word of the search. Those called by it come before those about it. */
function findEmoji(all: readonly Named[], search: string): string[] {
  const terms = search.split(/\s+/).map(wordKey).filter(Boolean);
  if (!terms.length) return [];
  return all.flatMap(({ emoji, names }) => {
    const places = terms.map((term) => {
      const whole = names.indexOf(term);
      const start = whole < 0 ? names.findIndex((name) => name.startsWith(term)) : -1;
      return start < 0 ? whole : 100 + start;
    });
    return places.includes(-1) ? [] : [{ emoji, order: Math.max(...places) }];
  }).sort((left, right) => left.order - right.order).slice(0, FOUND_LIMIT).map(({ emoji }) => emoji);
}

function noteRecent(emoji: string): void {
  const recent = [emoji, ...recentEmoji().filter((entry) => entry !== emoji)];
  writeStored(RECENT_KEY, recent.slice(0, RECENT_LIMIT).join(" "));
}

/** The iPhone's emoji search: the letters type into it, and the page's field keeps its place. */
function EmojiSearch({ field, words, language, onClose }: PanelProps & { onClose: () => void }) {
  const [own] = useState(createOwnField);
  const [{ text, cursor }, setTyped] = useState({ text: "", cursor: 0 });
  const [all, setAll] = useState<readonly Named[]>([]);
  useEffect(() => {
    let active = true;
    void namedEmoji(language).then((named) => { if (active) setAll(named); }, () => undefined);
    return () => { active = false; };
  }, [language]);
  useEffect(() => {
    const read = () => setTyped({ text: own.value, cursor: own.selectionStart ?? own.value.length });
    const done = (event: KeyboardEvent) => {
      if (event.key !== "Enter") return;
      event.preventDefault();
      onClose();
    };
    own.addEventListener("input", read);
    own.addEventListener("keydown", done);
    return () => {
      own.removeEventListener("input", read);
      own.removeEventListener("keydown", done);
    };
  }, [own, onClose]);
  const found = useMemo(() => (text.trim() ? findEmoji(all, text) : recentEmoji()), [all, text]);

  return (
    <>
      <div className="keyboard-search-head">
        <div className="keyboard-search" role="status" aria-label={words.search} dir="auto">
          <Icon name="search-line" size={17} />
          {text ? <span>{text.slice(0, cursor)}<i />{text.slice(cursor)}</span> : <span><i /><small>{words.search}</small></span>}
        </div>
        <button type="button" tabIndex={-1} aria-label="Close emoji search" onClick={onClose}>
          <Icon name="close" size={18} />
        </button>
      </div>
      <div className="keyboard-found">
        {found.map((emoji) => (
          <button key={emoji} type="button" tabIndex={-1} onClick={() => { insertText(field, emoji); noteRecent(emoji); }}>{emoji}</button>
        ))}
        {!found.length && text.trim() !== "" && all.length > 0 && <p>{words.none}</p>}
      </div>
      <KeyboardKeys key={language} field={own} language={language} onEmoji={onClose} />
    </>
  );
}

export function EmojiPanel(props: PanelProps & { onKeys: () => void }) {
  const [searching, setSearching] = useState(false);
  const close = useCallback(() => setSearching(false), []);
  return searching ? <EmojiSearch {...props} onClose={close} /> : <EmojiList {...props} onSearch={() => setSearching(true)} />;
}

function EmojiList({ field, words, language, onKeys, onSearch }: PanelProps & { onKeys: () => void; onSearch: () => void }) {
  const strip = useRef<HTMLDivElement>(null);
  const [lists, setLists] = useState<Lists>({});
  const [current, setCurrent] = useState<Group>("smileys");

  useEffect(() => {
    let active = true;
    void import("../../lib/emoji").then(({ EMOJI }) => {
      if (!active) return;
      // Recent ones stay where they are while the panel is open.
      const all: Lists = { recent: recentEmoji() };
      for (const [id] of GROUPS) if (id !== "recent") all[id] = EMOJI[id].split(" ");
      setLists(all);
      if (all.recent?.length) setCurrent("recent");
    });
    return () => { active = false; };
  }, []);

  // Held, it goes on deleting, as the key under the letters does.
  const deleting = useRef(0);
  const stop = () => window.clearTimeout(deleting.current);
  const remove = (wait: number) => {
    deleteBack(field);
    stop();
    deleting.current = window.setTimeout(() => remove(REPEAT_MS), wait);
  };
  useEffect(() => stop, []);

  const groups = GROUPS.filter(([id]) => lists[id]?.length);
  const section = (id: Group) => strip.current?.querySelector<HTMLElement>(`[data-group="${id}"]`);
  const onScroll = () => {
    const x = (strip.current?.scrollLeft ?? 0) + 60;
    const reached = groups.filter(([id]) => (section(id)?.offsetLeft ?? Infinity) <= x).pop();
    if (reached) setCurrent(reached[0]);
  };
  const pick = (emoji: string) => {
    insertText(field, emoji);
    noteRecent(emoji);
  };

  return (
    <div className="keyboard-panel keyboard-emoji">
      <button type="button" tabIndex={-1} className="keyboard-search" dir="auto" onClick={onSearch}>
        <Icon name="search-line" size={17} /><small>{words.search}</small>
      </button>
      <div
        ref={strip}
        className="keyboard-emoji-strip"
        onScroll={onScroll}
        onClick={(event) => {
          const emoji = (event.target as Element).closest<HTMLElement>("[data-emoji]")?.dataset.emoji;
          if (emoji) pick(emoji);
        }}
      >
        {groups.map(([id]) => (
          <section
            key={id}
            data-group={id}
            aria-label={words[id]}
            // Known beforehand, so sections off the screen need not be laid out.
            style={{ width: Math.ceil((lists[id]?.length ?? 0) / ROWS) * COLUMN + SECTION_GAP }}
          >
            <h3>{words[id]}</h3>
            <div className="keyboard-emoji-grid">
              {lists[id]?.map((emoji) => (
                <button key={emoji} type="button" tabIndex={-1} data-emoji={emoji}>{emoji}</button>
              ))}
            </div>
          </section>
        ))}
      </div>
      <div className="keyboard-emoji-groups">
        <button type="button" tabIndex={-1} className="keyboard-emoji-back" aria-label="Letters" onClick={onKeys}>
          {lettersLabel(language)}
        </button>
        {groups.map(([id, icon]) => (
          <button
            key={id}
            type="button"
            tabIndex={-1}
            aria-label={words[id]}
            aria-pressed={id === current}
            onClick={() => {
              strip.current?.scrollTo({ left: section(id)?.offsetLeft ?? 0 });
              setCurrent(id);
            }}
          >
            <Icon name={icon} size={19} />
          </button>
        ))}
        <button
          type="button"
          tabIndex={-1}
          className="keyboard-emoji-delete"
          aria-label="Delete"
          onPointerDown={() => remove(HOLD_MS)}
          onPointerUp={stop}
          onPointerCancel={stop}
          // Screen readers press it without a finger.
          onClick={(event) => { if (event.detail === 0) deleteBack(field); }}
        >
          <Icon name="backspace" size={22} />
        </button>
      </div>
    </div>
  );
}

/* ---------- Clipboard ---------- */

async function pasteInto(field: TextField): Promise<void> {
  const text = await readClipboard() ?? getClips()[0]?.text;
  if (text) insertText(field, text);
}

export function ClipboardPanel({ field, words, language, onKeys }: PanelProps & { onKeys: () => void }) {
  const clips = useSyncExternalStore(subscribeClips, getClips);
  const pins = useSyncExternalStore(subscribeClips, getPins);
  const rows = [...pins.map((text) => ({ text, secret: false, pinned: true })), ...clips.map((clip) => ({ ...clip, pinned: false }))];
  // The browser does not copy out of password fields either.
  const hidden = isPasswordField(field);
  return (
    <div className="keyboard-panel keyboard-clipboard" dir={language === "ar" ? "rtl" : "ltr"}>
      <div className="keyboard-tools">
        <button type="button" tabIndex={-1} aria-label="Letters" onClick={onKeys}>
          <Icon name="keyboard" size={20} /><span>{lettersLabel(language)}</span>
        </button>
        <button type="button" tabIndex={-1} onClick={() => field.select()}>
          <Icon name="select-all" size={20} /><span>{words.all}</span>
        </button>
        <button type="button" tabIndex={-1} disabled={hidden} onClick={() => document.execCommand("copy")}>
          <Icon name="copy" size={20} /><span>{words.copy}</span>
        </button>
        <button type="button" tabIndex={-1} disabled={hidden} onClick={() => document.execCommand("cut")}>
          <Icon name="cut" size={20} /><span>{words.cut}</span>
        </button>
        <button type="button" tabIndex={-1} onClick={() => void pasteInto(field)}>
          <Icon name="paste" size={20} /><span>{words.paste}</span>
        </button>
      </div>
      {rows.length ? (
        <div className="keyboard-clips">
          {rows.map(({ text, secret, pinned }) => (
            <div key={text} className="keyboard-clip-row">
              <button type="button" tabIndex={-1} className="keyboard-clip" dir="auto" onClick={() => insertText(field, text)}>
                {secret ? words.secret : text.slice(0, 200)}
              </button>
              {/* A pin is saved, and a private text must not be. */}
              {!secret && (
                <button
                  type="button"
                  tabIndex={-1}
                  className="keyboard-clip-tool"
                  aria-label="Pin"
                  aria-pressed={pinned}
                  onClick={() => (pinned ? unpinClip : pinClip)(text)}
                >
                  <Icon name={pinned ? "pin-on" : "pin"} size={19} />
                </button>
              )}
              <button
                type="button"
                tabIndex={-1}
                className="keyboard-clip-tool"
                aria-label="Delete from clipboard"
                onClick={() => (pinned ? deletePin : deleteClip)(text)}
              >
                <Icon name="close" size={17} />
              </button>
            </div>
          ))}
          {clips.length > 0 && (
            <button type="button" tabIndex={-1} className="keyboard-clear" onClick={clearClips}>{words.clear}</button>
          )}
        </div>
      ) : <p className="keyboard-empty">{words.empty}</p>}
    </div>
  );
}

/* ---------- Languages ---------- */

/** The iPhone's list over the globe. The two in use are last, next to the finger. */
export function LanguageMenu({ words, current, before, chosen, onPick, onPhone, onClose }: {
  words: KeyboardWords;
  current: KeyboardLanguage;
  before: KeyboardLanguage;
  /** The row under a finger that came from the globe. */
  chosen: string | null;
  onPick: (language: KeyboardLanguage) => void;
  onPhone: () => void;
  onClose: () => void;
}) {
  const list = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { if (list.current) list.current.scrollTop = list.current.scrollHeight; }, []);
  const [corrects, setCorrects] = useState(correctsWords);
  const others = KEYBOARD_LANGUAGES.filter((entry) => entry !== current && entry !== before);
  return (
    <>
      <div className="keyboard-menu-away" onClick={onClose} />
      <div ref={list} className="keyboard-menu">
        <button type="button" tabIndex={-1} data-language="phone" data-chosen={chosen === "phone" || undefined} onClick={onPhone}>
          <span dir="auto">{words.phone}<small>{words.phoneNote}</small></span>
          <Icon name="keyboard" size={20} />
        </button>
        <button
          type="button"
          tabIndex={-1}
          aria-pressed={corrects}
          onClick={() => { setCorrectsWords(!corrects); setCorrects(!corrects); }}
        >
          <span dir="auto">{words.correct}</span>
          {corrects && <Icon name="check" size={18} />}
        </button>
        {[...others, before, current].map((entry) => (
          <button
            key={entry}
            type="button"
            tabIndex={-1}
            lang={entry}
            data-language={entry}
            data-chosen={chosen === entry || undefined}
            aria-pressed={entry === current}
            onClick={() => onPick(entry)}
          >
            <span>{languageInfo(entry).name}</span>
            {entry === current && <Icon name="check" size={18} />}
          </button>
        ))}
      </div>
    </>
  );
}
