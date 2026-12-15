import { useEffect, useMemo, useState, type ChangeEvent, type FormEvent, type InputHTMLAttributes, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { Icon } from "../components/Icon";
import { ProfileAvatarImage } from "../components/ProfileAvatar";
import {
  accountInitials,
  createAccount,
  changePassword,
  createInitialAvatar,
  deleteCurrentAccount,
  getAccountsStatus,
  signIn,
  signInToAccount,
  signOut,
  subscribeAccounts,
  updateCurrentProfile,
  repairCorruptAccounts,
  validateEmail,
  validatePassword,
  MAX_LOCAL_ACCOUNTS,
  type LocalAccount,
  type ProfileAvatar,
} from "../lib/accounts";
import {
  avatarAssetKey,
  avatarPosterKey,
  deleteAsset,
  deleteAvatarAssets,
  getPickerBackground,
  getPickerBackgroundPoster,
  putAsset,
} from "../lib/avatar-assets";
import { processAvatarFile } from "../lib/avatar-image";
import { BUNDLED_AVATARS } from "../lib/avatars";
import { avatarPosterChoices, posterDataUrlToFile } from "../lib/avatar-posters";
import { readProgress } from "../lib/api";
import { readPersonalLibrary } from "../lib/personal-library";
import { Img, loadPosterDataUrl } from "../components/Img";
import FilePickButton from "../components/FilePickButton";
import { t } from "../lib/i18n";

export type AccountPage = "signin" | "signup" | "profiles" | "account";
type AccountScreenProps = {
  page: AccountPage;
  accountId?: string;
  onNavigate: (page: "home" | AccountPage, accountId?: string) => void;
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

/** Which group of Account settings the last message belongs to. */
type MessageArea = "profile" | "picture" | "password" | "delete";

/** One form row: the label at the start of the line, its field at the end. */
function AccountField({ label, ...input }: { label: string } & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <label className="settings-row account-row">
      <span className="account-row-label">{label}</span>
      <span className="account-row-field"><input className="account-input" {...input} /></span>
    </label>
  );
}

export default function AccountScreen({ page: requestedPage, accountId, onNavigate }: AccountScreenProps) {
  const [revision, setRevision] = useState(0);
  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [deletePassword, setDeletePassword] = useState("");
  const [deleteConfirmed, setDeleteConfirmed] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmNewPassword, setConfirmNewPassword] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [messageArea, setMessageArea] = useState<MessageArea>("profile");
  const [busy, setBusy] = useState(false);
  const [avatarBusy, setAvatarBusy] = useState(false);
  // Real anime pictures for the avatar: posters of the titles this profile saved or watched.
  const animePosters = useMemo(
    () => (requestedPage === "account" ? avatarPosterChoices([readPersonalLibrary(), readProgress()]) : []),
    [requestedPage, revision],
  );
  const [backgroundUrl, setBackgroundUrl] = useState<string | null>(null);

  useEffect(() => subscribeAccounts(() => setRevision((value) => value + 1)), []);
  const status = useMemo(() => getAccountsStatus(), [revision]);
  const profiles = useMemo(() => status.corrupt ? [] : status.accounts.filter((item) => item.kind === "account"), [status]);
  // No saved profile yet: the picker has nothing to show, so lead with sign-up.
  const page: AccountPage = !status.corrupt && requestedPage === "profiles" && profiles.length === 0
    ? "signup"
    : requestedPage;
  const current = status.corrupt ? null : status.current;
  const signedOutProfiles = useMemo(() => profiles.filter((profile) => profile.id !== current?.id), [profiles, current?.id]);
  const selectedProfile = accountId ? profiles.find((profile) => profile.id === accountId) : undefined;

  useEffect(() => {
    // Every page starts clean: a new account must not open with the signed-in
    // profile's name and email, nor keep a password typed on another page.
    setDisplayName(page === "account" && current?.kind === "account" ? current.displayName : "");
    setEmail(selectedProfile?.email ?? "");
    setPassword("");
    setConfirmPassword("");
    setError("");
    setNotice("");
  }, [page, current?.id, selectedProfile?.id]);

  useEffect(() => {
    let disposed = false;
    let objectUrl: string | null = null;
    void Promise.all([getPickerBackground(), getPickerBackgroundPoster()]).then(([asset, poster]) => {
      if (disposed) return;
      const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      const chosen = reduced && poster ? poster : asset;
      if (!chosen) {
        setBackgroundUrl(null);
        return;
      }
      objectUrl = URL.createObjectURL(chosen.blob);
      setBackgroundUrl(objectUrl);
    });
    return () => {
      disposed = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      setBackgroundUrl(null);
    };
  }, [revision]);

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
    if (!password) {
      setError("Enter your password.");
      return;
    }
    if (!accountId) {
      const emailError = validateEmail(email);
      if (emailError) {
        setError(emailError);
        return;
      }
    }
    setBusy(true);
    try {
      if (accountId) {
        await signInToAccount(accountId, password);
      } else {
        await signIn(email, password);
      }
      setPassword("");
      onNavigate("home");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Email or password is incorrect.");
    } finally {
      setBusy(false);
    }
  };

  const saveProfile = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setMessageArea("profile");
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

  const applyAvatar = (avatar: ProfileAvatar) => {
    setMessageArea("picture");
    const expectedAccountId = current?.id;
    const previous = current?.avatar;
    try {
      updateCurrentProfile({ avatar }, expectedAccountId);
      if (expectedAccountId && previous?.kind === "upload" && avatar.kind !== "upload") {
        void deleteAvatarAssets(expectedAccountId);
      }
      setNotice("Profile picture updated.");
      setError("");
      setRevision((value) => value + 1);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not update the profile picture.");
    }
  };

  const chooseBundledAvatar = (id: string) => {
    setNotice("");
    applyAvatar({ kind: "bundled", id });
  };

  const onAvatarFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file) await applyAvatarFile(file);
  };

  const chooseAnimePoster = async (image: string, name: string) => {
    if (!current) return;
    setMessageArea("picture");
    setError("");
    setNotice("");
    setAvatarBusy(true);
    try {
      const file = await posterDataUrlToFile(await loadPosterDataUrl(image), name);
      await applyAvatarFile(file);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not use that picture.");
      setAvatarBusy(false);
    }
  };

  const applyAvatarFile = async (file: File) => {
    if (!current) return;
    setMessageArea("picture");
    setError("");
    setNotice("");
    setAvatarBusy(true);
    const expectedAccountId = current.id;
    let createdKey: string | null = null;
    try {
      const processed = await processAvatarFile(file);
      const assetKey = avatarAssetKey(expectedAccountId);
      createdKey = assetKey;
      await putAsset({
        key: assetKey,
        blob: processed.image.blob,
        mime: processed.image.mime,
        width: processed.image.width,
        height: processed.image.height,
        animated: processed.image.animated,
        updatedAt: Date.now(),
      });
      const posterKey = processed.poster ? avatarPosterKey(expectedAccountId) : undefined;
      if (processed.poster && posterKey) {
        await putAsset({
          key: posterKey,
          blob: processed.poster.blob,
          mime: processed.poster.mime,
          width: processed.poster.width,
          height: processed.poster.height,
          animated: false,
          updatedAt: Date.now(),
        });
      }
      updateCurrentProfile({ avatar: { kind: "upload", assetKey, ...(posterKey ? { posterKey } : {}) } }, expectedAccountId);
      if (!posterKey) await deleteAsset(avatarPosterKey(expectedAccountId));
      setNotice(processed.image.animated
        ? "Animated profile picture updated. The header uses a still preview."
        : "Profile picture updated.");
      setRevision((value) => value + 1);
    } catch (caught) {
      if (createdKey) {
        await deleteAsset(createdKey);
        await deleteAsset(avatarPosterKey(expectedAccountId));
      }
      setError(caught instanceof Error ? caught.message : "Could not use that image.");
    } finally {
      setAvatarBusy(false);
    }
  };

  const resetAvatar = () => {
    setNotice("");
    if (current) applyAvatar(createInitialAvatar(profileLabel(current), current.email));
  };

  const submitPasswordChange = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setMessageArea("password");
    setError("");
    setNotice("");
    setBusy(true);
    try {
      await changePassword(currentPassword, newPassword, confirmNewPassword);
      setCurrentPassword("");
      setNewPassword("");
      setConfirmNewPassword("");
      setNotice("Password updated.");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not change the password.");
    } finally {
      setBusy(false);
    }
  };

  const movePickerFocus = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    const offsets: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -2, ArrowDown: 2 };
    const offset = offsets[event.key];
    if (!offset) return;
    const tiles = Array.from(
      event.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)"),
    );
    const index = tiles.indexOf(document.activeElement as HTMLButtonElement);
    if (index < 0) return;
    event.preventDefault();
    tiles[(index + offset + tiles.length) % tiles.length]?.focus();
  };

  const submitDelete = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setMessageArea("delete");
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
      <section className="settings-page account-manage" aria-labelledby="account-title">
        <header className="settings-intro"><h1 id="account-title">Account data needs attention</h1></header>
        <p role="alert" className="notice state-error account-message">
          Account storage is damaged. The original data has not been replaced or deleted.
          Export the raw account record before attempting a repair.
        </p>
        <p className="account-gate-note">
          Repair preserves the damaged account record as a separate local backup, then creates a fresh guest index.
          Existing legacy and namespaced profile data is kept.
        </p>
        <div className="settings-actions account-repair-actions">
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
        {error && <p className="notice state-error account-message" role="alert">{error}</p>}
      </section>
    );
  }

  if (page === "profiles") {
    return (
      <section
        className={`profile-picker${backgroundUrl ? " has-background" : ""}`}
        aria-labelledby="account-title"
        style={backgroundUrl ? { backgroundImage: `url(${backgroundUrl})` } : undefined}
      >
        <div className="profile-picker-inner">
          <h1 id="account-title">{t("profiles.title")}</h1>
          <p className="profile-picker-subtitle">Choose a profile to continue.</p>
          <div className="profile-picker-grid" role="group" aria-label="Profiles" onKeyDown={movePickerFocus}>
            {profiles.map((profile) => {
              const isCurrent = profile.id === current?.id;
              return (
                <button
                  className="profile-tile"
                  type="button"
                  key={profile.id}
                  aria-label={`${profile.displayName} profile, ${isCurrent ? "current profile" : "password required"}`}
                  onClick={() => onNavigate(isCurrent ? "home" : "signin", isCurrent ? undefined : profile.id)}
                >
                  <span className="profile-tile-picture">
                    <ProfileAvatarImage avatar={profile.avatar} large initials={accountInitials(profile.displayName, profile.email)} />
                    {!isCurrent && <span className="profile-tile-lock" aria-hidden="true"><Icon name="lock" size={13} /></span>}
                  </span>
                  {/* Email stays out of the picker; it is shown only on sign-in and in account settings. */}
                  <span className="profile-tile-name">{profile.displayName}</span>
                </button>
              );
            })}
            <button
              className="profile-tile profile-tile-add"
              type="button"
              aria-label="Add profile"
              onClick={() => onNavigate("signup")}
              disabled={profiles.length >= MAX_LOCAL_ACCOUNTS}
            >
              <span className="profile-tile-picture"><span className="account-avatar account-avatar-large"><Icon name="plus" size={30} /></span></span>
              <span className="profile-tile-name">Add profile</span>
            </button>
          </div>
          {error && <p className="notice state-error account-message" role="alert">{error}</p>}
          <div className="account-links">
            {current?.kind === "account" && (
              <button className="settings-action" type="button" onClick={() => onNavigate("account")}>Account settings</button>
            )}
            <button className="settings-action" type="button" onClick={() => onNavigate("home")}>Back to app</button>
          </div>
        </div>
      </section>
    );
  }

  const messages = (
    <>
      {error && <p className="notice state-error account-message" role="alert">{error}</p>}
      {notice && <p className="notice state-success account-message" role="status">{notice}</p>}
    </>
  );

  if (page === "signup") {
    return (
      <section className="account-gate" aria-labelledby="account-title">
        <div className="account-gate-mark"><span className="account-gate-icon"><Icon name="person-add" size={30} /></span></div>
        <h1 id="account-title">Create an account</h1>
        <p className="account-gate-intro">Profiles stay on this device.</p>
        <form onSubmit={(event) => void submitSignUp(event)}>
          <div className="settings-card">
            <AccountField label="Display name" placeholder="Optional" autoComplete="nickname" maxLength={60} value={displayName} onChange={(event) => setDisplayName(event.target.value)} />
            <AccountField label="Email" type="email" autoComplete="email" maxLength={254} required value={email} onChange={(event) => setEmail(event.target.value)} />
            <AccountField label="Password" type="password" placeholder="At least 8 characters" autoComplete="new-password" minLength={8} maxLength={128} required value={password} onChange={(event) => setPassword(event.target.value)} />
            <AccountField label="Confirm password" type="password" autoComplete="new-password" minLength={8} maxLength={128} required value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} />
          </div>
          <p className="account-gate-note">A forgotten password can't be recovered.</p>
          {messages}
          <button className="primary account-submit" type="submit" disabled={busy}>{busy ? "Creating…" : "Create account"}</button>
        </form>
        <div className="account-links">
          <button className="settings-action" type="button" onClick={() => onNavigate("signin")}>Already have an account? Sign in</button>
          <button className="settings-action" type="button" onClick={() => onNavigate("home")}>Back to app</button>
        </div>
      </section>
    );
  }

  if (page === "signin") {
    return (
      <section className="account-gate" aria-labelledby="account-title">
        <div className="account-gate-mark">
          {selectedProfile
            ? <ProfileAvatarImage avatar={selectedProfile.avatar} large initials={accountInitials(selectedProfile.displayName, selectedProfile.email)} />
            : <span className="account-gate-icon"><Icon name="person" size={30} /></span>}
        </div>
        <h1 id="account-title">{selectedProfile ? `Sign in as ${selectedProfile.displayName}` : "Sign in"}</h1>
        <p className="account-gate-intro">{selectedProfile ? selectedProfile.email : "Profiles stay on this device."}</p>
        {!selectedProfile && signedOutProfiles.length > 0 && (
          <div className="account-saved">
            <h2>Saved accounts</h2>
            <div className="settings-card">
              {signedOutProfiles.map((profile) => (
                <button className="settings-row account-saved-row" type="button" key={profile.id} onClick={() => onNavigate("signin", profile.id)}>
                  <span className="account-identity">
                    <ProfileAvatarImage avatar={profile.avatar} initials={accountInitials(profile.displayName, profile.email)} />
                    <span className="account-identity-copy"><strong>{profile.displayName}</strong><small>{profile.email}</small></span>
                  </span>
                  <Icon name="chevron-right" size={16} />
                </button>
              ))}
            </div>
          </div>
        )}
        <form onSubmit={(event) => void submitSignIn(event)}>
          <div className="settings-card">
            {!selectedProfile && (
              <AccountField label="Email" type="email" autoComplete="username" maxLength={254} required value={email} onChange={(event) => setEmail(event.target.value)} />
            )}
            <AccountField key={selectedProfile?.id ?? "email"} label="Password" type="password" autoComplete="current-password" maxLength={128} required autoFocus={Boolean(selectedProfile)} value={password} onChange={(event) => setPassword(event.target.value)} />
          </div>
          {messages}
          <button className="primary account-submit" type="submit" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
        </form>
        <div className="account-links">
          {selectedProfile
            ? <button className="settings-action" type="button" onClick={() => onNavigate("profiles")}>Choose another profile</button>
            : <button className="settings-action" type="button" onClick={() => onNavigate("signup")}>Create a new account</button>}
          <button className="settings-action" type="button" onClick={() => onNavigate("home")}>Back to app</button>
        </div>
      </section>
    );
  }

  if (!current) return null;
  const messagesFor = (area: MessageArea) => (messageArea === area ? messages : null);

  return (
    <section className="settings-page account-manage" aria-labelledby="account-title">
      <header className="settings-intro"><h1 id="account-title">Account settings</h1></header>

      <section className="settings-section" aria-labelledby="account-profile-title">
        <div className="settings-section-heading">
          <div><h2 id="account-profile-title">Profile</h2><p>Profiles stay on this device.</p></div>
        </div>
        <div className="settings-card">
          <div className="settings-row account-identity-row">
            <div className="account-identity">
              <ProfileAvatarImage avatar={current.avatar} large initials={accountInitials(current.displayName, current.email)} />
              <div className="account-identity-copy"><strong>{profileLabel(current)}</strong><small>{current.kind === "guest" ? "Guest profile" : current.email}</small></div>
            </div>
            <div className="settings-actions">
              <button className="settings-action" type="button" onClick={() => onNavigate("profiles")}>{profiles.length > 0 ? "Switch profile" : "Create account"}</button>
              {current.kind === "account" && <button className="settings-action" type="button" onClick={() => {
                signOut();
                onNavigate(profiles.length > 0 ? "profiles" : "home");
              }}>Sign out</button>}
            </div>
          </div>
          <form className="settings-row account-row" onSubmit={saveProfile}>
            <label className="account-row-label" htmlFor="account-display-name">Display name</label>
            <span className="account-row-field">
              <input className="account-input" id="account-display-name" autoComplete="nickname" maxLength={60} value={displayName} onChange={(event) => setDisplayName(event.target.value)} />
              <button className="primary account-submit" type="submit">Save</button>
            </span>
          </form>
        </div>
        {messagesFor("profile")}
      </section>

      <section className="settings-section" aria-labelledby="account-picture-title">
        <div className="settings-section-heading"><h2 id="account-picture-title">Profile picture</h2></div>
        <div className="settings-card">
          <div className="settings-row account-pictures">
            <span className="account-row-label">Characters</span>
            <div className="avatar-choice-grid" role="group" aria-label="Bundled avatars">
              {BUNDLED_AVATARS.map((avatar) => (
                <button
                  key={avatar.id}
                  className="avatar-choice"
                  type="button"
                  aria-label={avatar.label}
                  aria-pressed={current.avatar.kind === "bundled" && current.avatar.id === avatar.id}
                  onClick={() => chooseBundledAvatar(avatar.id)}
                >
                  <ProfileAvatarImage avatar={{ kind: "bundled", id: avatar.id }} />
                </button>
              ))}
            </div>
          </div>
          {animePosters.length > 0 && (
            <div className="settings-row account-pictures">
              <span className="account-row-label">From your anime</span>
              <div className="avatar-choice-grid avatar-poster-grid" role="group" aria-label="Anime pictures">
                {animePosters.map((poster) => (
                  <button
                    key={poster.image}
                    className="avatar-choice avatar-poster-choice"
                    type="button"
                    aria-label={`Use a picture from ${poster.name}`}
                    title={poster.name}
                    disabled={avatarBusy}
                    onClick={() => void chooseAnimePoster(poster.image, poster.name)}
                  >
                    <Img src={poster.image} />
                  </button>
                ))}
              </div>
            </div>
          )}
          <div className="settings-row account-inline-row">
            <span className="account-row-label">Your own image</span>
            <FilePickButton accept="image/png,image/jpeg,image/webp,image/gif,image/avif,image/bmp" label="Upload image" disabled={avatarBusy} onChange={(event) => void onAvatarFile(event)} />
          </div>
          <div className="settings-row account-inline-row">
            <span className="account-row-label">Initials</span>
            <button className="settings-action" type="button" onClick={resetAvatar}>Use initials</button>
          </div>
        </div>
        {messagesFor("picture")}
      </section>

      {current.kind === "account" && (
        <section className="settings-section" aria-labelledby="account-password-title">
          <div className="settings-section-heading">
            <div><h2 id="account-password-title">Password</h2><p>A forgotten password can't be recovered.</p></div>
          </div>
          <form className="settings-card" onSubmit={(event) => void submitPasswordChange(event)}>
            <AccountField label="Current password" type="password" autoComplete="current-password" maxLength={128} required value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} />
            <AccountField label="New password" type="password" placeholder="At least 8 characters" autoComplete="new-password" minLength={8} maxLength={128} required value={newPassword} onChange={(event) => setNewPassword(event.target.value)} />
            <AccountField label="Confirm new password" type="password" autoComplete="new-password" minLength={8} maxLength={128} required value={confirmNewPassword} onChange={(event) => setConfirmNewPassword(event.target.value)} />
            <div className="settings-row account-row-end">
              <button className="settings-action" type="submit" disabled={busy}>Update password</button>
            </div>
          </form>
          {messagesFor("password")}
        </section>
      )}

      {current.kind === "account" && (
        <section className="settings-section" aria-labelledby="account-delete-title">
          <div className="settings-section-heading">
            <div><h2 id="account-delete-title">Delete account</h2><p>Permanently removes this account and all its data from this device. Backup files are kept.</p></div>
          </div>
          <form className="settings-card" onSubmit={(event) => void submitDelete(event)}>
            <AccountField label="Current password" type="password" autoComplete="current-password" maxLength={128} required value={deletePassword} onChange={(event) => setDeletePassword(event.target.value)} />
            <div className="settings-row account-row">
              <label className="account-confirm">
                <input type="checkbox" checked={deleteConfirmed} onChange={(event) => setDeleteConfirmed(event.target.checked)} />
                <span>I understand this deletion cannot be undone.</span>
              </label>
              <button className="settings-action account-delete-button" type="submit" disabled={busy || !deletePassword || !deleteConfirmed}>Delete account and its data</button>
            </div>
          </form>
          {messagesFor("delete")}
        </section>
      )}
    </section>
  );
}
