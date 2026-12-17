import type { ButtonHTMLAttributes } from "react";
import { Icon } from "./Icon";

/**
 * The app's push buttons:
 * - `primary`: the one thing to do here, in the accent colour;
 * - `ghost`: a quiet action beside it;
 * - `action`: the small grey button in a settings row;
 * - `pill`: the rounded button on Music and Downloads.
 */
export type ButtonVariant = "primary" | "ghost" | "action" | "pill";

const VARIANT_CLASS: Record<ButtonVariant, string> = {
  primary: "primary",
  ghost: "ghost",
  action: "settings-action",
  pill: "music-pill",
};

export function Button({ variant = "action", className = "", type = "button", ...rest }: {
  variant?: ButtonVariant;
} & ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button {...rest} type={type} className={`${VARIANT_CLASS[variant]} ${className}`.trim()} />;
}

/** The round arrow that leaves a page. */
export function BackButton({ label = "Back", className = "", onClick }: { label?: string; className?: string; onClick: () => void }) {
  return (
    <Button variant="ghost" className={`back ${className}`.trim()} onClick={onClick} aria-label={label} title={label}>
      <Icon name="chevron-right" size={18} />
    </Button>
  );
}

type Arrow = { label: string; disabled: boolean; onClick: () => void };

/** The pair of round arrows that page a shelf or a list. */
export function ArrowPair({ label, back, forward }: { label: string; back: Arrow; forward: Arrow }) {
  return (
    <div className="rail-controls" role="group" aria-label={label}>
      {([["start", back], ["end", forward]] as const).map(([side, arrow]) => (
        <button
          key={side}
          className={`rail-arrow ${side}`}
          type="button"
          aria-label={arrow.label}
          title={arrow.label}
          disabled={arrow.disabled}
          onClick={arrow.onClick}
        >
          <Icon name="chevron-right" size={18} />
        </button>
      ))}
    </div>
  );
}
