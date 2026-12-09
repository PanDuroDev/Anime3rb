/**
 * Original bundled profile artwork. These are shipped inline so the picker
 * never performs a network request and works offline. Controls around the
 * artwork use the shared Icon component; only the avatar illustrations live here.
 */
export type BundledAvatar = {
  id: string;
  label: string;
  background: string;
  body: string;
};

export const BUNDLED_AVATARS: readonly BundledAvatar[] = Object.freeze([
  {
    id: "fox",
    label: "Fox",
    background: "#b45a32",
    body: `<path fill="#f6d9bd" d="M24 30 38 18l8 14h4l8-14 14 12-4 30c-5 12-15 20-27 20S27 72 22 60Z"/><path fill="#2b1b14" d="M34 52h6v6h-6Zm22 0h6v6h-6Zm-17 13h18l-9 8Z"/>`,
  },
  {
    id: "cat",
    label: "Cat",
    background: "#6b4b8f",
    body: `<path fill="#f1e3ff" d="M26 34 32 18l14 10h4l14-10 6 16v26c0 13-10 22-22 22S26 73 26 60Z"/><path fill="#35224a" d="M38 50h5v8h-5Zm15 0h5v8h-5Zm-9 13 3-3h6l3 3-6 5Z"/><path stroke="#f1e3ff" stroke-width="2" d="M16 54h14m36 0h14M18 61h13m34 0h13"/>`,
  },
  {
    id: "owl",
    label: "Owl",
    background: "#2f5d8a",
    body: `<path fill="#cfe5f6" d="M22 40c0-14 11-24 26-24s26 10 26 24v18c0 14-11 24-26 24S22 72 22 58Z"/><circle cx="38" cy="46" r="10" fill="#173049"/><circle cx="58" cy="46" r="10" fill="#173049"/><circle cx="38" cy="46" r="4" fill="#f5f5f5"/><circle cx="58" cy="46" r="4" fill="#f5f5f5"/><path fill="#e2a33b" d="m48 52 6 7-6 7-6-7Z"/>`,
  },
  {
    id: "panda",
    label: "Panda",
    background: "#4a4a55",
    body: `<circle cx="30" cy="28" r="10" fill="#1e1e24"/><circle cx="66" cy="28" r="10" fill="#1e1e24"/><path fill="#f4f4f6" d="M22 46c0-15 11-26 26-26s26 11 26 26v12c0 15-11 26-26 26S22 73 22 58Z"/><ellipse cx="38" cy="46" rx="7" ry="9" fill="#1e1e24"/><ellipse cx="58" cy="46" rx="7" ry="9" fill="#1e1e24"/><circle cx="48" cy="60" r="5" fill="#1e1e24"/>`,
  },
  {
    id: "robot",
    label: "Robot",
    background: "#2f7a72",
    body: `<path stroke="#d7f6f1" stroke-width="4" d="M48 10v12"/><circle cx="48" cy="9" r="4" fill="#d7f6f1"/><rect x="22" y="24" width="52" height="52" rx="12" fill="#d7f6f1"/><rect x="31" y="39" width="10" height="10" fill="#174a45"/><rect x="55" y="39" width="10" height="10" fill="#174a45"/><rect x="36" y="60" width="24" height="5" fill="#174a45"/>`,
  },
  {
    id: "astronaut",
    label: "Astronaut",
    background: "#27305c",
    body: `<circle cx="48" cy="48" r="32" fill="#e9ecf8"/><circle cx="48" cy="48" r="24" fill="#1b2145"/><path fill="#8fb6ff" d="M34 40c6-8 22-10 30 0-8 4-22 5-30 0Zm2 12c7 7 20 8 28 1-6 10-21 11-28-1Z"/><rect x="40" y="76" width="16" height="6" fill="#e9ecf8"/>`,
  },
  {
    id: "frog",
    label: "Frog",
    background: "#3d7a3a",
    body: `<circle cx="34" cy="30" r="10" fill="#dff3d2"/><circle cx="62" cy="30" r="10" fill="#dff3d2"/><circle cx="34" cy="30" r="4" fill="#1d3c1b"/><circle cx="62" cy="30" r="4" fill="#1d3c1b"/><path fill="#dff3d2" d="M22 48c0-12 12-20 26-20s26 8 26 20v10c0 15-11 24-26 24S22 73 22 58Z"/><path stroke="#1d3c1b" stroke-width="3" stroke-linecap="round" d="M36 62c4 5 20 5 24 0"/>`,
  },
  {
    id: "ghost",
    label: "Ghost",
    background: "#5b5470",
    body: `<path fill="#f2f0fa" d="M24 46c0-15 10-26 24-26s24 11 24 26v32l-8-6-8 6-8-6-8 6-8-6-8 6Z"/><circle cx="39" cy="46" r="4" fill="#3a3550"/><circle cx="57" cy="46" r="4" fill="#3a3550"/><path stroke="#3a3550" stroke-width="3" stroke-linecap="round" d="M42 58c4 4 8 4 12 0"/>`,
  },
  {
    id: "sun",
    label: "Sun",
    background: "#b07a1f",
    body: `<g stroke="#ffe4a1" stroke-width="5" stroke-linecap="round"><path d="M48 8v10M48 78v10M8 48h10M78 48h10M20 20l7 7M69 69l7 7M76 20l-7 7M27 69l-7 7"/></g><circle cx="48" cy="48" r="21" fill="#ffe4a1"/><circle cx="40" cy="44" r="3" fill="#7a5212"/><circle cx="56" cy="44" r="3" fill="#7a5212"/><path stroke="#7a5212" stroke-width="3" fill="none" stroke-linecap="round" d="M39 55c5 5 13 5 18 0"/>`,
  },
  {
    id: "moon",
    label: "Moon",
    background: "#323a6b",
    body: `<path fill="#e8ecff" d="M62 16c-17 2-28 14-28 30 0 17 13 31 30 32-8 6-18 9-28 7C15 81 5 62 10 41 15 22 34 10 54 12c3 0 6 1 8 4Z"/><circle cx="70" cy="32" r="3" fill="#e8ecff"/><circle cx="79" cy="50" r="2" fill="#e8ecff"/><circle cx="64" cy="62" r="2" fill="#e8ecff"/>`,
  },
  {
    id: "leaf",
    label: "Leaf",
    background: "#356b4f",
    body: `<path fill="#bfe8c9" d="M78 18C50 18 24 34 24 60c0 8 3 14 8 18 9-30 30-44 52-50-18 10-33 27-40 50 24 4 50-10 52-36 1-10-2-18-6-24Z"/><path stroke="#356b4f" stroke-width="3" fill="none" d="M32 78c10-24 28-40 52-50"/>`,
  },
  {
    id: "wave",
    label: "Wave",
    background: "#2c5f7d",
    body: `<path fill="#d5eff8" d="M8 62c10 0 10-12 20-12s10 12 20 12 10-12 20-12 10 12 20 12v14H8Z"/><path fill="#8fd3e8" d="M8 44c10 0 10-10 20-10s10 10 20 10 10-10 20-10 10 10 20 10v12c-10 0-10-10-20-10s-10 10-20 10-10-10-20-10S18 56 8 56Z"/><circle cx="66" cy="22" r="9" fill="#f4d06f"/>`,
  },
]);

const BUNDLED_IDS = new Set(BUNDLED_AVATARS.map((avatar) => avatar.id));

export function isBundledAvatarId(value: unknown): value is string {
  return typeof value === "string" && BUNDLED_IDS.has(value);
}

export function bundledAvatarFor(id: string): BundledAvatar | null {
  return BUNDLED_AVATARS.find((avatar) => avatar.id === id) ?? null;
}
