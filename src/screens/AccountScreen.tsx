import { useEffect, useMemo, useState, type ChangeEvent, type FormEvent, type KeyboardEvent as ReactKeyboardEvent } from "react";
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
  resetPickerBackground,
  setPickerBackground,
} from "../lib/avatar-assets";
import { processAvatarFile, processPickerBackgroundFile } from "../lib/avatar-image";
import { BUNDLED_AVATARS } from "../lib/avatars";
import { avatarPosterChoices, posterDataUrlToFile } from "../lib/avatar-posters";
import { readProgress } from "../lib/api";
import { readPersonalLibrary } from "../lib/personal-library";
import { Img, loadPosterDataUrl } from "../components/Img";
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
    if (selectedProfile) {
      setEmail(selectedProfile.email);
      return;
    }
    if (current) {
      setDisplayName(current.kind === "guest" ? "" : current.displayName);
      setEmail(current.email);
    }
  }, [current?.id, selectedProfile?.id]);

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

  const applyAvatar = (avatar: ProfileAvatar) => {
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

  const onBackgroundFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setError("");
    setNotice("");
    try {
      const processed = await processPickerBackgroundFile(file);
      await setPickerBackground(
        {
          blob: processed.image.blob,
          mime: processed.image.mime,
          width: processed.image.width,
          height: processed.image.height,
          animated: processed.image.animated,
          updatedAt: Date.now(),
        },
        processed.poster && {
          blob: processed.poster.blob,
          mime: processed.poster.mime,
          width: processed.poster.width,
          height: processed.poster.height,
          animated: false,
          updatedAt: Date.now(),
        },
      );
      setNotice("Profile picker background updated.");
      setRevision((value) => value + 1);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not use that background.");
    }
  };

  const clearBackground = async () => {
    setError("");
    setNotice("");
    try {
      await resetPickerBackground();
      setNotice("Profile picker background reset.");
      setRevision((value) => value + 1);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not reset the background.");
    }
  };

  const submitPasswordChange = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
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
        <p role="alert" className="notice account-error">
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
        {error && <p className="notice account-error" role="alert">{error}</p>}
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
                  <ProfileAvatarImage avatar={profile.avatar} large initials={accountInitials(profile.displayName, profile.email)} />
                  <span className="profile-tile-name">{profile.displayName}</span>
                  {/* Email stays out of the picker; it is shown only on sign-in and in account settings. */}
                  {!isCurrent && <span className="profile-tile-lock" aria-label="Password required"><Icon name="lock" size={13} /></span>}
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
              <span className="account-avatar account-avatar-large"><Icon name="plus" size={26} /></span>
              <span className="profile-tile-name">Add profile</span>
            </button>
          </div>
          {error && <p className="notice account-error" role="alert" aria-live="polite">{error}</p>}
          <div className="profile-picker-footer">
            {current?.kind === "account" && (
              <button className="account-text-button" type="button" onClick={() => onNavigate("account")}>Account settings</button>
            )}
            <button className="account-text-button" type="button" onClick={() => onNavigate("home")}>Back to app</button>
          </div>
        </div>
      </section>
    );
  }

  return (
    <section className="account-page" aria-labelledby="account-title">
      <p className="settings-eyebrow">Local profiles</p>
      <h1 id="account-title">
        {page === "signup" ? "Create an account" :
          page === "signin" ? (selectedProfile ? `Sign in as ${selectedProfile.displayName}` : "Sign in") :
            "Account settings"}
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
          {selectedProfile && (
            <div className="account-card">
              <div className="account-current">
                <ProfileAvatarImage avatar={selectedProfile.avatar} large initials={accountInitials(selectedProfile.displayName, selectedProfile.email)} />
                <div><strong>{selectedProfile.displayName}</strong><small>{selectedProfile.email}</small></div>
              </div>
            </div>
          )}
          {!selectedProfile && signedOutProfiles.length > 0 && (
            <div className="account-card account-profile-list">
              <h2>Saved accounts on this device</h2>
              {signedOutProfiles.map((profile) => (
                <button className="account-profile-choice" type="button" key={profile.id} onClick={() => onNavigate("signin", profile.id)}>
                  <ProfileAvatarImage avatar={profile.avatar} initials={accountInitials(profile.displayName, profile.email)} />
                  <span><strong>{profile.displayName}</strong><small>{profile.email}</small></span>
                </button>
              ))}
            </div>
          )}
          <form className="account-card" onSubmit={(event) => void submitSignIn(event)}>
            {!selectedProfile && (
              <label className="account-field">
                <span>Email</span>
                <input type="email" autoComplete="username" maxLength={254} required value={email} onChange={(event) => setEmail(event.target.value)} />
              </label>
            )}
            <label className="account-field">
              <span>Password</span>
              <input type="password" autoComplete="current-password" maxLength={128} required autoFocus={Boolean(selectedProfile)} value={password} onChange={(event) => setPassword(event.target.value)} />
            </label>
            <button className="primary" type="submit" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
            {selectedProfile ? (
              <button className="account-text-button" type="button" onClick={() => onNavigate("profiles")}>Choose another profile</button>
            ) : (
              <>
                <p className="account-local-note">Forgot your password? There is no recovery service for local accounts.</p>
                <button className="account-text-button" type="button" onClick={() => onNavigate("signup")}>Create a new account</button>
              </>
            )}
          </form>
        </div>
      )}

      {page === "account" && current && (
        <div className="account-layout">
          <div className="account-card">
            <div className="account-current">
              <ProfileAvatarImage avatar={current.avatar} large initials={accountInitials(current.displayName, current.email)} />
              <div><strong>{profileLabel(current)}</strong><small>{current.kind === "guest" ? "Guest profile" : current.email}</small></div>
            </div>
            <label className="account-field">
              <span>Display name</span>
              <input maxLength={60} value={displayName} onChange={(event) => setDisplayName(event.target.value)} />
            </label>
            <div className="account-field">
              <span>Profile picture <small>Choose a bundled avatar or upload an image up to 20 MB</small></span>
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
              {animePosters.length > 0 && (
                <div className="account-field">
                  <span>Anime pictures <small>From the titles you watched and saved</small></span>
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
              <label className="account-field">
                <span>Upload image <small>JPEG, PNG, WebP, GIF, AVIF or BMP</small></span>
                <input type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/avif,image/bmp" disabled={avatarBusy} onChange={(event) => void onAvatarFile(event)} />
              </label>
              <button className="account-text-button" type="button" onClick={resetAvatar}>Reset to initials</button>
            </div>
            <div className="account-actions">
              <button className="settings-action" type="button" onClick={saveProfile}>Save profile</button>
              {current.kind === "account" && <button className="settings-action" type="button" onClick={() => {
                signOut();
                onNavigate(profiles.length > 0 ? "profiles" : "home");
              }}>Sign out</button>}
            </div>
            <p className="account-local-note">Local authentication is a user-interface gate, not encryption at rest. Profile data in localStorage is not encrypted.</p>
          </div>
          {current.kind === "account" && (
            <form className="account-card" onSubmit={(event) => void submitPasswordChange(event)}>
              <h2>Change password</h2>
              <label className="account-field">
                <span>Current password</span>
                <input type="password" autoComplete="current-password" maxLength={128} required value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} />
              </label>
              <label className="account-field">
                <span>New password</span>
                <input type="password" autoComplete="new-password" minLength={8} maxLength={128} required value={newPassword} onChange={(event) => setNewPassword(event.target.value)} />
              </label>
              <label className="account-field">
                <span>Confirm new password</span>
                <input type="password" autoComplete="new-password" minLength={8} maxLength={128} required value={confirmNewPassword} onChange={(event) => setConfirmNewPassword(event.target.value)} />
              </label>
              <button className="settings-action" type="submit" disabled={busy}>Update password</button>
            </form>
          )}
          <div className="account-card">
            <h2>Profile picker background</h2>
            <p className="account-local-note">
              This wallpaper is shared by every profile on this device and stored in local image storage.
              JPEG, PNG, WebP, GIF (animated included), AVIF or BMP up to 20 MB. A scrim keeps profile names readable.
            </p>
            <label className="account-field">
              <span>Background image</span>
              <input type="file" accept="image/png,image/jpeg,image/webp,image/gif,image/avif,image/bmp" onChange={(event) => void onBackgroundFile(event)} />
            </label>
            {backgroundUrl && (
              <button className="account-text-button" type="button" onClick={() => void clearBackground()}>Remove background</button>
            )}
          </div>
          {current.kind === "account" && (
            <form className="account-card account-danger" onSubmit={(event) => void submitDelete(event)}>
              <h2>Delete account permanently</h2>
              <p>This permanently removes this account, password, progress, library, playback preferences, tracks, volume and profile assets from this device. Existing backup files are not deleted.</p>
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

      {error && <p className="notice account-error" role="alert" aria-live="polite">{error}</p>}
      {notice && <p className="notice state-success account-notice" role="status" aria-live="polite">{notice}</p>}
      <div className="account-footer-links">
        <button className="account-text-button" type="button" onClick={() => onNavigate("profiles")}>Switch profile</button>
        {page !== "account" && current?.kind === "account" && <button className="account-text-button" type="button" onClick={() => onNavigate("account")}>Account settings</button>}
        <button className="account-text-button" type="button" onClick={() => onNavigate("home")}>Back to app</button>
      </div>
    </section>
  );
}
