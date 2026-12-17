import { useEffect, useMemo, useState, type ChangeEvent, type FormEvent, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { Icon } from "../ui/Icon";
import { AccountCheck, AccountField } from "../components/account/AccountField";
import { GoogleSignUp, GoogleSyncSection } from "../components/account/GoogleSync";
import { describeGuestData, useGuestData } from "../components/account/guest-data";
import { RecoveryCode } from "../components/account/RecoveryCode";
import { setRecoveryStep, useRecoveryStep } from "../components/account/recovery-step";
import { AccountIdentity, profileLabel, ProfileAvatarImage } from "../components/ProfileAvatar";
import {
  accountInitials,
  createAccount,
  changePassword,
  createInitialAvatar,
  createRecoveryCode,
  deleteCurrentAccount,
  deleteForgottenAccount,
  getAccountsStatus,
  isAccountRemembered,
  removePassword,
  resetPassword,
  setStaySignedIn,
  signIn,
  signInToAccount,
  signOut,
  subscribeAccounts,
  updateCurrentProfile,
  repairCorruptAccounts,
  MAX_LOCAL_ACCOUNTS,
  type LocalAccount,
  type ProfileAvatar,
} from "../lib/accounts";
import {
  avatarAssetKey,
  avatarPosterKey,
  deleteAsset,
  deleteAvatarAssets,
  putAsset,
} from "../lib/avatar-assets";
import { processAvatarFile } from "../lib/avatar-image";
import { avatarPosterChoices, posterDataUrlToFile } from "../lib/avatar-posters";
import { readProgress } from "../lib/api";
import { readPersonalLibrary } from "../lib/personal-library";
import { moveGuestData } from "../lib/profile-data";
import { Img, loadPosterDataUrl } from "../components/Img";
import { usePickerBackground } from "../lib/use-picker-background";
import { Button } from "../ui/Button";
import { ImagePickButton } from "../ui/FilePickButton";
import { SettingsSection, SwitchRow } from "../ui/Settings";
import { t } from "../lib/i18n";
import { errorText } from "../lib/text";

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
  anchor.download = "kurogane-accounts-repair.json";
  anchor.click();
  URL.revokeObjectURL(url);
}

