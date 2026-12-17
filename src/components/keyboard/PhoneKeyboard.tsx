import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { readClipboard, startClipboard } from "../../lib/keyboard-clipboard";
import { isKeyboardLanguage, languageInfo, type KeyboardLanguage } from "../../lib/keyboard-layouts";
import { startSuggestions } from "../../lib/keyboard-suggestions";
import { fieldKind, type TextField } from "../../lib/keyboard-typing";
import { keyboardWords, readLanguages, writeLanguages, type LanguagePair } from "../../lib/keyboard-words";
import {
  closePhoneKeyboard, keepClickOnKeyboard, keyboardField, openPhonesKeyboard, showFieldAbove, startPhoneKeyboard, subscribeKeyboardField,
} from "../../lib/phone-keyboard";
import { canTypeByVoice, getVoice, startVoice, stopVoice, subscribeVoice } from "../../lib/voice-typing";
import { exits } from "../../lib/motion";
import { Icon } from "../../ui/Icon";
import KeyboardKeys from "./KeyboardKeys";
import { ClipboardPanel, EmojiPanel, LanguageMenu } from "./KeyboardPanels";
import KeyboardSuggestions from "./KeyboardSuggestions";

/** A press on the globe this long opens the list of languages. */
const HOLD_MS = 400;

type Panel = "keys" | "emoji" | "clipboard";

/** The app's own keyboard on phones, in place of the phone's. */
export default function PhoneKeyboard() {
  const field = useSyncExternalStore(subscribeKeyboardField, keyboardField);
  useEffect(() => {
    const stops = [startPhoneKeyboard(), startClipboard(), startSuggestions()];
    return () => stops.forEach((stop) => stop());
  }, []);
  return field ? <Keyboard field={field} /> : null;
}

/** Passwords and addresses start in English, whatever was used last. */
function firstLanguages(plain: boolean): LanguagePair {
  const [current, before] = readLanguages();
  return plain || current === "en" ? [current, before] : ["en", current];
}

