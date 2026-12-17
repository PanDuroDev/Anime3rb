import { useEffect, useState } from "react";
import { Icon } from "../ui/Icon";
import { exits } from "../lib/motion";
import { STORAGE_FULL_EVENT } from "../lib/storage-warning";

/** Tells the user when a save failed because device storage is full. */
export default function StorageFullNotice() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const show = () => setVisible(true);
    window.addEventListener(STORAGE_FULL_EVENT, show);
    return () => window.removeEventListener(STORAGE_FULL_EVENT, show);
  }, []);

  if (!visible) return null;
  return (
    <div ref={exits.sink} className="storage-full-notice" role="alert">
      <div className="storage-full-text">
        <strong>Couldn't save your changes</strong>
        <span>Device storage is full. Free up space, or export a backup from Settings, so new progress isn't lost.</span>
      </div>
      <button type="button" className="storage-full-close" aria-label="Dismiss" onClick={() => setVisible(false)}>
        <Icon name="close" size={14} />
      </button>
    </div>
  );
}
