// Media CDNs allowed to serve HLS playlists and segments. Keep this list in
// sync with `connect-src` in src-tauri/tauri.conf.json; a new provider that
// serves media from another host must be added to both places.
export const MEDIA_HOST_ALLOWLIST = [
  "anime3rb.com",
  "vid3rb.com",
  // CNo HLS: the API host serves the master and some variants, while other
  // captures point at this exact CDN. A rotated CNo CDN host fails closed.
  "cno.to",
  "v.lumenbox.top",
] as const;

export function isAllowedMediaHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  return MEDIA_HOST_ALLOWLIST.some(base => host === base || host.endsWith(`.${base}`));
}
