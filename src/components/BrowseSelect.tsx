import { useEffect, useId, useRef, useState } from "react";
import { Icon } from "./Icon";

type Option = { value: string; label: string };

export default function BrowseSelect({
  label,
  value,
  options,
  disabled = false,
  onChange,
}: {
  label: string;
  value: string;
  options: Option[];
  disabled?: boolean;
  onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const listId = useId();
  const selectedIndex = Math.max(0, options.findIndex((option) => option.value === value));

  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", closeOutside);
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, [open]);

  const choose = (option: Option) => {
    onChange(option.value);
    setOpen(false);
    trigger.current?.focus();
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === "Escape") {
      setOpen(false);
      return;
    }
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      setOpen(true);
      const offset = event.key === "ArrowDown" ? 1 : -1;
      const next = (selectedIndex + offset + options.length) % options.length;
      requestAnimationFrame(() => root.current?.querySelectorAll<HTMLButtonElement>("[role=option]")[next]?.focus());
    }
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      setOpen((current) => !current);
    }
  };

  return (
    <div className="browse-select-control" ref={root}>
      <button
        ref={trigger}
        className="browse-select-trigger"
        type="button"
        role="combobox"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={listId}
        disabled={disabled}
        onClick={() => setOpen((current) => !current)}
        onKeyDown={handleKeyDown}
      >
        <span>{options[selectedIndex]?.label ?? ""}</span>
        <Icon name="chevron-down" size={16} />
      </button>
      {open && (
        <div className="browse-select-menu" id={listId} role="listbox" aria-label={label}>
          {options.map((option) => (
            <button
              key={option.value}
              className="browse-select-option"
              type="button"
              role="option"
              aria-selected={option.value === value}
              onClick={() => choose(option)}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  event.preventDefault();
                  setOpen(false);
                  trigger.current?.focus();
                } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                  event.preventDefault();
                  const nodes = [...(root.current?.querySelectorAll<HTMLButtonElement>("[role=option]") ?? [])];
                  const current = nodes.indexOf(event.currentTarget);
                  const step = event.key === "ArrowDown" ? 1 : -1;
                  nodes[(current + step + nodes.length) % nodes.length]?.focus();
                } else if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  choose(option);
                }
              }}
            >
              <span>{option.label}</span>
              {option.value === value && <Icon name="check" size={16} />}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
