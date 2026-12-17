import { useEffect, useRef, useState } from "react";
import { noteSuggestedSpace, pendingCorrection } from "../../lib/keyboard-correction";
import { languageInfo, type KeyboardLanguage } from "../../lib/keyboard-layouts";
import {
  completions, earlierWord, keepWord, learnWord, loadWords, nextWords, wordBefore,
} from "../../lib/keyboard-suggestions";
import { fieldKind, insertText, replaceBefore, returnAction, textBefore, type TextField } from "../../lib/keyboard-typing";
import { Icon } from "../../ui/Icon";

/** What the row offers: for the word being typed, or for the one after it. */
type Offer = { typed: string; words: readonly string[]; correction: string | null };
const NONE: Offer = { typed: "", words: [], correction: null };

/**
 * The row above the letters: the iPhone's suggestions. Between words it also
 * has the clipboard and the button that hides the keyboard, which the iPhone
 * keeps elsewhere.
 */
export default function KeyboardSuggestions({ field, language, onClipboard, onHide }: {
  field: TextField;
  language: KeyboardLanguage;
  onClipboard: () => void;
  onHide: () => void;
}) {
  // Nothing is suggested, or learned, in addresses and passwords.
  const suggests = fieldKind(field) === "text";
  const [{ typed, words, correction }, setOffer] = useState<Offer>(NONE);
  const latest = useRef("");

  useEffect(() => {
    const search = returnAction(field) === "search";
    const read = () => {
      if (!suggests || field.selectionStart !== field.selectionEnd) {
        latest.current = "";
        setOffer(NONE);
        return;
      }
      const before = textBefore(field);
      const word = wordBefore(before);
      // A word is finished by what is typed after it, not by moving away from it.
      const finished = word ? "" : wordBefore(before.slice(0, -1));
      if (latest.current && finished) learnWord(finished, earlierWord(before.slice(0, -1 - finished.length)));
      latest.current = word;
      if (!word) {
        setOffer({ ...NONE, words: !before || /\s$/.test(before) ? nextWords(before, language, search) : [] });
        return;
      }
      const meant = pendingCorrection(field, language);
      const others = completions(word, language, search).filter((entry) => entry !== meant);
      setOffer({ typed: word, words: (meant ? [meant, ...others] : others).slice(0, 2), correction: meant });
    };
    const finish = (event: Event) => {
      if ((event as KeyboardEvent).key === "Enter" && latest.current) learnWord(latest.current);
    };
    let open = true;
    latest.current = "";
    read();
    if (suggests) void loadWords(language).then(() => { if (open) read(); }, () => undefined);
    field.addEventListener("input", read);
    field.addEventListener("keydown", finish);
    document.addEventListener("selectionchange", read);
    return () => {
      open = false;
      field.removeEventListener("input", read);
      field.removeEventListener("keydown", finish);
      document.removeEventListener("selectionchange", read);
    };
  }, [field, language, suggests]);

  const write = (word: string) => {
    const space = /^\s/.test(field.value.slice(field.selectionStart ?? field.value.length)) ? "" : " ";
    if (typed) replaceBefore(field, typed.length, word + space);
    else insertText(field, word + space);
    if (space) noteSuggestedSpace(field);
  };
  const choices = words.map((word) => (
    <button
      key={word}
      type="button"
      tabIndex={-1}
      className="keyboard-word"
      data-corrects={word === correction || undefined}
      onClick={() => write(word)}
    >
      <span>{word}</span>
    </button>
  ));
  const dir = languageInfo(language).arabic ? "rtl" : "ltr";

  if (typed && words.length) {
    return (
      <div className="keyboard-top" role="group" aria-label="Suggestions" dir={dir}>
        <button type="button" tabIndex={-1} className="keyboard-word" onClick={() => { keepWord(typed); write(typed); }}>
          <span>{`“${typed}”`}</span>
        </button>
        {choices}
      </div>
    );
  }
  return (
    <div className="keyboard-top">
      <button type="button" tabIndex={-1} className="keyboard-tool" aria-label="Clipboard" onClick={onClipboard}>
        <Icon name="clipboard" size={20} />
      </button>
      {choices.length > 0 && <div className="keyboard-next" role="group" aria-label="Suggestions" dir={dir}>{choices}</div>}
      <button type="button" tabIndex={-1} className="keyboard-tool" aria-label="Hide keyboard" onClick={onHide}>
        <Icon name="chevron-down" size={20} />
      </button>
    </div>
  );
}
