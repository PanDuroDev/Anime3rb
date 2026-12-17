import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState, type FormEvent, type InputHTMLAttributes } from "react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { clearClips, getClips, getPins, readClipboard } from "../../lib/keyboard-clipboard";
import { setCorrectsWords } from "../../lib/keyboard-correction";
import { completions, correction, forgetWords, learnWord, loadWords, nextWords, wordBefore } from "../../lib/keyboard-suggestions";
import { capitals, KEYBOARD_LANGUAGES, keyboardRows, languageInfo } from "../../lib/keyboard-layouts";
import { closePhoneKeyboard } from "../../lib/phone-keyboard";
import { stopVoice } from "../../lib/voice-typing";
import PhoneKeyboard from "./PhoneKeyboard";

function Field(props: InputHTMLAttributes<HTMLInputElement>) {
  const [value, setValue] = useState("");
  return <input aria-label="Field" value={value} onChange={(event) => setValue(event.target.value)} {...props} />;
}

const field = () => screen.getByLabelText<HTMLInputElement>("Field");
const keyboard = () => screen.queryByRole("group", { name: "Keyboard" });
const key = (name: string) => screen.getByRole("button", { name });

function open(props: InputHTMLAttributes<HTMLInputElement> = {}) {
  render(<><Field {...props} /><PhoneKeyboard /></>);
  act(() => field().focus());
}
/** A finger on a key, for as long as given. */
function press(name: string, hold = 0) {
  fireEvent.pointerDown(key(name), { pointerId: 1, button: 0 });
  if (hold) act(() => { vi.advanceTimersByTime(hold); });
  fireEvent.pointerUp(document.querySelector(".keyboard-keys")!, { pointerId: 1 });
}
const type = (text: string) => Array.from(text).forEach((letter) => press(letter === " " ? "Space" : letter));

beforeAll(async () => { await Promise.all([loadWords("en"), loadWords("ar"), loadWords("tr"), loadWords("fr")]); });
beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  clearClips();
  forgetWords();
});
afterEach(() => {
  act(() => { stopVoice(); closePhoneKeyboard(); });
  cleanup();
  delete window.Anime3rbAndroid;
  vi.useRealTimers();
});

