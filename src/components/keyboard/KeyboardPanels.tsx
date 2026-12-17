import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { forgetClips, getClips, readClipboard, subscribeClips } from "../../lib/keyboard-clipboard";
import { KEYBOARD_LANGUAGES, languageInfo, lettersLabel, type KeyboardLanguage } from "../../lib/keyboard-layouts";
import { deleteBack, insertText, type TextField } from "../../lib/keyboard-typing";
import { readStored, writeStored, type KeyboardWords } from "../../lib/keyboard-words";
import { openPhonesKeyboard } from "../../lib/phone-keyboard";
import { Icon, type IconName } from "../../ui/Icon";

/* ---------- Emoji ---------- */

const RECENT_KEY = "kurogane-keyboard-emoji";
const RECENT_LIMIT = 30;

/** As in phone-keyboard.css. */
const ROWS = 4;
const COLUMN = 42;
const SECTION_GAP = 20;

const GROUPS = [
  ["recent", "history"], ["smileys", "emoji"], ["nature", "leaf"], ["food", "hamburger"], ["activity", "football"],
  ["travel", "car"], ["objects", "bulb"], ["symbols", "heart-outline"], ["flags", "flag"],
] as const satisfies readonly (readonly [string, IconName])[];
type Group = (typeof GROUPS)[number][0];
type Lists = Partial<Record<Group, readonly string[]>>;

function recentEmoji(): string[] {
  return readStored(RECENT_KEY).split(" ").filter(Boolean).slice(0, RECENT_LIMIT);
}

type PanelProps = { field: TextField; words: KeyboardWords; language: KeyboardLanguage };

export function EmojiPanel({ field, words, language, onKeys }: PanelProps & { onKeys: () => void }) {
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

  const groups = GROUPS.filter(([id]) => lists[id]?.length);
  const section = (id: Group) => strip.current?.querySelector<HTMLElement>(`[data-group="${id}"]`);
  const onScroll = () => {
    const x = (strip.current?.scrollLeft ?? 0) + 60;
    const reached = groups.filter(([id]) => (section(id)?.offsetLeft ?? Infinity) <= x).pop();
    if (reached) setCurrent(reached[0]);
  };
  const pick = (emoji: string) => {
    insertText(field, emoji);
    const recent = [emoji, ...recentEmoji().filter((entry) => entry !== emoji)];
    writeStored(RECENT_KEY, recent.slice(0, RECENT_LIMIT).join(" "));
  };

  return (
    <div className="keyboard-panel keyboard-emoji">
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
        <button type="button" tabIndex={-1} aria-label="Delete" onClick={() => deleteBack(field)}>
          <Icon name="backspace" size={22} />
        </button>
      </div>
    </div>
  );
}

/* ---------- Clipboard ---------- */

async function pasteInto(field: TextField): Promise<void> {
  await readClipboard();
  const [first] = getClips();
  if (first) insertText(field, first.text);
}

export function ClipboardPanel({ field, words, language }: PanelProps) {
  const clips = useSyncExternalStore(subscribeClips, getClips);
  // The browser does not copy out of password fields either.
  const hidden = field.type === "password";
  return (
    <div className="keyboard-panel keyboard-clipboard" dir={language === "ar" ? "rtl" : "ltr"}>
      <div className="keyboard-tools">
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
      {clips.length ? (
        <div className="keyboard-clips">
          {clips.map((clip) => (
            <button
              key={clip.text}
              type="button"
              tabIndex={-1}
              className="keyboard-clip"
              dir="auto"
              onClick={() => insertText(field, clip.text)}
            >
              {clip.secret ? words.secret : clip.text.slice(0, 200)}
            </button>
          ))}
          <button type="button" tabIndex={-1} className="keyboard-clear" onClick={forgetClips}>{words.clear}</button>
        </div>
      ) : <p className="keyboard-empty">{words.empty}</p>}
    </div>
  );
}

/* ---------- Languages ---------- */

export function LanguagePanel({ field, words, language, onPick }: PanelProps & { onPick: (language: KeyboardLanguage) => void }) {
  return (
    <div className="keyboard-panel keyboard-languages">
      {KEYBOARD_LANGUAGES.map((entry) => (
        <button
          key={entry}
          type="button"
          tabIndex={-1}
          lang={entry}
          aria-pressed={entry === language}
          onClick={() => onPick(entry)}
        >
          {languageInfo(entry).name}
        </button>
      ))}
      <button type="button" tabIndex={-1} className="keyboard-phones" onClick={() => openPhonesKeyboard(field)}>
        <Icon name="keyboard" size={22} />
        <span dir="auto">{words.phone}<small>{words.phoneNote}</small></span>
      </button>
    </div>
  );
}
