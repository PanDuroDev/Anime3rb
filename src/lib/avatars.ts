/**
 * Original bundled profile artwork. These are shipped inline so the picker
 * never performs a network request and works offline. Controls around the
 * artwork use the shared Icon component; only the avatar illustrations live here.
 *
 * The portraits are original anime-style characters drawn for this app. Do not
 * replace them with recognizable characters from existing franchises: bundled
 * artwork must stay license-safe for redistribution.
 */
export type BundledAvatar = {
  id: string;
  label: string;
  background: string;
  body: string;
};

type HairStyle = {
  back: string;
  front: string;
};

type PortraitSpec = {
  label: string;
  background: string;
  hair: string;
  shade: string;
  skin: string;
  skinShade: string;
  eye: string;
  outfit: string;
  outfitShade: string;
  style: keyof typeof HAIR_STYLES;
  accessory?: string;
  mouth?: "smile" | "open" | "soft";
};

// Inner SVG only. Shared shapes keep the lineup visually consistent while the
// hair and accessory layers make every portrait distinct.
const HAIR_STYLES = {
  long: {
    back: `<path d="M24 42C24 25 34 14 48 14s24 11 24 28v29c0 6-7 6-7 1V48H31v24c0 5-7 5-7-1Z" fill="{shade}"/>`,
    front: `<path d="M27 41c0-16 9-25 21-25s21 9 21 25c-5-2-9-7-12-14-1 7-4 12-9 13-5 0-8-5-10-13-2 7-6 12-11 14Z" fill="{hair}"/>`,
  },
  bob: {
    back: `<path d="M25 43c0-16 9-27 23-27s23 11 23 27v9c0 5-6 6-8 2l-3-5H36l-3 5c-2 4-8 3-8-2Z" fill="{shade}"/>`,
    front: `<path d="M27 41c0-15 9-24 21-24s21 9 21 24c-5-1-8-6-10-11-2 6-6 9-10 10-5 0-8-4-10-10-2 5-5 9-10 11Z" fill="{hair}"/>`,
  },
  twin: {
    back: `<path d="M25 43c0-16 9-27 23-27s23 11 23 27v9c0 5-6 6-8 2l-3-5H36l-3 5c-2 4-8 3-8-2Z" fill="{shade}"/><path d="M27 32c-7-4-13-1-14 7-1 8 4 12 8 9l8-9Z" fill="{shade}"/><path d="M69 32c7-4 13-1 14 7 1 8-4 12-8 9l-8-9Z" fill="{shade}"/>`,
    front: `<path d="M27 41c0-15 9-24 21-24s21 9 21 24c-6-1-10-5-12-10-2 6-5 9-9 10-4 0-7-3-9-9-3 5-6 8-12 9Z" fill="{hair}"/>`,
  },
  pony: {
    back: `<path d="M25 43c0-16 9-27 23-27s23 11 23 27v9c0 5-6 6-8 2l-3-5H36l-3 5c-2 4-8 3-8-2Z" fill="{shade}"/><path d="M66 30c9-5 16 0 15 8-1 7-7 10-11 6l-6-8Z" fill="{shade}"/>`,
    front: `<path d="M26 41c0-16 10-25 22-25 9 0 16 5 19 15-7 0-11 2-15 7-4 5-8 7-13 7-4 0-8-1-13-4Z" fill="{hair}"/>`,
  },
  spiky: {
    back: `<path d="M26 46 33 18l8 7 2-12 7 10 5-10 4 11 7-7 8 26v7c0 5-6 6-8 2l-3-6H37l-3 6c-2 4-8 3-8-2Z" fill="{shade}"/>`,
    front: `<path d="M27 41c0-11 4-18 11-22l1 8 5-10 4 9 4-10 5 10 4-8 6 13c1 3 1 6 0 9l-7-5-4 6-5-6-6 6-5-5-7 5c-2-1-3-4-3-9Z" fill="{hair}"/>`,
  },
  hime: {
    back: `<path d="M24 42C24 25 34 14 48 14s24 11 24 28v29c0 6-7 6-7 1V48H31v24c0 5-7 5-7-1Z" fill="{shade}"/>`,
    front: `<path d="M27 41c1-15 9-24 21-24s20 9 21 24c-7-2-13-3-21-3s-14 1-21 3Z" fill="{hair}"/><path d="M27 38h5v24c0 3-5 3-5 0Z" fill="{hair}"/><path d="M64 38h5v24c0 3-5 3-5 0Z" fill="{hair}"/>`,
  },
  buns: {
    back: `<path d="M25 43c0-16 9-27 23-27s23 11 23 27v9c0 5-6 6-8 2l-3-5H36l-3 5c-2 4-8 3-8-2Z" fill="{shade}"/><circle cx="31" cy="21" r="8.5" fill="{shade}"/><circle cx="65" cy="21" r="8.5" fill="{shade}"/>`,
    front: `<path d="M27 41c0-15 9-24 21-24s21 9 21 24c-5-1-9-5-11-10-2 5-5 8-10 9-5 0-8-3-10-8-3 5-6 8-11 9Z" fill="{hair}"/>`,
  },
  swept: {
    back: `<path d="M24 42C24 25 34 14 48 14s24 11 24 28v29c0 6-7 6-7 1V48H31v24c0 5-7 5-7-1Z" fill="{shade}"/>`,
    front: `<path d="M26 41c0-16 10-25 22-25 9 0 16 5 19 15-7 0-11 2-15 7-4 5-8 7-13 7-4 0-8-1-13-4Z" fill="{hair}"/><path d="M61 38c4 0 6 2 7 5-4 0-7 2-9 5-1-4 0-7 2-10Z" fill="{hair}"/>`,
  },
  pixie: {
    back: `<path d="M26 44c0-15 9-24 22-24s22 9 22 24v6c0 5-4 7-7 3l-3-6H36l-3 6c-3 4-7 2-7-3Z" fill="{shade}"/>`,
    front: `<path d="M27 41c2-14 10-23 21-23s19 9 20 21c-5 0-9-3-12-7-3 5-7 7-12 7-6 0-10-1-17 2Z" fill="{hair}"/>`,
  },
  wavy: {
    back: `<path d="M24 42c0-17 10-28 24-28s24 11 24 28v22c0 4-3 6-5 4-2-2-4-6-4-10v-9H33v9c0 4-2 8-4 10-2 2-5 0-5-4Z" fill="{shade}"/><path d="M27 60c-2 5 0 9 3 11 3-3 3-7 1-11Z" fill="{shade}"/><path d="M69 60c2 5 0 9-3 11-3-3-3-7-1-11Z" fill="{shade}"/>`,
    front: `<path d="M27 41c0-16 9-25 21-25s21 9 21 25c-4-1-7-4-9-8-2 5-5 8-9 9-4 0-7-3-9-8-2 6-6 10-11 10Z" fill="{hair}"/>`,
  },
  braid: {
    back: `<path d="M24 42C24 25 34 14 48 14s24 11 24 28v29c0 6-7 6-7 1V48H31v24c0 5-7 5-7-1Z" fill="{shade}"/>`,
    front: `<path d="M27 41c0-16 9-25 21-25s21 9 21 25c-5-2-9-7-12-14-1 7-4 12-9 13-5 0-8-5-10-13-2 7-6 12-11 14Z" fill="{hair}"/>`,
  },
  messy: {
    back: `<path d="M26 46 33 18l8 7 2-12 7 10 5-10 4 11 7-7 8 26v7c0 5-6 6-8 2l-3-6H37l-3 6c-2 4-8 3-8-2Z" fill="{shade}"/>`,
    front: `<path d="M27 41c0-11 4-18 11-22l1 8 5-10 4 9 4-10 5 10 4-8 6 13c1 3 1 6 0 9l-7-5-4 6-5-6-6 6-5-5-7 5c-2-1-3-4-3-9Z" fill="{hair}"/><path d="M49 18c-1-7 3-11 7-13-1 4 0 7 2 9Z" fill="{hair}"/>`,
  },
} as const satisfies Record<string, HairStyle>;

