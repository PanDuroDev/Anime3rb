import { useEffect, useState } from "react";
import { getPickerBackground, getPickerBackgroundPoster } from "./avatar-assets";
import { prefersReducedMotion } from "./motion.ts";

/**
 * The address of the picture behind "Who's watching?", or null without one.
 * An animated one stands still when the person asks for less motion. Read
 * again when `revision` changes.
 */
export function usePickerBackground(revision: number): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let disposed = false;
    let objectUrl: string | null = null;
    void Promise.all([getPickerBackground(), getPickerBackgroundPoster()]).then(([asset, poster]) => {
      const chosen = prefersReducedMotion() && poster ? poster : asset;
      if (disposed || !chosen) return;
      objectUrl = URL.createObjectURL(chosen.blob);
      setUrl(objectUrl);
    });
    return () => {
      disposed = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      setUrl(null);
    };
  }, [revision]);
  return url;
}
