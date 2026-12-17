import { ICON_BODIES, type IconName } from "../lib/icons";

export type { IconName };

/**
 * The app's only icon renderer: MingCute, drawn in the text colour. Names are
 * listed in scripts/build-icons.mjs, so a misspelled one does not compile.
 */
export function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      aria-hidden="true"
      focusable="false"
      dangerouslySetInnerHTML={{ __html: ICON_BODIES[name] }}
    />
  );
}
