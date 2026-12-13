/**
 * Anime pictures for profile avatars, taken from the posters of titles the
 * profile has watched or saved. They are fetched from the provider at runtime
 * like every other poster, so no franchise artwork is bundled with the app.
 */
export type AvatarPosterChoice = { image: string; name: string };

type PosterSource = { image?: string | null; name?: string | null; anime?: string | null };

/** Only remote posters; inline or local images are skipped. */
const PROVIDER_IMAGE = /^https:\/\//i;

export const MAX_AVATAR_POSTERS = 18;

/** Unique provider posters, most relevant first, limited to one picker row set. */
export function avatarPosterChoices(
  sources: ReadonlyArray<readonly PosterSource[]>,
  limit = MAX_AVATAR_POSTERS,
): AvatarPosterChoice[] {
  const seen = new Set<string>();
  const choices: AvatarPosterChoice[] = [];
  for (const list of sources) {
    for (const item of list) {
      const image = item.image?.trim();
      if (!image || !PROVIDER_IMAGE.test(image) || seen.has(image)) continue;
      seen.add(image);
      choices.push({ image, name: (item.anime || item.name || "Anime").trim() });
      if (choices.length >= limit) return choices;
    }
  }
  return choices;
}

/** Turns an image data URL from the proxy into a File for the avatar pipeline. */
export async function posterDataUrlToFile(dataUrl: string, name: string): Promise<File> {
  const match = /^data:(image\/[a-z0-9.+-]+);base64,/i.exec(dataUrl);
  if (!match) throw new Error("The poster could not be loaded.");
  const bytes = Uint8Array.from(atob(dataUrl.slice(match[0].length)), (char) => char.charCodeAt(0));
  const extension = match[1].split("/")[1].replace("jpeg", "jpg").replace(/\+.*/, "");
  return new File([bytes], `${name.replace(/[^\w-]+/g, "-").slice(0, 40) || "anime"}.${extension}`, { type: match[1] });
}
