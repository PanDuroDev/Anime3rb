import { useEffect, useRef } from "react";
import { emit, listen } from "@tauri-apps/api/event";
import { AmbientState, haloNeedsSeek } from "../../lib/ambient";
import "../../styles/player/ambient.css";

/** The halo webview: a blurred, muted copy of the playing video. */
export default function Ambient() {
  const video = useRef<HTMLVideoElement>(null);
  const pendingSeek = useRef(0);

  useEffect(() => {
    document.documentElement.classList.add("ambient-page");

    const unlisten = listen<AmbientState>("ambient-state", ({ payload }) => {
      const node = video.current;
      if (!node) return;

      if (!payload.src) {
        node.pause();
        node.removeAttribute("src");
        node.load();
        return;
      }

      if (node.getAttribute("src") !== payload.src) {
        pendingSeek.current = payload.time || 0;
        node.src = payload.src;
      } else if (node.readyState >= 1 && haloNeedsSeek(node.currentTime, payload.time)) {
        node.currentTime = payload.time;
      }

      if (payload.playing) void node.play().catch(() => {});
      else node.pause();
    });

    // Tell the player the halo can render, so it pushes the current frame now.
    void unlisten.then(() => emit("ambient-ready")).catch(() => {});

    return () => {
      document.documentElement.classList.remove("ambient-page");
      void unlisten.then((off) => off());
    };
  }, []);

  return (
    <div className="ambient-stage">
      <video
        ref={video}
        muted
        playsInline
        preload="auto"
        onLoadedMetadata={() => {
          const node = video.current;
          if (node && pendingSeek.current > 0) {
            node.currentTime = pendingSeek.current;
            pendingSeek.current = 0;
          }
        }}
      />
    </div>
  );
}
