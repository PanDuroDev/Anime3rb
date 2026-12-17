import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { readClipboard, startClipboard } from "../lib/keyboard-clipboard";
import type { KeyboardLanguage } from "../lib/keyboard-layouts";
import { fieldKind, type TextField } from "../lib/keyboard-typing";
import { KEYBOARD_WORDS, readStored, writeStored } from "../lib/keyboard-words";
import {
  closePhoneKeyboard, keepClickOnKeyboard, keyboardField, showFieldAbove, startPhoneKeyboard, subscribeKeyboardField,
} from "../lib/phone-keyboard";
import { exits } from "../lib/motion";
import { Icon } from "./Icon";
import KeyboardKeys from "./KeyboardKeys";
import { ClipboardPanel, EmojiPanel } from "./KeyboardPanels";

const LANGUAGE_KEY = "kurogane-keyboard-language";

type Panel = "keys" | "emoji" | "clipboard";

/** The app's own keyboard on phones, in place of the phone's. */
export default function PhoneKeyboard() {
  const field = useSyncExternalStore(subscribeKeyboardField, keyboardField);
  useEffect(() => {
    const stops = [startPhoneKeyboard(), startClipboard()];
    return () => stops.forEach((stop) => stop());
  }, []);
  return field ? <Keyboard field={field} /> : null;
}

function Keyboard({ field }: { field: TextField }) {
  const kind = fieldKind(field);
  const node = useRef<HTMLDivElement>(null);
  const [chosen, setChosen] = useState<KeyboardLanguage>(() => (readStored(LANGUAGE_KEY) === "ar" ? "ar" : "en"));
  // Passwords and addresses start in English, whatever was used last.
  const [latin, setLatin] = useState(true);
  const plain = kind === "text" || kind === "number";
  const language = !plain && latin ? "en" : chosen;
  const [panel, setPanel] = useState<Panel>("keys");
  const words = KEYBOARD_WORDS[language];

  useEffect(() => {
    setLatin(true);
    setPanel("keys");
  }, [field]);

  const switchLanguage = () => {
    const next = language === "en" ? "ar" : "en";
    setLatin(next === "en");
    setChosen(next);
    if (plain) writeStored(LANGUAGE_KEY, next);
    setPanel("keys");
  };

  // The page makes room for the keyboard, and shows the field above it.
  useLayoutEffect(() => {
    const element = node.current;
    if (!element) return;
    const root = document.documentElement;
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
    const leave = exits.sink(element);
    return () => { node.current = null; leave?.(); };
  }, []);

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
        <KeyboardKeys key={language} field={field} language={language} onEmoji={() => setPanel("emoji")} />
      )}
      {panel === "emoji" && (
        <EmojiPanel field={field} words={words} language={language} onKeys={() => setPanel("keys")} />
      )}
      {panel === "clipboard" && <ClipboardPanel field={field} words={words} language={language} />}
      <div className="keyboard-bar">
        {kind === "number" ? <span /> : (
          <button type="button" tabIndex={-1} aria-label={`Keyboard language: ${words.name}`} onClick={switchLanguage}>
            <Icon name="globe" size={25} />
          </button>
        )}
        <button type="button" tabIndex={-1} aria-label="Hide keyboard" onClick={() => closePhoneKeyboard()}>
          <Icon name="chevron-down" size={24} />
        </button>
        <button
          type="button"
          tabIndex={-1}
          aria-label="Clipboard"
          aria-pressed={panel === "clipboard"}
          onClick={() => {
            if (panel !== "clipboard") void readClipboard();
            setPanel(panel === "clipboard" ? "keys" : "clipboard");
          }}
        >
          <Icon name="clipboard" size={24} />
        </button>
      </div>
    </div>
  );
}
