import type { KeyboardKey } from "../../lib/keyboard-layouts";

/** The key under the finger, and which of its letters is chosen once they are open. */
export type HeldKey = { key: KeyboardKey; box: DOMRect; more: boolean; choice: number };

const CHOICE_WIDTH = 38;
/** Space around the row of choices. */
const PAD = 6;
/** The head over the key, and the curve between them. */
const HEIGHT = 53;
const NECK = 18;
/** Kept free at the edges of the screen. */
const EDGE = 4;
/** The gaps around a key's cap, as in phone-keyboard.css. */
const CAP_SIDE = 3;

/** Where the balloon goes. Choices open towards the middle of the screen. */
function place({ key, box, more }: HeldKey): { left: number; width: number; reversed: boolean } {
  const centre = box.left + box.width / 2;
  const room = (left: number, width: number) =>
    Math.min(Math.max(EDGE, left), Math.max(EDGE, window.innerWidth - width - EDGE));
  if (!more || key.kind !== "char") {
    const width = box.width + 18;
    return { left: room(centre - width / 2, width), width, reversed: false };
  }
  const width = (key.more.length + 1) * CHOICE_WIDTH + PAD * 2;
  const reversed = centre > window.innerWidth / 2;
  return { left: room(reversed ? box.right + PAD - width : box.left - PAD, width), width, reversed };
}

export function choiceAt(held: HeldKey, x: number): number {
  if (held.key.kind !== "char") return 0;
  const { left, reversed } = place(held);
  const last = held.key.more.length;
  const column = Math.min(last, Math.max(0, Math.floor((x - left - PAD) / CHOICE_WIDTH)));
  return reversed ? last - column : column;
}

/** Half of the balloon's outline, from its top down to the key's foot. */
function edge(outer: number, inner: number, capHeight: number): string {
  const r = 14;
  const foot = 8.5;
  const out = Math.sign(outer - inner) || 1;
  const reach = Math.abs(outer - inner);
  const top = HEIGHT + NECK;
  const end = top + capHeight;
  // Near the key the side runs into it in one curve; a long row has its own corner first.
  const neck = reach <= r * 2
    ? `V${HEIGHT - r}C${outer} ${HEIGHT} ${inner} ${HEIGHT} ${inner} ${top}`
    : `V${HEIGHT - r}Q${outer} ${HEIGHT} ${outer - out * r} ${HEIGHT}H${inner + out * NECK}Q${inner} ${HEIGHT} ${inner} ${top}`;
  return `H${outer - out * r}Q${outer} 0 ${outer} ${r}${neck}V${end - foot}Q${inner} ${end} ${inner - out * foot} ${end}`;
}

/** The iPhone's balloon: a rounded box that narrows into the key under it. */
function shape(width: number, from: number, to: number, capHeight: number): string {
  const middle = (from + to) / 2;
  const end = HEIGHT + NECK + capHeight;
  // Both halves start at the top and end at the key's foot, so together they cover the whole.
  return `path("M${middle} 0${edge(width, to, capHeight)}H${middle}ZM${middle} 0${edge(0, from, capHeight)}H${middle}V${end}Z")`;
}

/** The letter being pressed, above the finger, or the letters a long press offers. */
export function KeyboardBalloon({ held, shown }: { held: HeldKey; shown: (text: string) => string }) {
  const { key, box, more, choice } = held;
  if (key.kind !== "char") return null;
  const { left, width, reversed } = place(held);
  const capTop = box.height > 48 ? 5.5 : 3.5;
  const capHeight = Math.max(0, box.height - capTop * 2);
  const letters = [key.text, ...(more ? key.more : [])].map((text, index) => ({ text, index }));
  if (reversed) letters.reverse();
  return (
    <div
      className="keyboard-balloon"
      aria-hidden="true"
      style={{ left, width, top: box.top + capTop - NECK - HEIGHT, height: HEIGHT + NECK + capHeight }}
    >
      <div
        className="keyboard-balloon-shape"
        style={{ clipPath: shape(width, box.left + CAP_SIDE - left, box.right - CAP_SIDE - left, capHeight) }}
      />
      <div className={`keyboard-balloon-letters${more ? " has-more" : ""}`} style={{ height: HEIGHT }}>
        {letters.map(({ text, index }) => (
          <span key={text} className={more && index === choice ? "is-chosen" : undefined}>{shown(text)}</span>
        ))}
      </div>
    </div>
  );
}
