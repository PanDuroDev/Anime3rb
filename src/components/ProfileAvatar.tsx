import { useEffect, useState } from "react";
import type { ProfileAvatar } from "../lib/accounts";
import { getAsset } from "../lib/avatar-assets";
import { bundledAvatarFor } from "../lib/avatars";

/** Object URL for an IndexedDB asset, revoked when the key changes. */
export function useAssetUrl(key: string | undefined): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    setUrl(null);
    if (!key) return;
    let disposed = false;
    let objectUrl: string | null = null;
    void getAsset(key).then((asset) => {
      if (disposed || !asset) return;
      objectUrl = URL.createObjectURL(asset.blob);
      setUrl(objectUrl);
    });
    return () => {
      disposed = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [key]);
  return url;
}

type ProfileAvatarImageProps = {
  avatar: ProfileAvatar;
  large?: boolean;
  className?: string;
  /** Use the static poster for uploaded animated avatars (header). */
  still?: boolean;
};

/** Renders every ProfileAvatar variant with the shared avatar box styles. */
export function ProfileAvatarImage({ avatar, large = false, className = "", still = false }: ProfileAvatarImageProps) {
  const uploadKey = avatar.kind === "upload"
    ? (still ? avatar.posterKey ?? avatar.assetKey : avatar.assetKey)
    : undefined;
  const uploadUrl = useAssetUrl(uploadKey);
  const classes = ["account-avatar", large ? "account-avatar-large" : "", className].filter(Boolean).join(" ");

  if (avatar.kind === "image") {
    return <span className={classes}><img src={avatar.dataUrl} alt="" /></span>;
  }
  if (avatar.kind === "upload") {
    return (
      <span className={classes}>
        {uploadUrl ? <img src={uploadUrl} alt="" /> : <span aria-hidden="true">…</span>}
      </span>
    );
  }
  if (avatar.kind === "bundled") {
    const bundled = bundledAvatarFor(avatar.id);
    return (
      <span className={classes} style={bundled ? { backgroundColor: bundled.background } : undefined}>
        {bundled && (
          <svg className="account-avatar-art" viewBox="0 0 96 96" aria-hidden="true" focusable="false"
            dangerouslySetInnerHTML={{ __html: bundled.body }} />
        )}
      </span>
    );
  }
  return (
    <span className={classes} style={{ backgroundColor: avatar.color }}>
      {avatar.initials}
    </span>
  );
}
