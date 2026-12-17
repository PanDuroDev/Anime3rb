import { useState } from "react";
import { Button } from "../../ui/Button";
import { Icon } from "../../ui/Icon";

/** A new recovery code, the one time it can be seen. */
export function RecoveryCode({ code, onDone }: { code: string; onDone: () => void }) {
  const [copy, setCopy] = useState<"none" | "done" | "failed">("none");
  const copyCode = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopy("done");
    } catch {
      setCopy("failed");
    }
  };
  return (
    <section className="account-gate" aria-labelledby="account-title">
      <div className="account-gate-mark"><span className="account-gate-icon"><Icon name="key" size={30} /></span></div>
      <h1 id="account-title">Save your recovery code</h1>
      <p className="account-gate-intro">It sets a new password if you forget this one. It is shown only now, so keep it somewhere outside this app.</p>
      <p className="account-recovery-code" dir="ltr">{code}</p>
      {copy === "failed" && <p className="notice state-error account-message" role="alert">Could not copy it. Select the code, or write it down.</p>}
      <Button variant="primary" className="account-submit" onClick={onDone}>I saved it</Button>
      <div className="account-links">
        <Button onClick={() => void copyCode()}>{copy === "done" ? "Copied" : "Copy code"}</Button>
      </div>
    </section>
  );
}
