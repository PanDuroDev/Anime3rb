import { useEffect, useMemo, useRef, useState } from "react";
import { languageInfo, type KeyboardLanguage } from "../lib/keyboard-layouts";
import { completions, knownWords, learnWord, wordBefore } from "../lib/keyboard-suggestions";
import { fieldKind, insertText, replaceBefore, textBefore, type TextField } from "../lib/keyboard-typing";
import { Icon } from "./Icon";

/**
 * The row above the letters. While a word is being typed it has the iPhone's
 * suggestions; the rest of the time, the clipboard and the button that hides
 * the keyboard, which the iPhone keeps elsewhere.
 */
export default function KeyboardSuggestions({ field, language, onClipboard, onHide }: {
  field: TextField;
  language: KeyboardLanguage;
  onClipboard: () => void;
  onHide: () => void;
}) {
  // Nothing is suggested, or learned, in addresses and passwords.
  const suggests = fieldKind(field) === "text";
  const [typed, setTyped] = useState("");
  const latest = useRef("");
  const idle = typed === "";
  const known = useMemo(
    () => (suggests && !idle ? knownWords(language) : []),
    [suggests, idle, language],
  );
  const words = useMemo(() => completions(known, typed, language), [known, typed, language]);

  useEffect(() => {
    const read = () => {
      const before = textBefore(field);
      const next = suggests && field.selectionStart === field.selectionEnd ? wordBefore(before) : "";
      // A word is finished by what is typed after it, not by moving away from it.
      if (latest.current && !next && before.slice(0, -1).endsWith(latest.current)) learnWord(latest.current);
      latest.current = next;
      setTyped(next);
    };
    const finish = (event: Event) => {
      if ((event as KeyboardEvent).key === "Enter" && latest.current) learnWord(latest.current);
    };
    latest.current = "";
    read();
    field.addEventListener("input", read);
    field.addEventListener("keydown", finish);
    document.addEventListener("selectionchange", read);
    return () => {
      field.removeEventListener("input", read);
      field.removeEventListener("keydown", finish);
      document.removeEventListener("selectionchange", read);
    };
  }, [field, suggests]);

  const spaceAfter = () => (/^\s/.test(field.value.slice(field.selectionStart ?? field.value.length)) ? "" : " ");

  if (!words.length) {
    return (
      <div className="keyboard-top">
        <button type="button" tabIndex={-1} aria-label="Clipboard" onClick={onClipboard}>
          <Icon name="clipboard" size={21} />
        </button>
        <button type="button" tabIndex={-1} aria-label="Hide keyboard" onClick={onHide}>
          <Icon name="chevron-down" size={21} />
        </button>
      </div>
    );
  }
  return (
    <div
      className="keyboard-top has-words"
      role="group"
      aria-label="Suggestions"
      dir={languageInfo(language).arabic ? "rtl" : "ltr"}
    >
      <button type="button" tabIndex={-1} onClick={() => insertText(field, spaceAfter())}>
        <span>{`\u201c${typed}\u201d`}</span>
      </button>
      {words.map((word) => (
        <button key={word} type="button" tabIndex={-1} onClick={() => replaceBefore(field, typed.length, word + spaceAfter())}>
          <span>{word}</span>
        </button>
      ))}
    </div>
  );
}
