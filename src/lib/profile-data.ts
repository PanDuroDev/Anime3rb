import {
  announceAccountChange,
  getAccountStorage,
  getCurrentAccountId,
  GUEST_ACCOUNT_ID,
  guestPlaybackServerKeys,
  PINNED_CLIPS_KEY,
  takeFromGuest,
} from "./accounts";
import { PROGRESS_STORAGE_KEY, readProgress } from "./api";
import { mergeBackups, type BackupData } from "./backup";
import { readPins } from "./keyboard-clipboard";
import { readAllTrackPreferences } from "./media-tracks";
import { LIKED_KEY, mergeSavedMusic, readSavedMusic, RECENT_KEY, RECENT_LIMIT } from "./music-library";
import { PERSONAL_LIBRARY_STORAGE_KEY, PERSONAL_LIBRARY_VERSION, readPersonalLibrary } from "./personal-library";
import { PREFERENCES_STORAGE_KEY, readPreferences } from "./preferences";
import { countDownloads, moveDownloads } from "./profile-downloads";
import { PROGRESS_STORAGE_VERSION } from "./progress-store";

const VOLUME_KEY = "a3:volume";
const TRACKS_KEY = "a3:track-preferences";

function readVolume(accountId?: string): number {
  const stored = getAccountStorage(accountId).getItem(VOLUME_KEY);
  const value = stored === null ? 1 : Number(stored);
  return Number.isFinite(value) && value >= 0 && value <= 1 ? value : 1;
}

/** Everything a backup holds, as a profile has it on this device now. */
export const readProfileData = (accountId = getCurrentAccountId()): BackupData => ({
  preferences: readPreferences(accountId),
  library: readPersonalLibrary(accountId),
  progress: readProgress(accountId),
  trackPreferences: readAllTrackPreferences(accountId),
  volume: readVolume(accountId),
  likedMusic: readSavedMusic(LIKED_KEY, accountId),
  pinnedTexts: readPins(accountId),
});

/* What was watched and saved as a guest, before there was a profile. */

export type GuestData = { episodes: number; titles: number; songs: number; downloads: number };

/** Null when the guest has nothing worth moving. Settings alone are not. */
export async function readGuestData(): Promise<GuestData | null> {
  const data: GuestData = {
    episodes: readProgress(GUEST_ACCOUNT_ID).length,
    titles: readPersonalLibrary(GUEST_ACCOUNT_ID).length,
    songs: readSavedMusic(LIKED_KEY, GUEST_ACCOUNT_ID).length,
    downloads: await countDownloads(GUEST_ACCOUNT_ID),
  };
  return Object.values(data).some((count) => count > 0) || readPins(GUEST_ACCOUNT_ID).length > 0 ? data : null;
}

/** Damaged data reads as nothing; it stays with the guest rather than being lost in a move. */
function isReadable(value: string | null): boolean {
  if (value === null) return false;
  try {
    JSON.parse(value);
    return true;
  } catch {
    return false;
  }
}

/**
 * Moves what the guest has into the signed-in profile and leaves the guest
 * empty. The profile keeps its own settings; a new one gets the guest's. Every
 * part is whole on one side or the other, so a move that was cut off can be
 * done again.
 */
export async function moveGuestData(): Promise<void> {
  const accountId = getCurrentAccountId();
  if (accountId === GUEST_ACCOUNT_ID) throw new Error("Sign in to a profile first.");
  const own = getAccountStorage(accountId);
  const guest = getAccountStorage(GUEST_ACCOUNT_ID);
  const mine = readProfileData(accountId);
  const theirs = readProfileData(GUEST_ACCOUNT_ID);
  const merged = mergeBackups(mine, theirs);
  const take = (key: string, value: unknown) => {
    if (isReadable(guest.getItem(key))) takeFromGuest(accountId, key, JSON.stringify(value));
  };

  take(PROGRESS_STORAGE_KEY, { version: PROGRESS_STORAGE_VERSION, records: merged.progress });
  take(PERSONAL_LIBRARY_STORAGE_KEY, { version: PERSONAL_LIBRARY_VERSION, records: merged.library });
  take(LIKED_KEY, merged.likedMusic);
  take(RECENT_KEY, mergeSavedMusic(
    readSavedMusic(RECENT_KEY, accountId), readSavedMusic(RECENT_KEY, GUEST_ACCOUNT_ID),
  ).slice(0, RECENT_LIMIT));
  take(PINNED_CLIPS_KEY, merged.pinnedTexts);
  take(TRACKS_KEY, { ...theirs.trackPreferences, ...mine.trackPreferences });
  for (const key of [PREFERENCES_STORAGE_KEY, VOLUME_KEY, ...guestPlaybackServerKeys()]) {
    const value = guest.getItem(key);
    if (value !== null) takeFromGuest(accountId, key, own.getItem(key) ?? value);
  }
  await moveDownloads(GUEST_ACCOUNT_ID, accountId);
  announceAccountChange();
}
