import Hls from "hls.js";
import { invoke } from "@tauri-apps/api/core";

/** CNo's API origin sends no CORS header, so its playlists go through Rust. */
export function isCnoPlaylistUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return (
      parsed.protocol === "https:" &&
      parsed.hostname === "cno.to" &&
      parsed.port === "" &&
      parsed.username === "" &&
      parsed.password === "" &&
      parsed.hash === ""
    );
  } catch {
    return false;
  }
}

export class CnoPlaylistLoader extends Hls.DefaultConfig.loader {
  load(context: any, config: any, callbacks: any) {
    if (!isCnoPlaylistUrl(context.url)) {
      return super.load(context, config, callbacks);
    }
    invoke<string>("cno_playlist", { url: context.url })
      .then((data) => callbacks.onSuccess({ url: context.url, data }, this.stats, context, null))
      .catch((error: unknown) =>
        callbacks.onError({ code: 0, text: String(error) }, context, null, this.stats)
      );
  }
}
