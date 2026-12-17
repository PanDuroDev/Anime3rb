import { useEffect } from "react";
import { exits } from "../../lib/motion";
import { useUpdateState, viewUpdate, watchForUpdates } from "../../lib/update-center";
import UpdatePanel from "./UpdatePanel";

/**
 * Offers a new version in a corner of the app. Failed background checks stay
 * silent and are tried again; Settings is where a check reports its result.
 * `paused` keeps it away from a video that is being watched.
 */
export default function UpdateBanner({ paused = false }: { paused?: boolean }) {
  const { phase, update, dismissed, windowOpen } = useUpdateState();
  useEffect(watchForUpdates, []);

  const visible = update !== null && !dismissed && !paused && !windowOpen &&
    !["idle", "checking", "current", "check-failed"].includes(phase);
  useEffect(() => (visible ? viewUpdate() : undefined), [visible]);

  if (!visible) return null;
  return (
    <section ref={exits.sink} className="update-banner" aria-labelledby="update-banner-title">
      <UpdatePanel titleId="update-banner-title" />
    </section>
  );
}
