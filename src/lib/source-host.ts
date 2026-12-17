/** The HTTPS host a media address is served from, with any port it names. */
export function sourceHost(src: unknown): string | null {
  if (typeof src !== "string") return null;
  try {
    const url = new URL(src);
    return url.protocol === "https:" && url.hostname ? url.host.toLowerCase() : null;
  } catch {
    return null;
  }
}
