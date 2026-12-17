import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from "react";
import { readClipboard, startClipboard } from "../../lib/keyboard-clipboard";
import { languageInfo, type KeyboardLanguage } from "../../lib/keyboard-layouts";
import { fieldKind, type TextField } from "../../lib/keyboard-typing";
import { keyboardWords, readLanguages, writeLanguages, type LanguagePair } from "../../lib/keyboard-words";
import {
  closePhoneKeyboard, keepClickOnKeyboard, keyboardField, showFieldAbove, startPhoneKeyboard, subscribeKeyboardField,
} from "../../lib/phone-keyboard";
import { canTypeByVoice, getVoice, startVoice, stopVoice, subscribeVoice } from "../../lib/voice-typing";
import { exits } from "../../lib/motion";
import { Icon } from "../../ui/Icon";
import KeyboardKeys from "./KeyboardKeys";
import { ClipboardPanel, EmojiPanel, LanguagePanel } from "./KeyboardPanels";

/** A press on the globe this long opens the list of languages. */
const HOLD_MS = 400;

type Panel = "keys" | "emoji" | "clipboard" | "languages";

/** The app's own keyboard on phones, in place of the phone's. */
export default function PhoneKeyboard() {
  const field = useSyncExternalStore(subscribeKeyboardField, keyboardField);
  useEffect(() => {
    const stops = [startPhoneKeyboard(), startClipboard()];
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
  const [language, before] = languages;
  const words = keyboardWords(language);
  const voice = useSyncExternalStore(subscribeVoice, getVoice);
  const [hears] = useState(canTypeByVoice);

  useEffect(() => {
    setLanguages(firstLanguages(plain));
    setPanel("keys");
    return stopVoice;
  }, [field, plain]);

  const useLanguage = (next: KeyboardLanguage) => {
    setPanel("keys");
    if (next === language) return;
    stopVoice();
    setLanguages([next, language]);
    if (plain) writeLanguages([next, language]);
  };

  // The globe: a press goes to the other language, a long one to the list.
  const holding = useRef(0);
  const held = useRef(false);
  const holdGlobe = () => {
    held.current = false;
    window.clearTimeout(holding.current);
    holding.current = window.setTimeout(() => { held.current = true; setPanel("languages"); }, HOLD_MS);
  };
  useEffect(() => () => window.clearTimeout(holding.current), []);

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
        <KeyboardKeys key={language} field={field} language={language} onEmoji={() => setPanel("emoji")} />
      )}
      {panel === "emoji" && (
        <EmojiPanel field={field} words={words} language={language} onKeys={() => setPanel("keys")} />
      )}
      {panel === "clipboard" && <ClipboardPanel field={field} words={words} language={language} />}
      {panel === "languages" && <LanguagePanel field={field} words={words} language={language} onPick={useLanguage} />}
      <div className="keyboard-bar">
        {kind === "number" ? <span /> : (
          <button
            type="button"
            tabIndex={-1}
            aria-label={`Keyboard language: ${languageInfo(language).name}`}
            aria-pressed={panel === "languages"}
            onPointerDown={holdGlobe}
            onPointerUp={() => window.clearTimeout(holding.current)}
            onPointerCancel={() => window.clearTimeout(holding.current)}
            onClick={() => {
              if (held.current) held.current = false;
              else useLanguage(before);
            }}
          >
            <Icon name="globe" size={25} />
          </button>
        )}
        {status ? (
          <p className="keyboard-status" role="status" dir="auto">{status}</p>
        ) : (
          <>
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
            <button type="button" tabIndex={-1} aria-label="Hide keyboard" onClick={() => closePhoneKeyboard()}>
              <Icon name="chevron-down" size={24} />
            </button>
          </>
        )}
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
            <Icon name="mic" size={25} />
          </button>
        ) : <span />}
      </div>
    </div>
  );
}
