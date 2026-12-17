import { useId, useState, type InputHTMLAttributes } from "react";
import { Icon } from "../../ui/Icon";

/** One form row: the label at the start of the line, its field at the end. A password can be shown. */
export function AccountField({ label, type = "text", ...input }: { label: string } & Omit<InputHTMLAttributes<HTMLInputElement>, "id">) {
  const id = useId();
  const [shown, setShown] = useState(false);
  const isPassword = type === "password";
  const toggleLabel = shown ? "Hide what is typed" : "Show what is typed";
  return (
    <div className="settings-row account-row">
      <label className="account-row-label" htmlFor={id}>{label}</label>
      <span className="account-row-field">
        <input className={`account-input${isPassword ? " has-reveal" : ""}`} id={id} type={isPassword && shown ? "text" : type}
          {...(isPassword && { autoCapitalize: "none", spellCheck: false })} {...input} />
        {isPassword && (
          <button className="account-reveal" type="button" aria-label={toggleLabel} title={toggleLabel} aria-controls={id}
            onClick={() => setShown((value) => !value)}>
            <Icon name={shown ? "eye-off" : "eye"} size={18} />
          </button>
        )}
      </span>
    </div>
  );
}

export function AccountCheck({ label, checked, onChange }: { label: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return (
    <label className="account-confirm">
      <input type="checkbox" checked={checked} onChange={(event) => onChange(event.target.checked)} />
      <span>{label}</span>
    </label>
  );
}