function Keyboard({ field }: { field: TextField }) {
  const kind = fieldKind(field);
  const plain = kind === "text" || kind === "number";
  const node = useRef<HTMLDivElement>(null);
  const [languages, setLanguages] = useState(() => firstLanguages(plain));
  const [panel, setPanel] = useState<Panel>("keys");
  const [listed, setListed] = useState(false);
  const [chosen, setChosen] = useState<string | null>(null);
  const [language, before] = languages;
  const words = keyboardWords(language);
  const voice = useSyncExternalStore(subscribeVoice, getVoice);
  const [hears] = useState(canTypeByVoice);

  useEffect(() => {
    setLanguages(firstLanguages(plain));
    setPanel("keys");
    setListed(false);
    return stopVoice;
  }, [field, plain]);

  const useLanguage = (next: KeyboardLanguage) => {
    setPanel("keys");
    setListed(false);
    if (next === language) return;
    stopVoice();
    setLanguages([next, language]);
    if (plain) writeLanguages([next, language]);
  };

  // The globe: a press goes to the other language, a long one to the list,
  // where the finger can slide to a row without letting go.
  const holding = useRef(0);
  const held = useRef(false);
  const holdGlobe = () => {
    held.current = false;
    window.clearTimeout(holding.current);
    holding.current = window.setTimeout(() => { held.current = true; setListed(true); }, HOLD_MS);
  };
  const rowAt = (x: number, y: number) =>
    document.elementFromPoint?.(x, y)?.closest<HTMLElement>("[data-language]")?.dataset.language ?? null;
  const pickRow = (row: string | null) => {
    if (row === "phone") openPhonesKeyboard(field);
    else if (row && isKeyboardLanguage(row)) useLanguage(row);
  };
  const leaveGlobe = () => { window.clearTimeout(holding.current); setChosen(null); };
  useEffect(() => () => window.clearTimeout(holding.current), []);

  // The page makes room for the keyboard, and shows the field above it.
  useLayoutEffect(() => {
    const element = node.current;
    if (!element) return;
    const root = document.documentElement;
    // Android enlarges text with its own setting, but a key has no room for it.
    const probe = document.createElement("i");
    probe.className = "keyboard-probe";
    element.append(probe);
    if (probe.offsetHeight) element.style.setProperty("--text", String(100 / probe.offsetHeight));
    probe.remove();
    const measure = () => root.style.setProperty("--phone-keyboard", `${element.offsetHeight}px`);
    root.dataset.keyboard = "open";
    measure();
    const observer = typeof ResizeObserver === "function" ? new ResizeObserver(measure) : null;
    observer?.observe(element);
    return () => {
      observer?.disconnect();
      delete root.dataset.keyboard;
      root.style.removeProperty("--phone-keyboard");
    };
  }, []);
  useEffect(() => {
    const frame = requestAnimationFrame(() => showFieldAbove(field, node.current?.offsetHeight ?? 0));
    return () => cancelAnimationFrame(frame);
  }, [field]);

  const setNode = useCallback((element: HTMLDivElement | null) => {
    node.current = element;
    const leave = exits.sheet(element);
    return () => { node.current = null; leave?.(); };
  }, []);

  const status = voice.status === "off" ? "" : words[voice.status === "problem" ? voice.problem : "listening"];

  return (
    <div
      ref={setNode}
      className="phone-keyboard"
      role="group"
      aria-label="Keyboard"
      dir="ltr"
      lang={language}
      // The field keeps the focus, and its cursor, while keys are pressed.
      onPointerDown={(event) => {
        event.preventDefault();
        keepClickOnKeyboard(event.target instanceof Element ? event.target.closest("button") : null);
      }}
      onMouseDown={(event) => event.preventDefault()}
      onContextMenu={(event) => event.preventDefault()}
    >
      {panel === "keys" && (
        <KeyboardSuggestions
          field={field}
          language={language}
          onClipboard={() => { void readClipboard(); setPanel("clipboard"); }}
          onHide={closePhoneKeyboard}
        />
      )}
      {panel === "keys" && (
        <KeyboardKeys key={language} field={field} language={language} onEmoji={() => setPanel("emoji")} />
      )}
      {panel === "emoji" && (
        <EmojiPanel field={field} words={words} language={language} onKeys={() => setPanel("keys")} />
      )}
      {panel === "clipboard" && (
        <ClipboardPanel field={field} words={words} language={language} onKeys={() => setPanel("keys")} />
      )}
      <div className="keyboard-bar">
        {kind === "number" ? <span /> : (
          <button
            type="button"
            tabIndex={-1}
            aria-label={`Keyboard language: ${languageInfo(language).name}`}
            aria-expanded={listed}
            onPointerDown={holdGlobe}
            onPointerMove={(event) => { if (held.current && listed) setChosen(rowAt(event.clientX, event.clientY)); }}
            onPointerUp={() => { pickRow(chosen); leaveGlobe(); }}
            onPointerCancel={leaveGlobe}
            onClick={() => {
              if (held.current) held.current = false;
              else useLanguage(before);
            }}
          >
            <Icon name="globe" size={29} />
          </button>
        )}
        {status && <p className="keyboard-status" role="status" dir="auto">{status}</p>}
        {hears && kind === "text" ? (
          <button
            type="button"
            tabIndex={-1}
            className="keyboard-voice"
            aria-label="Type by voice"
            aria-pressed={voice.status === "listening"}
            onClick={() => {
              if (voice.status === "listening") stopVoice();
              else startVoice(field, languageInfo(language).tag);
            }}
          >
            <Icon name="mic" size={30} />
          </button>
        ) : <span />}
      </div>
      {listed && (
        <LanguageMenu
          words={words}
          current={language}
          before={before}
          chosen={chosen}
          onPick={useLanguage}
          onPhone={() => openPhonesKeyboard(field)}
          onClose={() => setListed(false)}
        />
      )}
    </div>
  );
}