function portrait(spec: PortraitSpec): string {
  const style = HAIR_STYLES[spec.style];
  const mouth =
    spec.mouth === "open"
      ? `<path d="M44.5 56.5c2.2 3.6 4.8 3.6 7 0-2.2 1.1-4.8 1.1-7 0Z" fill="#8f4a55"/>`
      : spec.mouth === "soft"
        ? `<path d="M45.8 58c1.4 1 3 1 4.4 0" fill="none" stroke="#8f4a55" stroke-width="1.7" stroke-linecap="round"/>`
        : `<path d="M44.5 57.4c2.2 2.2 4.8 2.2 7 0" fill="none" stroke="#8f4a55" stroke-width="1.7" stroke-linecap="round"/>`;

  const svg = `
${style.back}
<path d="M14 96c2.5-15 15.5-22 34-22s31.5 7 34 22Z" fill="{outfit}"/>
<path d="M40 77l8 9 8-9-4-4H44Z" fill="{outfitShade}"/>
<path d="M42 60h12v14c0 4-12 4-12 0Z" fill="{skin}"/>
<path d="M42 60h12v6c-4 3-8 2-12 0Z" fill="{skinShade}" opacity=".55"/>
<ellipse cx="28.5" cy="47" rx="3.5" ry="6" fill="{skin}"/>
<ellipse cx="67.5" cy="47" rx="3.5" ry="6" fill="{skin}"/>
<path d="M48 20c-11.8 0-20.5 9.2-20.5 23.2 0 10.4 5.2 18.6 13.4 22.6 2.9 1.7 11.3 1.7 14.2 0 8.2-4 13.4-12.2 13.4-22.6C68.5 29.2 59.8 20 48 20Z" fill="{skin}"/>
${style.front}
<ellipse cx="38.5" cy="47" rx="5.3" ry="6.2" fill="#fffdf9"/>
<ellipse cx="57.5" cy="47" rx="5.3" ry="6.2" fill="#fffdf9"/>
<circle cx="39" cy="47.4" r="3.5" fill="{eye}"/>
<circle cx="58" cy="47.4" r="3.5" fill="{eye}"/>
<circle cx="39.4" cy="47.8" r="1.7" fill="#231b22"/>
<circle cx="58.4" cy="47.8" r="1.7" fill="#231b22"/>
<circle cx="37.7" cy="45.6" r="1.25" fill="#ffffff"/>
<circle cx="56.7" cy="45.6" r="1.25" fill="#ffffff"/>
<circle cx="40.3" cy="49.2" r=".65" fill="#ffffff" opacity=".8"/>
<circle cx="59.3" cy="49.2" r=".65" fill="#ffffff" opacity=".8"/>
<path d="M32.8 42.8c2.2-4 9.2-4.6 11.8-.8" fill="none" stroke="#2b2028" stroke-width="1.7" stroke-linecap="round"/>
<path d="M51.9 42c2.6-3.8 9.6-3.2 11.8.8" fill="none" stroke="#2b2028" stroke-width="1.7" stroke-linecap="round"/>
<path d="M33.5 36.8c3-1.8 7-1.8 10 0M52.5 36.8c3-1.8 7-1.8 10 0" fill="none" stroke="{shade}" stroke-width="1.5" stroke-linecap="round"/>
<ellipse cx="33" cy="54" rx="4" ry="2" fill="#ef8f8f" opacity=".38"/>
<ellipse cx="63" cy="54" rx="4" ry="2" fill="#ef8f8f" opacity=".38"/>
<path d="M48.2 51.5c-.8 1.6-1.6 2.4-2.5 2.9" fill="none" stroke="{skinShade}" stroke-width="1.2" stroke-linecap="round"/>
${mouth}
${spec.accessory ?? ""}
`;

  return svg.replace(/\{hair\}/g, spec.hair)
    .replace(/\{shade\}/g, spec.shade)
    .replace(/\{skin\}/g, spec.skin)
    .replace(/\{skinShade\}/g, spec.skinShade)
    .replace(/\{eye\}/g, spec.eye)
    .replace(/\{outfit\}/g, spec.outfit)
    .replace(/\{outfitShade\}/g, spec.outfitShade)
    .replace(/\s+/g, " ")
    .trim();
}

