import { useEffect, useState } from "react";
import { cancelGoogle, googleAvailable } from "../../lib/google-link";
import {
  connectSync,
  createAccountWithGoogle,
  deleteSyncedCopy,
  disconnectSync,
  makeNewCopy,
  syncNow,
  useGoogleSync,
} from "../../lib/google-sync";
import { errorText } from "../../lib/text";
import { Button } from "../../ui/Button";
import { SettingsCard, SettingsNote, SettingsRow, SettingsSection } from "../../ui/Settings";

function useAvailable(): boolean {
  const [available, setAvailable] = useState(false);
  useEffect(() => {
    let mounted = true;
    void googleAvailable().then((answer) => { if (mounted) setAvailable(answer); });
    return () => { mounted = false; };
  }, []);
  return available;
}

/** Runs one thing at a time and keeps what went wrong. Leaving the page ends a sign-in that waits. */
function useTask() {
  const [task, setTask] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => () => cancelGoogle(), []);
  const run = async (name: string, work: () => Promise<unknown>) => {
    setTask(name);
    setProblem(null);
    try {
      await work();
    } catch (error) {
      setProblem(errorText(error));
    } finally {
      setTask(null);
    }
  };
  return { task, problem, run };
}

const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();
function when(time: number): string {
  const date = new Date(time);
  return sameDay(date, new Date())
    ? `today at ${date.toLocaleTimeString("en", { hour: "numeric", minute: "2-digit" })}`
    : date.toLocaleDateString("en", { month: "short", day: "numeric", year: "numeric" });
}

const WAITING = "Continue on Google's page, then come back here.";

/** Keeps the open profile in step with the person's other devices, through their own Google Drive. */
export function GoogleSyncSection() {
  const available = useAvailable();
  const { link, syncing, problem: syncProblem } = useGoogleSync();
  const { task, problem, run } = useTask();
  const [confirming, setConfirming] = useState(false);
  if (!available && !link) return null;

  const connect = () => void run("connect", connectSync);
  const connecting = task === "connect";
  const busy = task !== null || syncing;
  const shown = problem ?? syncProblem;

  const status = !link ? "Uses a hidden folder that only Kurogane can open. It can't see your other files."
    : connecting ? WAITING
    : link.stopped === "reconnect" ? "Google needs you to connect again."
    : link.stopped === "deleted" ? "The copy in your Drive was deleted, so syncing stopped. Everything is still on this device."
    : syncing ? "Syncing…"
    : link.syncedAt ? `Last synced ${when(link.syncedAt)}.` : "Not synced yet.";

  return (
    <SettingsSection id="account-google-title" title="Sync with Google" note="Keeps history, saved titles, liked songs and settings the same on your devices. Downloads stay on this device.">
      <SettingsCard>
        <SettingsRow title={link ? link.email || link.name || "Google account" : "Your Google Drive"} description={connecting ? WAITING : status}>
          <div className="settings-actions">
            {connecting ? <Button onClick={cancelGoogle}>Cancel</Button>
              : !link ? <Button variant="primary" className="account-submit" disabled={busy} onClick={connect}>Connect</Button>
              : link.stopped === "reconnect" ? <Button variant="primary" className="account-submit" disabled={busy} onClick={connect}>Connect again</Button>
              : link.stopped === "deleted" ? <Button disabled={busy} onClick={() => void run("copy", makeNewCopy)}>Make a new copy</Button>
              : <Button disabled={busy} onClick={() => void run("sync", syncNow)}>Sync now</Button>}
            {link && !connecting && <Button disabled={task !== null} onClick={() => void run("disconnect", disconnectSync)}>Disconnect</Button>}
          </div>
        </SettingsRow>
        {link && !link.stopped && !connecting && (
          <SettingsRow title="Copy in Google Drive" description={confirming
            ? "Deletes it for good and stops syncing. This device keeps everything, and so do your others."
            : "Delete what Kurogane keeps in your Drive."}>
            <div className="settings-actions">
              {confirming && <Button onClick={() => setConfirming(false)}>Cancel</Button>}
              <Button className={confirming ? "account-delete-button" : undefined} disabled={busy} onClick={() => {
                if (confirming) void run("delete", deleteSyncedCopy).then(() => setConfirming(false));
                else setConfirming(true);
              }}>{confirming ? "Delete copy" : "Delete…"}</Button>
            </div>
          </SettingsRow>
        )}
      </SettingsCard>
      {shown && <SettingsNote tone="error" mark>{shown}</SettingsNote>}
    </SettingsSection>
  );
}

/** On the page for a new account: the profile comes from Google, with what is in its Drive. */
export function GoogleSignUp({ onDone }: { onDone: () => void }) {
  const available = useAvailable();
  const { task, problem, run } = useTask();
  if (!available) return null;
  return (
    <div className="account-google">
      {task
        ? <Button onClick={cancelGoogle}>Cancel</Button>
        : <Button onClick={() => void run("create", async () => { if (await createAccountWithGoogle()) onDone(); })}>Continue with Google</Button>}
      <p className="account-gate-note">{task ? WAITING : "Makes a profile that syncs through your own Google Drive."}</p>
      {problem && <p className="notice state-error account-message" role="alert">{problem}</p>}
    </div>
  );
}