describe("PhoneKeyboard", () => {
  it("opens for a text field and keeps the phone's own keyboard closed", () => {
    open();
    expect(keyboard()).not.toBeNull();
    expect(field().getAttribute("inputmode")).toBe("none");
    expect(document.documentElement.dataset.keyboard).toBe("open");
  });

  it("stays closed for controls that take no text", () => {
    render(<><input type="checkbox" aria-label="Box" /><input type="range" aria-label="Seek" /><PhoneKeyboard /></>);
    act(() => screen.getByLabelText("Box").focus());
    expect(keyboard()).toBeNull();
    act(() => screen.getByLabelText("Seek").focus());
    expect(keyboard()).toBeNull();
  });

  it("types into a React field, with a capital at the start only", () => {
    open();
    type("Naruto");
    expect(field().value).toBe("Naruto");
    // The shift was let go after the first letter.
    expect(screen.queryByRole("button", { name: "N" })).toBeNull();
  });

  it("types words, spaces and deletes", () => {
    open({ autoCapitalize: "none" });
    type("one piece");
    expect(field().value).toBe("one piece");
    press("Delete");
    expect(field().value).toBe("one piec");
  });

  it("repeats a held delete", () => {
    open({ autoCapitalize: "none" });
    type("abcdef");
    press("Delete", 400 + 90 * 2 + 10);
    expect(field().value).toBe("ab");
  });

  it("switches to Arabic and remembers it", () => {
    open();
    fireEvent.click(key("Keyboard language: English"));
    type("ون بيس");
    expect(field().value).toBe("ون بيس");
    press("Numbers");
    type("٣");
    expect(field().value).toBe("ون بيس٣");
    act(() => field().blur());
    act(() => { vi.runOnlyPendingTimers(); });
    act(() => field().focus());
    expect(key("Keyboard language: العربية")).not.toBeNull();
  });

  it("offers a key's other letters on a long press", () => {
    open({ autoCapitalize: "none" });
    fireEvent.pointerDown(key("e"), { pointerId: 1, button: 0 });
    act(() => { vi.advanceTimersByTime(450); });
    expect(document.querySelector(".keyboard-balloon")?.textContent).toBe("eèéêëēėę");
  });

  it("returns to the letters after a symbol and a space", () => {
    open({ autoCapitalize: "none" });
    press("Numbers");
    type("7 ");
    expect(key("q")).not.toBeNull();
    expect(field().value).toBe("7 ");
  });

  it("locks capitals with two quick presses", () => {
    open({ autoCapitalize: "none" });
    press("Shift");
    press("Shift");
    type("AB");
    expect(field().value).toBe("AB");
  });

  it("finishes the first key when a second finger comes down", () => {
    open({ autoCapitalize: "none" });
    fireEvent.pointerDown(key("a"), { pointerId: 1, button: 0 });
    fireEvent.pointerDown(key("l"), { pointerId: 2, button: 0 });
    const keys = document.querySelector(".keyboard-keys")!;
    fireEvent.pointerUp(keys, { pointerId: 1 });
    fireEvent.pointerUp(keys, { pointerId: 2 });
    expect(field().value).toBe("al");
  });

  it("shows digits only for a numeric field", () => {
    open({ inputMode: "numeric" });
    type("12");
    expect(field().value).toBe("12");
    expect(screen.queryByRole("button", { name: "q" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Emoji" })).toBeNull();
  });

  it("starts an e-mail in English with @ beside the space bar", () => {
    localStorage.setItem("kurogane-keyboard-languages", "ar en");
    open({ type: "email" });
    type("a@b.c");
    expect(field().value).toBe("a@b.c");
  });

  it("shows no balloon over a password", () => {
    open({ type: "password" });
    fireEvent.pointerDown(key("s"), { pointerId: 1, button: 0 });
    expect(document.querySelector(".keyboard-balloon")).toBeNull();
  });

  it("goes to the form's next field, then sends the form", () => {
    const onSubmit = vi.fn((event: FormEvent) => event.preventDefault());
    render(
      <>
        <form onSubmit={onSubmit}><Field /><input aria-label="Last" /><button type="submit">Send</button></form>
        <PhoneKeyboard />
      </>,
    );
    act(() => field().focus());
    press("Next");
    expect(document.activeElement).toBe(screen.getByLabelText("Last"));
    expect(onSubmit).not.toHaveBeenCalled();
    press("Go");
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it("drops the click that follows a key onto what is under it", () => {
    const onClick = vi.fn();
    open();
    const below = document.createElement("button");
    below.addEventListener("click", onClick);
    document.body.append(below);
    press("Emoji");
    fireEvent.click(below, { detail: 1 });
    expect(onClick).not.toHaveBeenCalled();
    // The next press is the page's own.
    fireEvent.pointerDown(below);
    fireEvent.click(below, { detail: 1 });
    expect(onClick).toHaveBeenCalledTimes(1);
    below.remove();
  });

  it("closes with Back, once", () => {
    open();
    let closed = false;
    act(() => { closed = closePhoneKeyboard(); });
    expect(closed).toBe(true);
    expect(keyboard()).toBeNull();
    expect(document.documentElement.dataset.keyboard).toBeUndefined();
    expect(closePhoneKeyboard()).toBe(false);
  });

  it("closes when its field leaves the page", () => {
    const { rerender } = render(<><Field key="field" /><PhoneKeyboard key="keyboard" /></>);
    act(() => field().focus());
    rerender(<><PhoneKeyboard key="keyboard" /></>);
    act(() => { vi.advanceTimersByTime(400); });
    expect(keyboard()).toBeNull();
  });
});

describe("as on the iPhone", () => {
  it("opens for a field that had the focus before the keyboard loaded", () => {
    const { rerender } = render(<Field key="field" />);
    act(() => field().focus());
    rerender(<><Field key="field" /><PhoneKeyboard /></>);
    expect(keyboard()).not.toBeNull();
    expect(field().getAttribute("inputmode")).toBe("none");
  });

  it("has nothing to search for in an empty field", () => {
    const onSubmit = vi.fn((event: FormEvent) => event.preventDefault());
    render(<><form onSubmit={onSubmit}><Field type="search" /><button type="submit">Send</button></form><PhoneKeyboard /></>);
    act(() => field().focus());
    press("Search");
    expect(onSubmit).not.toHaveBeenCalled();
    type("A");
    press("Search");
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it("offers capitals where the cursor is, and keeps a shift pressed by hand", () => {
    open();
    type("Abc");
    expect(key("Shift").getAttribute("aria-pressed")).toBe("false");
    act(() => { field().setSelectionRange(0, 0); document.dispatchEvent(new Event("selectionchange")); });
    expect(key("Shift").getAttribute("aria-pressed")).toBe("true");
    act(() => { field().setSelectionRange(2, 2); document.dispatchEvent(new Event("selectionchange")); });
    press("Shift");
    act(() => { document.dispatchEvent(new Event("selectionchange")); });
    expect(key("Shift").getAttribute("aria-pressed")).toBe("true");
  });

  it("finishes a word from the row above the letters", () => {
    open({ type: "search" });
    type("Nar");
    fireEvent.click(key("Naruto"));
    expect(field().value).toBe("Naruto ");
    expect(key("Clipboard")).not.toBeNull();
    fireEvent.click(key("shippuden"));
    expect(field().value).toBe("Naruto shippuden ");
  });

  it("suggests nothing over passwords and addresses, and learns nothing from them", () => {
    open({ type: "password" });
    type("nar");
    expect(screen.queryByRole("group", { name: "Suggestions" })).toBeNull();
    type("uzzz x");
    expect(completions("naruz", "en", false)).toEqual([]);
  });

  it("goes on deleting while the delete beside the emoji is held", async () => {
    open({ autoCapitalize: "none" });
    type("abcdef");
    press("Emoji");
    fireEvent.pointerDown(key("Delete"), { pointerId: 1, button: 0 });
    act(() => { vi.advanceTimersByTime(400 + 90 + 10); });
    fireEvent.pointerUp(key("Delete"), { pointerId: 1 });
    act(() => { vi.advanceTimersByTime(1000); });
    expect(field().value).toBe("abc");
  });
});

describe("suggestions", () => {
  it("finds the word before the cursor", () => {
    expect(wordBefore("one pie")).toBe("pie");
    expect(wordBefore("one ")).toBe("");
    expect(wordBefore("ون بي")).toBe("بي");
  });

  it("keeps the capitals a word was started with", () => {
    expect(completions("naru", "en", true)[0]).toBe("naruto");
    expect(completions("Naru", "en", true)[0]).toBe("Naruto");
    expect(completions("NARU", "en", true)[0]).toBe("NARUTO");
  });

  it("looks past the ways a letter is written, and corrects it", () => {
    expect(completions("احمد", "ar", false)[0]).toBe("أحمد");
    expect(completions("naruto", "en", true)).not.toContain("naruto");
  });

  it("puts words typed before first, in their own language only", () => {
    learnWord("Narnia");
    expect(completions("nar", "en", true)[0]).toBe("Narnia");
    expect(completions("nar", "ar", true)).not.toContain("Narnia");
  });

  it("forgets them when the profile changes", () => {
    render(<PhoneKeyboard />);
    learnWord("Narnia");
    window.dispatchEvent(new Event("anime3rb:accounts-change"));
    expect(completions("narni", "en", false)).toEqual([]);
  });

  it("offers the next word, and starts no sentences in a search", () => {
    expect(nextWords("attack on ", "en", true)).toContain("titan");
    expect(nextWords("thank ", "en", false)).toContain("you");
    expect(nextWords("السلام ", "ar", false)).toContain("عليكم");
    expect(nextWords("", "en", false)).toContain("I");
    expect(nextWords("", "en", true)).toEqual([]);
    learnWord("Kurogane", "thank");
    expect(nextWords("thank ", "en", false)[0]).toBe("Kurogane");
  });

  it.each(KEYBOARD_LANGUAGES)("has words and emoji names for %s", async (language) => {
    const [{ WORDS, NEXT }, { EMOJI_NAMES }, { EMOJI }] = await Promise.all([
      import(`../../lib/keyboard-data/${language}.ts`), import(`../../lib/keyboard-data/emoji-${language}.ts`), import("../../lib/emoji"),
    ]);
    expect(WORDS.split(" ").length).toBeGreaterThanOrEqual(3000);
    expect(NEXT.startsWith("^ ")).toBe(true);
    // One entry for each emoji, or the search would show the wrong ones.
    expect(EMOJI_NAMES.split("|")).toHaveLength(Object.values(EMOJI).join(" ").split(" ").length);
  });
});

describe("correcting", () => {
  it.each([
    ["teh", "en", "the"], ["becuase", "en", "because"], ["freind", "en", "friend"], ["Peopel", "en", "People"],
    ["dont", "en", "don't"], ["im", "en", "I'm"], ["i", "en", "I"],
    ["الى", "ar", "إلى"], ["cok", "tr", "çok"], ["meme", "fr", "même"],
  ] as const)("%s in %s becomes %s", (typed, language, meant) => {
    expect(correction(typed, language, false)).toBe(meant);
  });

  it.each([
    ["well", "en"], ["its", "en"], ["ill", "en"], ["naruto", "en"], ["iPhone", "en"], ["kurogane", "en"], ["USA", "en"],
    ["علي", "ar"], ["على", "ar"], ["كوروغاني", "ar"],
  ] as const)("leaves %s in %s", (typed, language) => {
    expect(correction(typed, language, false)).toBeNull();
  });

  it("corrects on a space, and brings the word back with Delete for good", () => {
    open({ autoCapitalize: "none" });
    type("becuase");
    expect(key("because").dataset.corrects).toBe("true");
    type(" ");
    expect(field().value).toBe("because ");
    press("Delete");
    expect(field().value).toBe("becuase");
    type(" ");
    expect(field().value).toBe("becuase ");
  });

  it("keeps the word when its own row entry is pressed", () => {
    open({ autoCapitalize: "none" });
    type("becuase");
    fireEvent.click(key("\u201cbecuase\u201d"));
    expect(field().value).toBe("becuase ");
  });

  it("puts punctuation next to a word from the row", () => {
    open({ autoCapitalize: "none" });
    type("becuase");
    fireEvent.click(key("because"));
    press("Numbers");
    press(",");
    expect(field().value).toBe("because,");
  });

  it("does nothing when it is off, or where the page says so", () => {
    setCorrectsWords(false);
    open({ autoCapitalize: "none" });
    type("becuase ");
    expect(field().value).toBe("becuase ");
    cleanup();
    setCorrectsWords(true);
    open({ autoCapitalize: "none", autoCorrect: "off" });
    type("becuase ");
    expect(field().value).toBe("becuase ");
  });

  it("never changes what is searched for when Search is pressed", () => {
    render(<><form onSubmit={(event) => event.preventDefault()}><Field type="search" autoCapitalize="none" /></form><PhoneKeyboard /></>);
    act(() => field().focus());
    type("becuase");
    press("Search");
    expect(field().value).toBe("becuase");
  });
});

describe("emoji search", () => {
  it("types into the search and puts the emoji in the page's field", async () => {
    vi.useRealTimers();
    open({ autoCapitalize: "none" });
    type("ab");
    press("Emoji");
    fireEvent.click(await screen.findByRole("button", { name: "Search Emoji" }));
    type("pizza");
    expect(field().value).toBe("ab");
    expect(document.activeElement).toBe(field());
    fireEvent.click(await screen.findByRole("button", { name: "\u{1F355}" }));
    expect(field().value).toBe("ab\u{1F355}");
    "pizza".split("").forEach(() => press("Delete"));
    type("zzzz");
    expect(await screen.findByText("No Emoji Found")).not.toBeNull();
    fireEvent.click(key("Close emoji search"));
    expect(key("Search Emoji")).not.toBeNull();
  });
});

describe("the keyboard's clipboard", () => {
  const android = (text: string | null, secret = false, copied = 0) => {
    window.Anime3rbAndroid = {
      setPlayerUiState: vi.fn(),
      setPlayerPlaybackActive: vi.fn(),
      readClipboard: () => window.__kuroganeClipboard?.take(text, secret, copied),
    };
  };

  it("pastes what Android hands over", async () => {
    open();
    android("One Piece");
    await act(async () => { fireEvent.click(key("Clipboard")); });
    fireEvent.click(key("One Piece"));
    expect(field().value).toBe("One Piece");
  });

  it("does not show text marked as private", async () => {
    open();
    android("hunter2", true);
    await act(async () => { fireEvent.click(key("Clipboard")); });
    expect(screen.queryByText("hunter2")).toBeNull();
    expect(key("Private text")).not.toBeNull();
  });

  /** Leaves the panel and opens it again, which reads the phone's clipboard. */
  const openPanel = async () => {
    if (screen.queryByRole("button", { name: "Letters" })) fireEvent.click(key("Letters"));
    await act(async () => { fireEvent.click(key("Clipboard")); });
  };

  it.each([["Delete from clipboard", "Berserk"], ["Clear", "Monster"]])("does not bring a text back after %s", async (button, text) => {
    open();
    android(text, false, Date.now() - 5000);
    await openPanel();
    await act(async () => { fireEvent.click(key(button)); });
    await openPanel();
    expect(screen.queryByText(text)).toBeNull();
    // The app is closed and opened; only the time of the copy was kept.
    expect(JSON.stringify(localStorage)).not.toContain(text);
    vi.setSystemTime(Date.now() + 1000);
    android(text, false, Date.now());
    await openPanel();
    expect(screen.queryByText(text)).not.toBeNull();
  });

  it("remembers a deletion after a restart, where memory is empty", async () => {
    open();
    localStorage.setItem("kurogane-keyboard-deleted", "123");
    android("Bleach", false, 123);
    await openPanel();
    expect(screen.queryByText("Bleach")).toBeNull();
    android("Bleach", false, 456);
    await openPanel();
    expect(screen.queryByText("Bleach")).not.toBeNull();
  });

  it("still pastes what the phone holds after it was deleted from the list", async () => {
    open();
    android("Naruto");
    await openPanel();
    await act(async () => { fireEvent.click(key("Delete from clipboard")); });
    await act(async () => { fireEvent.click(key("Paste")); });
    expect(field().value).toBe("Naruto");
    expect(getClips()).toEqual([]);
  });

  it("keeps pinned texts first, past Clear and a restart", async () => {
    open();
    android("pinned one");
    await openPanel();
    fireEvent.click(key("Pin"));
    android("another");
    await openPanel();
    await act(async () => { fireEvent.click(key("Clear")); });
    expect(getClips()).toEqual([]);
    cleanup();
    open();
    expect(getPins()).toEqual(["pinned one"]);
    await openPanel();
    fireEvent.click(key("pinned one"));
    expect(field().value).toBe("pinned one");
    await act(async () => { fireEvent.click(key("Delete from clipboard")); });
    expect(getPins()).toEqual([]);
  });

  it("does not offer to pin a private text", async () => {
    open();
    android("hunter2", true);
    await openPanel();
    expect(screen.queryByRole("button", { name: "Pin" })).toBeNull();
  });

  it("takes nothing that was not asked for", () => {
    open();
    expect(window.__kuroganeClipboard?.wanted()).toBe(false);
    window.__kuroganeClipboard?.take("from an embedded player", false);
    expect(getClips()).toEqual([]);
  });

  it("gives up when Android does not answer", async () => {
    open();
    android(null);
    window.Anime3rbAndroid!.readClipboard = vi.fn();
    const read = readClipboard();
    await act(async () => { vi.advanceTimersByTime(1600); await read; });
    expect(window.__kuroganeClipboard?.wanted()).toBe(false);
  });

  it("never notes what is copied in a password field", () => {
    open({ type: "password" });
    type("secret");
    fireEvent.copy(field());
    expect(getClips()).toEqual([]);
  });
});

describe("the keyboard's languages", () => {
  const openList = () => {
    const globe = screen.getByRole("button", { name: /^Keyboard language/ });
    fireEvent.pointerDown(globe, { pointerId: 1, button: 0 });
    act(() => { vi.advanceTimersByTime(450); });
    fireEvent.pointerUp(globe, { pointerId: 1 });
    fireEvent.click(globe);
  };

  it("lists them on a long press, and then switches between the last two", () => {
    open({ autoCapitalize: "none" });
    openList();
    fireEvent.click(key("Türkçe"));
    press("ı");
    expect(field().value).toBe("ı");
    fireEvent.click(key("Keyboard language: Türkçe"));
    expect(key("Keyboard language: English")).not.toBeNull();
    fireEvent.click(key("Keyboard language: English"));
    expect(key("Keyboard language: Türkçe")).not.toBeNull();
  });

  it("hands the field to the phone's keyboard, until the next time", () => {
    const showPhoneKeyboard = vi.fn();
    window.Anime3rbAndroid = { setPlayerUiState: vi.fn(), setPlayerPlaybackActive: vi.fn(), showPhoneKeyboard };
    open();
    openList();
    fireEvent.click(screen.getByRole("button", { name: /^Phone\u2019s keyboard/ }));
    expect(showPhoneKeyboard).toHaveBeenCalledTimes(1);
    expect(keyboard()).toBeNull();
    expect(field().hasAttribute("inputmode")).toBe(false);
    // Pressing the same field keeps the phone's keyboard.
    fireEvent.pointerDown(field());
    expect(keyboard()).toBeNull();
    act(() => field().blur());
    act(() => { vi.advanceTimersByTime(10); });
    act(() => field().focus());
    expect(keyboard()).not.toBeNull();
    expect(field().getAttribute("inputmode")).toBe("none");
  });
});

describe("typing by voice", () => {
  const startListening = vi.fn();
  const stopListening = vi.fn();
  const answer = (value: Parameters<NonNullable<typeof window.__kuroganeVoice>["answer"]>[0]) =>
    act(() => window.__kuroganeVoice?.answer(value));
  const listen = (props: InputHTMLAttributes<HTMLInputElement> = {}) => {
    window.Anime3rbAndroid = {
      setPlayerUiState: vi.fn(), setPlayerPlaybackActive: vi.fn(), canListen: () => true, startListening, stopListening,
    };
    open({ autoCapitalize: "none", ...props });
  };
  const mic = () => screen.queryByRole("button", { name: "Type by voice" });

  it("has no button where the phone cannot listen, nor over a password", () => {
    open();
    expect(mic()).toBeNull();
    cleanup();
    listen({ type: "password" });
    expect(mic()).toBeNull();
  });

  it("types what is heard, each answer in place of the last", () => {
    listen();
    type("watch");
    fireEvent.click(mic()!);
    expect(startListening).toHaveBeenCalledWith("en-US");
    expect(screen.getByRole("status").textContent).toBe("Listening\u2026");
    answer({ text: "one" });
    answer({ text: "one peace" });
    answer({ text: "one piece", final: true });
    expect(field().value).toBe("watch one piece");
    expect(screen.queryByRole("status")).toBeNull();
    expect(window.__kuroganeVoice?.wanted()).toBe(false);
  });

  it("listens in the language of the keys", () => {
    listen();
    fireEvent.click(key("Keyboard language: English"));
    fireEvent.click(mic()!);
    expect(startListening).toHaveBeenCalledWith("ar-SA");
  });

  it("stops when something is typed meanwhile", () => {
    listen();
    fireEvent.click(mic()!);
    answer({ text: "one" });
    type("x");
    answer({ text: "one piece" });
    expect(field().value).toBe("onex");
    expect(stopListening).toHaveBeenCalled();
  });

  it("stops on a second press and when the keyboard closes", () => {
    listen();
    fireEvent.click(mic()!);
    fireEvent.click(mic()!);
    expect(stopListening).toHaveBeenCalledTimes(1);
    fireEvent.click(mic()!);
    act(() => { closePhoneKeyboard(); });
    expect(stopListening).toHaveBeenCalledTimes(2);
    expect(window.__kuroganeVoice?.wanted()).toBe(false);
  });

  it("says why it could not listen, for a moment", () => {
    listen();
    fireEvent.click(mic()!);
    answer({ problem: "denied" });
    expect(screen.getByRole("status").textContent).toContain("Allow the microphone");
    act(() => { vi.advanceTimersByTime(4000); });
    expect(screen.queryByRole("status")).toBeNull();
  });
});

describe("keyboardRows", () => {
  const letters = (language: (typeof KEYBOARD_LANGUAGES)[number]) => keyboardRows(language, "letters", "text")
    .flatMap((row) => row.keys).flatMap((entry) => (entry.kind === "char" ? [entry.text, ...entry.more] : []));

  it.each([
    ["ar", "ابتثجحخدذرزسشصضطظعغفقكلمنهويىةءأإآؤئ"],
    ["fa", "ابپتثجچحخدذرزژسشصضطظعغفقکگلمنوهی"],
    ["ur", "ابپتٹثجچحخدڈذرڑزژسشصضطظعغفقکگلمنںوہھءیے"],
    ["tr", "abcçdefgğhıijklmnoöprsştuüvyz"],
    ["ru", "абвгдеёжзийклмнопрстуфхцчшщъыьэюя"],
    ["de", "abcdefghijklmnopqrstuvwxyzäöüß"],
  ] as const)("can write every letter of %s", (language, alphabet) => {
    const keys = letters(language);
    expect([...alphabet].filter((letter) => !keys.includes(letter))).toEqual([]);
  });

  it.each(KEYBOARD_LANGUAGES)("has no key twice and rows of one width in %s", (language) => {
    for (const plane of ["letters", "numbers", "symbols"] as const) {
      const rows = keyboardRows(language, plane, "text");
      const ids = rows.flatMap((row) => row.keys.map((entry) => entry.id));
      expect(new Set(ids).size).toBe(ids.length);
      const widths = rows.slice(0, 3).map((row) => {
        const keys = row.keys.reduce((sum, entry) => sum + entry.width, row.side * 2);
        const gaps = row.keys.filter((entry) => ["shift", "plane", "delete"].includes(entry.kind)).length;
        return keys / (1 - gaps * row.gap / 100);
      });
      for (const width of widths) expect(width).toBeCloseTo(widths[0], 5);
    }
  });

  it("uses each language's own capitals", () => {
    expect(capitals("tr", "i")).toBe("İ");
    expect(capitals("en", "i")).toBe("I");
    expect(capitals("de", "ß")).toBe("ß");
    expect(KEYBOARD_LANGUAGES.every((language) => /^[a-z]{2}-[A-Z]{2}$/.test(languageInfo(language).tag))).toBe(true);
  });
});
