import { useEffect, useState } from "react";
import { subscribeAccounts } from "../../lib/accounts";
import { readGuestData, type GuestData } from "../../lib/profile-data";
import { countOf } from "../../lib/text";

/** What the guest has that could move into a profile, or null. */
export function useGuestData(): GuestData | null {
  const [data, setData] = useState<GuestData | null>(null);
  useEffect(() => {
    let latest = 0;
    const read = () => {
      const request = ++latest;
      void readGuestData().then((next) => { if (request === latest) setData(next); }, () => undefined);
    };
    read();
    const stop = subscribeAccounts(read);
    return () => {
      latest += 1;
      stop();
    };
  }, []);
  return data;
}

/** "12 watched episodes, 3 saved titles" */
export function describeGuestData({ episodes, titles, songs, downloads }: GuestData): string {
  const parts = ([[episodes, "watched episode"], [titles, "saved title"], [songs, "liked song"], [downloads, "download"]] as const)
    .filter(([count]) => count > 0)
    .map(([count, word]) => countOf(count, word));
  return parts.join(", ") || "Pinned keyboard texts";
}
