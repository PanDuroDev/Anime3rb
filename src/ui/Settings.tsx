import type { ReactNode } from "react";
import { Icon } from "./Icon";
import { Select, type SelectOption } from "./Select";
import { ToggleSwitch } from "./ToggleSwitch";

/** A titled group of settings. Its rows go in a `SettingsCard`. */
export function SettingsSection({ id, title, note, action, children }: {
  /** Names the heading, which labels the section. */
  id: string;
  title: string;
  note?: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="settings-section" aria-labelledby={id}>
      <div className="settings-section-heading">
        {note ? <div><h2 id={id}>{title}</h2><p>{note}</p></div> : <h2 id={id}>{title}</h2>}
        {action && <div className="settings-actions">{action}</div>}
      </div>
      {children}
    </section>
  );
}

/** The grey card the rows sit in. `hasSelect` lets an open list reach past its edge. */
export function SettingsCard({ hasSelect = false, className = "", children }: { hasSelect?: boolean; className?: string; children: ReactNode }) {
  return <div className={["settings-card", hasSelect && "has-select", className].filter(Boolean).join(" ")}>{children}</div>;
}

/** One setting: what it is at the start of the row, its control at the end. */
export function SettingsRow({ title, description, details, className = "", children }: {
  title: string;
  description?: ReactNode;
  /** More under the description. */
  details?: ReactNode;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <div className={`settings-row ${className}`.trim()}>
      <div className="settings-row-copy">
        <h3>{title}</h3>
        {description && <p>{description}</p>}
        {details}
      </div>
      {children}
    </div>
  );
}

/** An on/off switch on its own. */
export function Switch({ label, on, onToggle, title, disabled }: {
  label: string;
  on: boolean;
  onToggle: () => void;
  title?: string;
  disabled?: boolean;
}) {
  return (
    <button className="settings-switch" type="button" role="switch" aria-label={label} title={title} aria-checked={on} disabled={disabled} onClick={onToggle}>
      <ToggleSwitch on={on} />
    </button>
  );
}

export function SwitchRow({ title, description, on, onToggle }: { title: string; description: string; on: boolean; onToggle: () => void }) {
  return (
    <SettingsRow title={title} description={description}>
      <Switch label={title} on={on} onToggle={onToggle} />
    </SettingsRow>
  );
}

export function SelectRow({ title, description, value, options, onChange }: {
  title: string;
  description: string;
  value: string;
  options: SelectOption[];
  onChange: (value: string) => void;
}) {
  return (
    <SettingsRow title={title} description={description}>
      <div className="settings-provider-select">
        <Select label={title} value={value} options={options} onChange={onChange} />
      </div>
    </SettingsRow>
  );
}

const TONES = {
  error: { className: " state-error", role: "alert", icon: "warning" },
  warning: { className: " state-warning", role: "status", icon: "warning" },
  success: { className: " state-success", role: "status", icon: "check" },
  plain: { className: "", role: undefined, icon: null },
} as const;

/** A line of text under the rows: what happened, or what is going on. */
export function SettingsNote({ tone = "plain", mark = false, role = TONES[tone].role, children }: {
  tone?: keyof typeof TONES;
  /** Shows the tone's icon before the text. */
  mark?: boolean;
  role?: "alert" | "status";
  children: ReactNode;
}) {
  const { className, icon } = TONES[tone];
  return (
    <p className={`settings-note${className}`} role={role}>
      {mark && icon
        ? <><span className="settings-note-mark" aria-hidden="true"><Icon name={icon} size={14} /></span><span>{children}</span></>
        : children}
    </p>
  );
}
