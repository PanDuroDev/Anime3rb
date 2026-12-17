import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState, type FormEvent, type InputHTMLAttributes } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { forgetClips, getClips, readClipboard } from "../lib/keyboard-clipboard";
import { keyboardRows } from "../lib/keyboard-layouts";
import { closePhoneKeyboard } from "../lib/phone-keyboard";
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

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  forgetClips();
});
afterEach(() => {
  act(() => { closePhoneKeyboard(); });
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
    localStorage.setItem("kurogane-keyboard-language", "ar");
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

describe("the keyboard's clipboard", () => {
  const android = (text: string | null, secret = false) => {
    window.Anime3rbAndroid = {
      setPlayerUiState: vi.fn(),
      setPlayerPlaybackActive: vi.fn(),
      readClipboard: () => window.__kuroganeClipboard?.take(text, secret),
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

describe("keyboardRows", () => {
  it("has every Arabic letter and no key twice", () => {
    const keys = keyboardRows("ar", "letters", "text").flatMap((row) => row.keys);
    const letters = keys.flatMap((entry) => (entry.kind === "char" ? [entry.text] : []));
    expect([..."ابتثجحخدذرزسشصضطظعغفقكلمنهويىةء"].filter((letter) => !letters.includes(letter))).toEqual([]);
    expect(new Set(keys.map((entry) => entry.id)).size).toBe(keys.length);
  });

  it.each(["en", "ar"] as const)("gives every plane of %s rows of one width", (language) => {
    for (const plane of ["letters", "numbers", "symbols"] as const) {
      const [first, ...others] = keyboardRows(language, plane, "text").slice(0, 3)
        .map((row) => row.keys.reduce((sum, entry) => sum + entry.width, row.side * 2));
      // The gaps beside the third row's outer keys are margins.
      for (const width of others) expect(first - width).toBeLessThanOrEqual(0.41);
    }
  });
});