/** Which group of Account settings the last message belongs to. */
type MessageArea = "profile" | "guest" | "picture" | "password" | "recovery" | "delete";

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
  const [staySignedIn, setStaySignedInChoice] = useState(false);
  const [forgot, setForgot] = useState(false);
  const [typedCode, setTypedCode] = useState("");
  const [typedName, setTypedName] = useState("");
  const [codePassword, setCodePassword] = useState("");
  const recoveryStep = useRecoveryStep();
  const guestData = useGuestData();
  /** Null until it is chosen: a first profile takes the guest's data, a later one may be someone else's. */
  const [takeGuest, setTakeGuest] = useState<boolean | null>(null);
  const [confirmingMove, setConfirmingMove] = useState(false);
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
  const backgroundUrl = usePickerBackground(revision);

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
    setEmail((page === "account" ? current : selectedProfile)?.email ?? "");
    setPassword("");
    setConfirmPassword("");
    clearPasswordFields();
    setCodePassword("");
    setDeletePassword("");
    setDeleteConfirmed(false);
    setStaySignedInChoice(false);
    setForgot(false);
    setTypedCode("");
    setTypedName("");
    setTakeGuest(null);
    setConfirmingMove(false);
    clearMessages();
  }, [page, current?.id, selectedProfile?.id]);

  const clearPasswordFields = () => {
    setCurrentPassword("");
    setNewPassword("");
    setConfirmNewPassword("");
  };
  const clearMessages = () => {
    setError("");
    setNotice("");
  };
  /** Does one thing for the user, and says under `area` why it failed. */
  const attempt = async (area: MessageArea, fallback: string, work: () => Promise<void> | void) => {
    setMessageArea(area);
    clearMessages();
    setBusy(true);
    try {
      await work();
    } catch (caught) {
      setError(errorText(caught, fallback));
    } finally {
      setBusy(false);
    }
  };

  const takeGuestData = takeGuest ?? profiles.length === 0;

  const submitSignUp = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const moving = guestData !== null && takeGuestData;
    await attempt("profile", "Could not create the account.", async () => {
      setRecoveryStep("working");
      try {
        const { id } = await createAccount({ displayName, email, password, confirmPassword, staySignedIn });
        // The profile exists from here on. Both of these can be done again in Account settings.
        const moved = !moving || await moveGuestData().then(() => true, () => false);
        const code = password ? await createRecoveryCode(password).catch(() => null) : null;
        const next = moved ? "home" : "account";
        if (code) {
          setRecoveryStep({ accountId: id, code, next });
          return;
        }
        onNavigate(next);
        setRecoveryStep(null);
      } catch (caught) {
        setRecoveryStep(null);
        throw caught;
      }
    });
  };

  const submitSignIn = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    await attempt("profile", "Email or password is incorrect.", async () => {
      if (accountId) await signInToAccount(accountId, password, staySignedIn);
      else await signIn(email, password, staySignedIn);
      setPassword("");
      onNavigate("home");
    });
  };

  /** Goes to a profile, through its password if it has one. */
  const chooseProfile = (profile: LocalAccount) => {
    if (profile.id === current?.id) onNavigate("home");
    else if (profile.kind === "guest") {
      signOut();
      onNavigate("home");
    } else if (profile.password) onNavigate("signin", profile.id);
    else void attempt("profile", "Could not open this profile.", async () => {
      await signInToAccount(profile.id);
      onNavigate("home");
    });
  };

  const submitReset = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    await attempt("recovery", "Could not set the new password.", async () => {
      if (!selectedProfile) return;
      setRecoveryStep("working");
      try {
        const code = await resetPassword(selectedProfile.id, typedCode, newPassword, confirmNewPassword);
        setRecoveryStep({ accountId: selectedProfile.id, code, next: "home" });
      } catch (caught) {
        setRecoveryStep(null);
        throw caught;
      }
    });
  };

  const submitForgottenDelete = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    await attempt("delete", "Could not delete this profile.", async () => {
      if (!selectedProfile) return;
      await deleteForgottenAccount(selectedProfile.id, typedName, deleteConfirmed);
      onNavigate("profiles");
    });
  };

  const submitRecoveryCode = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    await attempt("recovery", "Could not create a recovery code.", async () => {
      const code = await createRecoveryCode(codePassword);
      if (current) setRecoveryStep({ accountId: current.id, code });
      setCodePassword("");
    });
  };

  const moveGuest = () => attempt("guest", "Could not move everything. What is left is still in Guest.", async () => {
    setConfirmingMove(false);
    await moveGuestData();
    setNotice("Guest's data is now in this profile.");
  });

  const saveProfile = (event: FormEvent<HTMLFormElement>, changes: { displayName: string } | { email: string }, done: string) => {
    event.preventDefault();
    void attempt("profile", "Could not update the profile.", () => {
      updateCurrentProfile(changes, current?.id);
      setNotice(done);
    });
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
      setError(errorText(caught, "Could not update the profile picture."));
    }
  };

  const onAvatarFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file) await applyAvatarFile(file);
  };

  const chooseAnimePoster = async (image: string, name: string) => {
    if (!current) return;
    setMessageArea("picture");
    clearMessages();
    setAvatarBusy(true);
    try {
      const file = await posterDataUrlToFile(await loadPosterDataUrl(image), name);
      await applyAvatarFile(file);
    } catch (caught) {
      setError(errorText(caught, "Could not use that picture."));
      setAvatarBusy(false);
    }
  };

  const applyAvatarFile = async (file: File) => {
    if (!current) return;
    setMessageArea("picture");
    clearMessages();
    setAvatarBusy(true);
    const expectedAccountId = current.id;
    let createdKey: string | null = null;
    try {
      const processed = await processAvatarFile(file);
      const assetKey = avatarAssetKey(expectedAccountId);
      createdKey = assetKey;
      await putAsset({
        ...processed.image,
        key: assetKey,
        updatedAt: Date.now(),
      });
      const posterKey = processed.poster ? avatarPosterKey(expectedAccountId) : undefined;
      if (processed.poster && posterKey) {
        await putAsset({
          ...processed.poster,
          key: posterKey,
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
      setError(errorText(caught, "Could not use that image."));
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
    await attempt("password", "Could not change the password.", async () => {
      const first = !current?.password;
      await changePassword(currentPassword, newPassword, confirmNewPassword);
      const code = first ? await createRecoveryCode(newPassword).catch(() => null) : null;
      clearPasswordFields();
      setNotice(first ? "Password set." : "Password updated.");
      if (code && current) setRecoveryStep({ accountId: current.id, code });
    });
  };

  const dropPassword = () => attempt("password", "Could not remove the password.", async () => {
    await removePassword(currentPassword);
    clearPasswordFields();
    setNotice("Password removed.");
  });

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
    await attempt("delete", "Could not delete this account.", async () => {
      await deleteCurrentAccount(deletePassword, deleteConfirmed);
      setDeletePassword("");
      setDeleteConfirmed(false);
      onNavigate("home");
    });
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
          <Button disabled={status.rawData === null} onClick={() => downloadCorruptData(status.rawData)}>
            Export account data
          </Button>
          <Button onClick={() => {
            setError("");
            try {
              repairCorruptAccounts();
              onNavigate("home");
            } catch (caught) {
              setError(errorText(caught, "Could not repair account data."));
            }
          }}>
            Preserve data and repair
          </Button>
          <Button onClick={() => onNavigate("home")}>Back to app</Button>
        </div>
        {error && <p className="notice state-error account-message" role="alert">{error}</p>}
      </section>
    );
  }

  // The form that is being worked on says so itself; this is the page built again after it.
  if (recoveryStep === "working" && !busy) {
    return <section className="account-gate" aria-busy="true"><p className="account-gate-intro" role="status">One moment…</p></section>;
  }
  if (recoveryStep && recoveryStep !== "working" && recoveryStep.accountId === current?.id) {
    return <RecoveryCode code={recoveryStep.code} onDone={() => {
      setRecoveryStep(null);
      if (recoveryStep.next) onNavigate(recoveryStep.next);
    }} />;
  }

  if (page === "profiles") {
    const guest = status.accounts.filter((account) => account.kind === "guest");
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
            {[...profiles, ...guest].map((profile) => {
              const isCurrent = profile.id === current?.id;
              return (
                <button
                  className="profile-tile"
                  type="button"
                  key={profile.id}
                  aria-label={`${profile.displayName} profile, ${isCurrent ? "current profile" : profile.password ? "password required" : "no password"}`}
                  disabled={busy}
                  onClick={() => chooseProfile(profile)}
                >
                  <span className="profile-tile-picture">
                    <ProfileAvatarImage avatar={profile.avatar} large initials={accountInitials(profile.displayName, profile.email)} />
                    {!isCurrent && profile.password && <span className="profile-tile-lock" aria-hidden="true"><Icon name="lock" size={13} /></span>}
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
          {/* For a guest, the Guest picture is the way back. */}
          {current?.kind === "account" && (
            <div className="account-links">
              <Button onClick={() => onNavigate("account")}>Account settings</Button>
              <Button onClick={() => onNavigate("home")}>Back to app</Button>
            </div>
          )}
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
            <AccountField label="Display name" autoComplete="nickname" maxLength={60} required={!email.trim()} value={displayName} onChange={(event) => setDisplayName(event.target.value)} />
            <AccountField label="Email" type="email" placeholder="Optional" autoComplete="email" maxLength={254} value={email} onChange={(event) => setEmail(event.target.value)} />
            <AccountField label="Password" type="password" placeholder="Optional, 8 or more characters" autoComplete="new-password" minLength={8} maxLength={128} value={password} onChange={(event) => setPassword(event.target.value)} />
            {password !== "" && (
              <>
                <AccountField label="Confirm password" type="password" autoComplete="new-password" minLength={8} maxLength={128} required value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} />
                <div className="settings-row"><AccountCheck label="Stay signed in on this device" checked={staySignedIn} onChange={setStaySignedInChoice} /></div>
              </>
            )}
            {guestData && (
              <div className="settings-row">
                <div className="account-move">
                  <AccountCheck label="Move Guest's data into this profile" checked={takeGuestData} onChange={setTakeGuest} />
                  <small>{describeGuestData(guestData)}. Guest will be empty afterwards.</small>
                </div>
              </div>
            )}
          </div>
          <p className="account-gate-note">{password ? "You get a recovery code next, in case you forget the password." : "Without a password, anyone using this device can open the profile."}</p>
          {messages}
          <Button variant="primary" type="submit" className="account-submit" disabled={busy}>{busy ? "Creating…" : "Create account"}</Button>
        </form>
        <GoogleSignUp onDone={() => onNavigate("account")} />
        <div className="account-links">
          <Button onClick={() => onNavigate("signin")}>Already have an account? Sign in</Button>
          <Button onClick={() => onNavigate("home")}>Back to app</Button>
        </div>
      </section>
    );
  }

  if (page === "signin" && forgot && selectedProfile) {
    return (
      <section className="account-gate" aria-labelledby="account-title">
        <div className="account-gate-mark">
          <ProfileAvatarImage avatar={selectedProfile.avatar} large initials={accountInitials(selectedProfile.displayName, selectedProfile.email)} />
        </div>
        <h1 id="account-title">Forgot the password?</h1>
        <p className="account-gate-intro">{selectedProfile.recovery
          ? `Use the recovery code you saved for ${selectedProfile.displayName}.`
          : `${selectedProfile.displayName} has no recovery code, so its password can't be changed. You can only delete the profile.`}</p>
        {selectedProfile.recovery && (
          <form onSubmit={(event) => void submitReset(event)}>
            <div className="settings-card">
              <AccountField label="Recovery code" placeholder="XXXXX-XXXXX-XXXXX-XXXXX" autoComplete="one-time-code" autoCapitalize="characters" spellCheck={false} maxLength={40} required autoFocus value={typedCode} onChange={(event) => setTypedCode(event.target.value)} />
              <AccountField label="New password" type="password" placeholder="At least 8 characters" autoComplete="new-password" minLength={8} maxLength={128} required value={newPassword} onChange={(event) => setNewPassword(event.target.value)} />
              <AccountField label="Confirm password" type="password" autoComplete="new-password" minLength={8} maxLength={128} required value={confirmNewPassword} onChange={(event) => setConfirmNewPassword(event.target.value)} />
            </div>
            {messageArea === "recovery" && messages}
            <Button variant="primary" type="submit" className="account-submit" disabled={busy}>{busy ? "Checking…" : "Set new password"}</Button>
          </form>
        )}
        <form className="account-forgotten-delete" onSubmit={(event) => void submitForgottenDelete(event)}>
          <h2>Delete this profile</h2>
          <p className="account-gate-note">Its history, lists and downloads on this device are deleted with it. Type {selectedProfile.displayName} to confirm.</p>
          <div className="settings-card">
            <AccountField label="Profile name" autoComplete="off" spellCheck={false} maxLength={60} required value={typedName} onChange={(event) => setTypedName(event.target.value)} />
            <div className="settings-row"><AccountCheck label="I understand this deletion cannot be undone." checked={deleteConfirmed} onChange={setDeleteConfirmed} /></div>
            <div className="settings-row account-row-end">
              <Button type="submit" className="account-delete-button" disabled={busy || !deleteConfirmed || typedName.trim() !== selectedProfile.displayName}>Delete profile and its data</Button>
            </div>
          </div>
          {messageArea === "delete" && messages}
        </form>
        <div className="account-links">
          <Button onClick={() => { clearMessages(); setForgot(false); }}>Back to sign in</Button>
        </div>
      </section>
    );
  }

  if (page === "signin") {
    const opensByItself = selectedProfile !== undefined && !selectedProfile.password;
    return (
      <section className="account-gate" aria-labelledby="account-title">
        <div className="account-gate-mark">
          {selectedProfile
            ? <ProfileAvatarImage avatar={selectedProfile.avatar} large initials={accountInitials(selectedProfile.displayName, selectedProfile.email)} />
            : <span className="account-gate-icon"><Icon name="person" size={30} /></span>}
        </div>
        <h1 id="account-title">{selectedProfile ? `Sign in as ${selectedProfile.displayName}` : "Sign in"}</h1>
        <p className="account-gate-intro">{selectedProfile?.email || "Profiles stay on this device."}</p>
        {!selectedProfile && signedOutProfiles.length > 0 && (
          <div className="account-saved">
            <h2>Saved accounts</h2>
            <div className="settings-card">
              {signedOutProfiles.map((profile) => (
                <button className="settings-row account-saved-row" type="button" key={profile.id} disabled={busy} onClick={() => chooseProfile(profile)}>
                  <AccountIdentity account={profile} />
                  <Icon name="chevron-right" size={16} />
                </button>
              ))}
            </div>
          </div>
        )}
        <form onSubmit={(event) => void submitSignIn(event)}>
          {!opensByItself && <div className="settings-card">
            {!selectedProfile && (
              <AccountField label="Email" type="email" autoComplete="username" maxLength={254} required value={email} onChange={(event) => setEmail(event.target.value)} />
            )}
            <AccountField key={selectedProfile?.id ?? "email"} label="Password" type="password" autoComplete="current-password" maxLength={128} required autoFocus={Boolean(selectedProfile)} value={password} onChange={(event) => setPassword(event.target.value)} />
            <div className="settings-row"><AccountCheck label="Stay signed in on this device" checked={staySignedIn} onChange={setStaySignedInChoice} /></div>
          </div>}
          {messages}
          <Button variant="primary" type="submit" className="account-submit" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</Button>
        </form>
        <div className="account-links">
          {selectedProfile?.password && <Button onClick={() => { clearMessages(); setForgot(true); }}>Forgot password?</Button>}
          {selectedProfile
            ? <Button onClick={() => onNavigate("profiles")}>Choose another profile</Button>
            : <Button onClick={() => onNavigate("signup")}>Create a new account</Button>}
          <Button onClick={() => onNavigate("home")}>Back to app</Button>
        </div>
      </section>
    );
  }

  if (!current) return null;
  const messagesFor = (area: MessageArea) => (messageArea === area ? messages : null);

  return (
    <section className="settings-page account-manage" aria-labelledby="account-title">
      <header className="settings-intro"><h1 id="account-title">Account settings</h1></header>

      <SettingsSection id="account-profile-title" title="Profile" note="Profiles stay on this device.">
        <div className="settings-card">
          <div className="settings-row account-identity-row">
            <AccountIdentity account={current} large />
            <div className="settings-actions">
              <Button onClick={() => onNavigate("profiles")}>{profiles.length > 0 ? "Switch profile" : "Create account"}</Button>
              {current.kind === "account" && <Button onClick={() => {
                signOut();
                onNavigate(profiles.length > 0 ? "profiles" : "home");
              }}>Sign out</Button>}
            </div>
          </div>
          <form className="settings-row account-row" onSubmit={(event) => saveProfile(event, { displayName }, "Profile updated.")}>
            <label className="account-row-label" htmlFor="account-display-name">Display name</label>
            <span className="account-row-field">
              <input className="account-input" id="account-display-name" autoComplete="nickname" maxLength={60} value={displayName} onChange={(event) => setDisplayName(event.target.value)} />
              <Button variant="primary" type="submit" className="account-submit">Save</Button>
            </span>
          </form>
          {current.kind === "account" && (
            <form className="settings-row account-row" onSubmit={(event) => saveProfile(event, { email }, email.trim() ? "Email updated." : "Email removed.")}>
              <label className="account-row-label" htmlFor="account-email">Email</label>
              <span className="account-row-field">
                <input className="account-input" id="account-email" type="email" placeholder="Optional" autoComplete="email" maxLength={254} value={email} onChange={(event) => setEmail(event.target.value)} />
                <Button variant="primary" type="submit" className="account-submit" aria-label="Save email">Save</Button>
              </span>
            </form>
          )}
        </div>
        {messagesFor("profile")}
      </SettingsSection>

      {current.kind === "account" && (guestData || (messageArea === "guest" && (error || notice))) && (
        <SettingsSection id="account-guest-title" title="Data in Guest">
          {guestData && (
            <div className="settings-card">
              <div className="settings-row account-inline-row">
                <div className="settings-row-copy">
                  <h3>Move it into this profile</h3>
                  <p>{describeGuestData(guestData)}. {confirmingMove ? "It joins what this profile has, and can't be separated again." : "Guest will be empty afterwards."}</p>
                </div>
                <div className="settings-actions">
                  {confirmingMove && <Button onClick={() => setConfirmingMove(false)}>Cancel</Button>}
                  <Button disabled={busy} onClick={() => confirmingMove ? void moveGuest() : setConfirmingMove(true)}>{confirmingMove ? "Move it" : "Move…"}</Button>
                </div>
              </div>
            </div>
          )}
          {messagesFor("guest")}
        </SettingsSection>
      )}

      {current.kind === "account" && <GoogleSyncSection key={current.id} />}

      <SettingsSection id="account-picture-title" title="Profile picture">
        <div className="settings-card">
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
            <ImagePickButton label="Upload image" disabled={avatarBusy} onChange={(event) => void onAvatarFile(event)} />
          </div>
          <div className="settings-row account-inline-row">
            <span className="account-row-label">Initials</span>
            <Button onClick={resetAvatar}>Use initials</Button>
          </div>
        </div>
        {messagesFor("picture")}
      </SettingsSection>

      {current.kind === "account" && (
        <SettingsSection id="account-password-title" title="Password" note={current.password ? undefined : "This profile has no password, so anyone using this device can open it."}>
          <form className="settings-card" onSubmit={(event) => void submitPasswordChange(event)}>
            {current.password && (
              <>
                <SwitchRow title="Stay signed in" description="Opens this profile without its password when the app starts on this device." on={isAccountRemembered(current.id)} onToggle={() => setStaySignedIn(!isAccountRemembered(current.id))} />
                <AccountField label="Current password" type="password" autoComplete="current-password" maxLength={128} required value={currentPassword} onChange={(event) => setCurrentPassword(event.target.value)} />
              </>
            )}
            <AccountField label="New password" type="password" placeholder="At least 8 characters" autoComplete="new-password" minLength={8} maxLength={128} required value={newPassword} onChange={(event) => setNewPassword(event.target.value)} />
            <AccountField label="Confirm new password" type="password" autoComplete="new-password" minLength={8} maxLength={128} required value={confirmNewPassword} onChange={(event) => setConfirmNewPassword(event.target.value)} />
            <div className="settings-row account-row-end">
              <div className="settings-actions">
                {current.password && <Button disabled={busy || !currentPassword} onClick={() => void dropPassword()}>Remove password</Button>}
                <Button type="submit" disabled={busy}>{current.password ? "Update password" : "Set password"}</Button>
              </div>
            </div>
          </form>
          {messagesFor("password")}
        </SettingsSection>
      )}

      {current.password && (
        <SettingsSection id="account-recovery-title" title="Recovery code" note={current.recovery
          ? "You have a code that sets a new password if you forget this one. A new code replaces it."
          : "Without a code, a forgotten password can't be changed."}>
          <form className="settings-card" onSubmit={(event) => void submitRecoveryCode(event)}>
            <AccountField label="Current password" type="password" autoComplete="current-password" maxLength={128} required value={codePassword} onChange={(event) => setCodePassword(event.target.value)} />
            <div className="settings-row account-row-end">
              <Button type="submit" disabled={busy}>{current.recovery ? "Replace code" : "Create code"}</Button>
            </div>
          </form>
          {messagesFor("recovery")}
        </SettingsSection>
      )}

      {current.kind === "account" && (
        <SettingsSection id="account-delete-title" title="Delete account" note="Permanently removes this account and all its data from this device. Backup files are kept.">
          <form className="settings-card" onSubmit={(event) => void submitDelete(event)}>
            {current.password && <AccountField label="Current password" type="password" autoComplete="current-password" maxLength={128} required value={deletePassword} onChange={(event) => setDeletePassword(event.target.value)} />}
            <div className="settings-row account-row">
              <AccountCheck label="I understand this deletion cannot be undone." checked={deleteConfirmed} onChange={setDeleteConfirmed} />
              <Button type="submit" className="account-delete-button" disabled={busy || (current.password !== null && !deletePassword) || !deleteConfirmed}>Delete account and its data</Button>
            </div>
          </form>
          {messagesFor("delete")}
        </SettingsSection>
      )}
    </section>
  );
}