const AVATARS: readonly (PortraitSpec & { id: string })[] = [
  {
    id: "fox",
    label: "Aiko",
    background: "#f6cfae",
    hair: "#422b30",
    shade: "#2a1a1e",
    skin: "#f8d8c4",
    skinShade: "#e3ae99",
    eye: "#b5762f",
    outfit: "#c95f4a",
    outfitShade: "#9e4233",
    style: "long",
    accessory: `<path d="M34 25l1.2 3.2 3.4.2-2.6 2.2.8 3.3-2.8-1.9-2.9 1.9.9-3.3-2.7-2.2 3.4-.2Z" fill="#f3c85d" stroke="#a8791d" stroke-width=".6"/>`,
  },
  {
    id: "cat",
    label: "Ren",
    background: "#d6c3ee",
    hair: "#303651",
    shade: "#1e2338",
    skin: "#f5d2bd",
    skinShade: "#dda58c",
    eye: "#4e8f6c",
    outfit: "#4b5a8a",
    outfitShade: "#343f66",
    style: "swept",
    accessory: `<g fill="none" stroke="#4a4a5c" stroke-width="1.3"><circle cx="38.5" cy="47" r="7"/><circle cx="57.5" cy="47" r="7"/><path d="M45.5 47h5M31.5 45l-3-2M64.5 45l3-2"/></g>`,
  },
  {
    id: "owl",
    label: "Yuki",
    background: "#c3e1f1",
    hair: "#e9eff6",
    shade: "#c3d0dd",
    skin: "#fbe4d6",
    skinShade: "#ecc0aa",
    eye: "#5f86b8",
    outfit: "#7fa7c9",
    outfitShade: "#5b7f9e",
    style: "pixie",
    accessory: `<g stroke="#ffffff" stroke-width="1.8" stroke-linecap="round"><path d="M65 22v8M61.5 24.5l7 3M68.5 24.5l-7 3"/></g>`,
  },
  {
    id: "panda",
    label: "Hana",
    background: "#f3d5de",
    hair: "#2a2529",
    shade: "#171418",
    skin: "#f6d3be",
    skinShade: "#dfa68d",
    eye: "#8a5a3a",
    outfit: "#d77a8c",
    outfitShade: "#ad5567",
    style: "buns",
    accessory: `<path d="M62 25c3-4 7-4 8 0-1 4-5 5-8 0Zm0 0c-4-3-7-1-7 3 2 3 6 2 7-3Z" fill="#d96a8a"/><circle cx="62" cy="27.5" r="1.8" fill="#f4a3ba"/>`,
  },
  {
    id: "robot",
    label: "Sora",
    background: "#c6ebe0",
    hair: "#3aa6a0",
    shade: "#2a7d79",
    skin: "#f3d6c4",
    skinShade: "#d9aa93",
    eye: "#2f6f95",
    outfit: "#5b7f9e",
    outfitShade: "#416078",
    style: "spiky",
    accessory: `<path d="M30 36c0-12 8-19 18-19s18 7 18 19" fill="none" stroke="#3d4d5c" stroke-width="2.6"/><rect x="25.5" y="41" width="6" height="12" rx="2.5" fill="#3d4d5c"/><rect x="64.5" y="41" width="6" height="12" rx="2.5" fill="#3d4d5c"/><path d="M28.5 45v4M67.5 45v4" stroke="#8fd8cd" stroke-width="1.4" stroke-linecap="round"/>`,
  },
  {
    id: "astronaut",
    label: "Mei",
    background: "#ccd6f7",
    hair: "#5b4b7a",
    shade: "#42365c",
    skin: "#f9ddca",
    skinShade: "#e4b39b",
    eye: "#8a78c9",
    outfit: "#6c7bb5",
    outfitShade: "#4f5c8f",
    style: "pony",
    accessory: `<path d="M62 24l1.1 3 3.2.2-2.5 2.1.8 3.1-2.6-1.8-2.7 1.8.8-3.1-2.4-2.1 3.1-.2Z" fill="#f3c85d"/>`,
  },
  {
    id: "frog",
    label: "Kaito",
    background: "#d2ecc7",
    hair: "#4f7a3a",
    shade: "#395c2a",
    skin: "#ebbd9d",
    skinShade: "#c98f72",
    eye: "#5fa34f",
    outfit: "#7fae5a",
    outfitShade: "#628a44",
    style: "messy",
    accessory: `<path d="M64 24c6-3 9 0 9 5-5 2-8 0-9-5Z" fill="#6fae6a"/><path d="M66 25c3 1 4 2 5 4" fill="none" stroke="#3f7440" stroke-width=".9"/>`,
  },
  {
    id: "ghost",
    label: "Rin",
    background: "#e1dcef",
    hair: "#dcd6eb",
    shade: "#bbb3d3",
    skin: "#f7ddd0",
    skinShade: "#e2b7a5",
    eye: "#7a6fa8",
    outfit: "#8f84b5",
    outfitShade: "#6f6592",
    style: "hime",
    accessory: `<g fill="#f1a7c0"><circle cx="31" cy="23" r="3"/><circle cx="36" cy="21" r="3"/><circle cx="38" cy="26" r="3"/><circle cx="34" cy="29" r="3"/><circle cx="28" cy="27" r="3"/></g><circle cx="33" cy="25" r="2" fill="#f7d36b"/>`,
  },
  {
    id: "sun",
    label: "Nao",
    background: "#f7dfa8",
    hair: "#d98a3a",
    shade: "#b56a26",
    skin: "#f8d4bb",
    skinShade: "#e0a88c",
    eye: "#c28a2e",
    outfit: "#e0a24a",
    outfitShade: "#bc7f32",
    style: "twin",
    accessory: `<g fill="#f7d36b" stroke="#c08a2a" stroke-width=".6"><circle cx="32" cy="23" r="3"/><circle cx="37" cy="21" r="3"/><circle cx="39" cy="26" r="3"/><circle cx="34" cy="29" r="3"/><circle cx="29" cy="27" r="3"/></g><circle cx="34" cy="25" r="2" fill="#c9862a"/>`,
  },
  {
    id: "moon",
    label: "Akira",
    background: "#c8cdee",
    hair: "#3b3f6b",
    shade: "#292c4d",
    skin: "#e9bb9c",
    skinShade: "#c98f72",
    eye: "#6f7bc9",
    outfit: "#5a5f9e",
    outfitShade: "#43477a",
    style: "bob",
    accessory: `<path d="M65 20c-4 1-6 4-6 8 0 3 2 5 5 5-6 2-11-2-11-8 0-5 6-8 12-5Z" fill="#f5d77a"/>`,
  },
  {
    id: "leaf",
    label: "Haru",
    background: "#dcecd3",
    hair: "#8a5a3a",
    shade: "#6a422a",
    skin: "#f2cbb0",
    skinShade: "#d8a184",
    eye: "#5d8a4a",
    outfit: "#7f9e5a",
    outfitShade: "#617a42",
    style: "braid",
    accessory: `<g fill="{shade}"><circle cx="24.5" cy="52" r="4"/><circle cx="23.5" cy="59" r="3.8"/><circle cx="24.5" cy="65.5" r="3.6"/><circle cx="23.5" cy="71.5" r="3.2"/></g><path d="M23 74l-2 5 4-2Z" fill="{hair}"/>`,
  },
  {
    id: "wave",
    label: "Mika",
    background: "#cbe6f0",
    hair: "#2f6f8a",
    shade: "#22566c",
    skin: "#f6d4bf",
    skinShade: "#e0a98f",
    eye: "#3f8fb0",
    outfit: "#4f8aa8",
    outfitShade: "#3a6981",
    style: "wavy",
    accessory: `<path d="M63 25c5-2 9 2 8 7-4 2-8 0-8-7Z" fill="#f4c8a8"/><path d="M66 26c3 1 4 2 4 4" fill="none" stroke="#c98f72" stroke-width=".9"/>`,
  },
];

export const BUNDLED_AVATARS: readonly BundledAvatar[] = Object.freeze(
  AVATARS.map(({ id, ...spec }) => ({
    id,
    label: spec.label,
    background: spec.background,
    body: portrait(spec),
  })),
);

const BUNDLED_IDS = new Set(BUNDLED_AVATARS.map((avatar) => avatar.id));

export function isBundledAvatarId(value: unknown): value is string {
  return typeof value === "string" && BUNDLED_IDS.has(value);
}

export function bundledAvatarFor(id: string): BundledAvatar | null {
  return BUNDLED_AVATARS.find((avatar) => avatar.id === id) ?? null;
}
