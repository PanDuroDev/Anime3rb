import { useEffect, useMemo, useState, type ChangeEvent, type FormEvent } from "react";
import {
  createAccount,
  deleteCurrentAccount,
  getAccountsStatus,
  isAllowedAvatarDataUrl,
  signIn,
  signOut,
  subscribeAccounts,
  updateCurrentProfile,
  repairCorruptAccounts,
  validateEmail,
  validatePassword,
  type LocalAccount,
} from "../lib/accounts";

export type AccountPage = "signin" | "signup" | "profiles" | "account";
type AccountScreenProps = {
  page: AccountPage;
  onNavigate: (page: "home" | AccountPage) => void;
};

function downloadCorruptData(rawData: string | null): void {
  if (rawData === null) return;
  const url = URL.createObjectURL(new Blob([rawData], { type: "application/json" }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = "anime3rb-accounts-repair.json";
  anchor.click();
  URL.revokeObjectURL(url);
}

function profileLabel(account: LocalAccount): string {
  return account.displayName || account.email || "Guest";
}

export default function AccountScreen({ page, onNavigate }: AccountScreenProps) {
  const [revision, setRevision] = useState(0);
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [profilePasswords, setProfilePasswords] = useState<Record<string, string>>({});
  const [deletePassword, setDeletePassword] = useState("");
  const [deleteConfirmed, setDeleteConfirmed] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => subscribeAccounts(() => setRevision((value) => value + 1)), []);
  const status = useMemo(() => getAccountsStatus(), [revision]);
  const profiles = useMemo(() => status.corrupt ? [] : status.accounts.filter((item) => item.kind === "account"), [status]);
  const current = status.corrupt ? null : status.current;
  const signedOutProfiles = useMemo(() => profiles.filter((profile) => profile.id !== current?.id), [profiles, current?.id]);

  useEffect(() => {
    if (current) {
      setDisplayName(current.kind === "guest" ? "" : current.displayName);
      setEmail(current.email);
    }
  }, [current?.id]);

  const submitSignUp = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError("");
    setNotice("");
    const emailError = validateEmail(email);
    const passwordError = validatePassword(password);
    if (emailError || passwordError || password !== confirmPassword) {
      setError(emailError ?? passwordError ?? "Passwords do not match.");
      return;
    }
    setBusy(true);
    try {
      await createAccount({ displayName, email, password, confirmPassword });
      setPassword("");
      setConfirmPassword("");
      onNavigate("home");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not create the account.");
    } finally {
      setBusy(false);
    }
  };

  const submitSignIn = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError("");
    setNotice("");
    const emailError = validateEmail(email);
    if (emailError || !password) {
      setError(emailError ?? "Enter your password.");
      return;
    }
    setBusy(true);
    try {
      await signIn(email, password);
      setPassword("");
      onNavigate("home");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Email or password is incorrect.");
    } finally {
      setBusy(false);
    }
  };

  const signInProfile = async (account: LocalAccount) => {
    setError("");
    setBusy(true);
    try {
      await signIn(account.email, profilePasswords[account.id] ?? "");
      setProfilePasswords((values) => ({ ...values, [account.id]: "" }));
      onNavigate("home");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Email or password is incorrect.");
    } finally {
      setBusy(false);
    }
  };

  const saveProfile = () => {
    setError("");
    setNotice("");
    try {
      updateCurrentProfile({ displayName }, current?.id);
      setNotice("Profile updated.");
      setRevision((value) => value + 1);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not update the profile.");
    }
  };

  const onAvatarFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!["image/png", "image/jpeg", "image/webp", "image/gif", "image/avif"].includes(file.type) || file.size > 100 * 1024) {
      setError("Choose a PNG, JPEG, WebP, GIF or AVIF image no larger than 100 KB. SVG is not supported.");
      event.target.value = "";
      return;
    }
    const expectedAccountId = current?.id;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === "string" ? reader.result : "";
      if (!isAllowedAvatarDataUrl(dataUrl)) {
        setError("That image could not be validated. Choose another file.");
        return;
      }
      try {
        updateCurrentProfile({ avatar: { kind: "image", dataUrl } }, expectedAccountId);
        setNotice("Avatar updated.");
        setError("");
        setRevision((value) => value + 1);
      } catch (caught) {
        setError(caught instanceof Error ? caught.message : "Could not update the avatar.");
      }
    };
    reader.onerror = () => setError("Could not read that image.");
    reader.readAsDataURL(file);
  };

  const submitDelete = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setError("");
    setNotice("");
    setBusy(true);
    try {
      await deleteCurrentAccount(deletePassword, deleteConfirmed);
      setDeletePassword("");
      setDeleteConfirmed(false);
      onNavigate("home");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not delete this account.");
    } finally {
      setBusy(false);
    }
  };

  if (status.corrupt) {
    return (
      <section className="account-page" aria-labelledby="account-title">
        <p className="settings-eyebrow">Local profiles</p>
        <h1 id="account-title">Account data needs attention</h1>
        <p role="alert" className="account-error">
          Account storage is damaged. The original data has not been replaced or deleted.
          Export the raw account record before attempting a repair.
        </p>
        <p className="account-local-note">
          Repair preserves the damaged account record as a separate local backup, then creates a fresh guest index.
          Existing legacy and namespaced profile data is kept.
        </p>
        <div className="account-actions">
          <button className="settings-action" type="button" disabled={status.rawData === null} onClick={() => downloadCorruptData(status.rawData)}>
            Export account data
          </button>
          <button className="settings-action" type="button" onClick={() => {
            setError("");
            try {
              repairCorruptAccounts();
              onNavigate("home");
            } catch (caught) {
              setError(caught instanceof Error ? caught.message : "Could not repair account data.");
            }
          }}>
            Preserve data and repair
          </button>
          <button className="settings-action" type="button" onClick={() => onNavigate("home")}>Back to app</button>
        </div>
        {error && <p className="account-error" role="alert">{error}</p>}
      </section>
    );
  }

  return (
    <section className="account-page" aria-labelledby="account-title">
      <p className="settings-eyebrow">Local profiles</p>
      <h1 id="account-title">
        {page === "signup" ? "Create an account" :
          page === "signin" ? "Sign in" :
            page === "profiles" ? "Switch profile" : "Account settings"}
      </h1>
      <p className="account-intro">
        Profiles stay on this device. There is no server, email verification or password recovery.
      </p>

      {page === "signup" && (
        <form className="account-card" onSubmit={(event) => void submitSignUp(event)}>
          <label className="account-field">
            <span>Display name <small>Optional</small></span>
            <input autoComplete="nickname" maxLength={60} value={displayName} onChange={(event) => setDisplayName(event.target.value)} />
          </label>
          <label className="account-field">
            <span>Email</span>
            <input type="email" autoComplete="email" maxLength={254} required value={email} onChange={(event) => setEmail(event.target.value)} />
          </label>
          <label className="account-field">
            <span>Password</span>
            <input type="password" autoComplete="new-password" minLength={8} maxLength={128} required value={password} onChange={(event) => setPassword(event.target.value)} />
          </label>
          <label className="account-field">
            <span>Confirm password</span>
            <input type="password" autoComplete="new-password" minLength={8} maxLength={128} required value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} />
          </label>
          <p className="account-local-note">
            This account is stored only on this device. If you forget the password, the data cannot be recovered.
            Email ownership cannot be verified while the app is offline.
          </p>
          <button className="primary" type="submit" disabled={busy}>{busy ? "Creating…" : "Create account"}</button>
          <button className="account-text-button" type="button" onClick={() => onNavigate("signin")}>Already have an account? Sign in</button>
        </form>
      )}

      {page === "signin" && (
        <div className="account-layout">
          {signedOutProfiles.length > 0 && (
            <div className="account-card account-profile-list">
              <h2>Saved accounts on this device</h2>
              {signedOutProfiles.map((profile) => (
                <button className="account-profile-choice" type="button" key={profile.id} onClick={() => setEmail(profile.email)}>
                  <span className="account-avatar" style={profile.avatar.kind === "initials" ? { backgroundColor: profile.avatar.color } : undefined}>
                    {profile.avatar.kind === "image" ? <img src={profile.avatar.dataUrl} alt="" /> : profile.avatar.initials}
                  </span>
                  <span><strong>{profile.displayName}</strong><small>{profile.email}</small></span>
                </button>
              ))}
            </div>
          )}
          <form className="account-card" onSubmit={(event) => void submitSignIn(event)}>
            <label className="account-field">
              <span>Email</span>
              <input type="email" autoComplete="username" maxLength={254} required value={email} onChange={(event) => setEmail(event.target.value)} />
            </label>
            <label className="account-field">
              <span>Password</span>
              <input type="password" autoComplete="current-password" maxLength={128} required value={password} onChange={(event) => setPassword(event.target.value)} />
            </label>
            <button className="primary" type="submit" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
            <p className="account-local-note">Forgot your password? There is no recovery service for local accounts.</p>
            <button className="account-text-button" type="button" onClick={() => onNavigate("signup")}>Create a new account</button>
          </form>
        </div>
      )}

      {page === "profiles" && (
        <div className="account-card account-profile-list">
          {profiles.length === 0 && <p>No saved accounts yet. The guest profile remains available.</p>}
          {profiles.map((profile) => (
            <div className="account-profile-row" key={profile.id}>
              <div className="account-profile-choice account-profile-static">
                <span className="account-avatar" style={profile.avatar.kind === "initials" ? { backgroundColor: profile.avatar.color } : undefined}>
                  {profile.avatar.kind === "image" ? <img src={profile.avatar.dataUrl} alt="" /> : profile.avatar.initials}
                </span>
                <span><strong>{profile.displayName}</strong><small>{profile.email}</small></span>
              </div>
              {profile.id === current?.id ? (
                <span className="account-active-label">Current profile</span>
              ) : (
                <>
                  <label className="account-field">
                    <span>Password</span>
                    <input type="password" autoComplete="current-password" maxLength={128} value={profilePasswords[profile.id] ?? ""} onChange={(event) => setProfilePasswords((values) => ({ ...values, [profile.id]: event.target.value }))} />
                  </label>
                  <button className="settings-action" type="button" disabled={busy} onClick={() => void signInProfile(profile)}>Sign in</button>
                </>
              )}
            </div>
          ))}
          <button className="primary" type="button" onClick={() => onNavigate("signup")}>Add account</button>
        </div>
      )}

      {page === "account" && current && (
        <div className="account-layout">
          <div className="account-card">
            <div className="account-current">
              <span className="account-avatar account-avatar-large" style={current.avatar.kind === "initials" ? { backgroundColor: current.avatar.color } : undefined}>
                {current.avatar.kind === "image" ? <img src={current.avatar.dataUrl} alt="" /> : current.avatar.initials}
              </span>
              <div><strong>{profileLabel(current)}</strong><small>{current.kind === "guest" ? "Guest profile" : current.email}</small></div>
            </div>
            <label className="account-field">
              <span>Display name</span>
              <input maxLength={60} value={displayName} onChange={(event) => setDisplayName(event.target.value)} />
            </label>
            <label className="account-field">
              <span>Profile picture <small>Optional, raster images up to 100 KB</small></span>
              <input type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/avif" onChange={onAvatarFile} />
            </label>
            <div className="account-actions">
              <button className="settings-action" type="button" onClick={saveProfile}>Save profile</button>
              {current.kind === "account" && <button className="settings-action" type="button" onClick={() => { signOut(); onNavigate("home"); }}>Sign out</button>}
            </div>
            <p className="account-local-note">Local authentication is a user-interface gate, not encryption at rest. Profile data in localStorage is not encrypted.</p>
          </div>
          {current.kind === "account" && (
            <form className="account-card account-danger" onSubmit={(event) => void submitDelete(event)}>
              <h2>Delete account permanently</h2>
              <p>This permanently removes this account, password, progress, library, playback preferences, tracks and volume from this device. Existing backup files are not deleted.</p>
              <label className="account-field">
                <span>Current password</span>
                <input type="password" autoComplete="current-password" maxLength={128} required value={deletePassword} onChange={(event) => setDeletePassword(event.target.value)} />
              </label>
              <label className="account-confirm">
                <input type="checkbox" checked={deleteConfirmed} onChange={(event) => setDeleteConfirmed(event.target.checked)} />
                <span>I understand this deletion cannot be undone.</span>
              </label>
              <button className="settings-action account-delete-button" type="submit" disabled={busy || !deletePassword || !deleteConfirmed}>Delete account and its data</button>
            </form>
          )}
        </div>
      )}

      {error && <p className="account-error" role="alert" aria-live="polite">{error}</p>}
      {notice && <p className="account-notice" role="status" aria-live="polite">{notice}</p>}
      <div className="account-footer-links">
        {page !== "profiles" && <button className="account-text-button" type="button" onClick={() => onNavigate("profiles")}>Switch profile</button>}
        {page !== "account" && current?.kind === "account" && <button className="account-text-button" type="button" onClick={() => onNavigate("account")}>Account settings</button>}
        <button className="account-text-button" type="button" onClick={() => onNavigate("home")}>Back to app</button>
      </div>
    </section>
  );
}
