import { useState, type ChangeEvent } from "react";

/**
 * A macOS-style "Choose…" button for picking a file. The native input stays
 * in place for keyboard and screen readers but is hidden, so the browser's
 * own "No file chosen" text never shows; the chosen file's name appears
 * beside the button after a pick.
 */
export function FilePickButton({
  accept,
  label,
  buttonText = "Choose Image…",
  disabled = false,
  onChange,
}: {
  accept: string;
  /** Accessible name of the file input. */
  label: string;
  buttonText?: string;
  disabled?: boolean;
  onChange: (event: ChangeEvent<HTMLInputElement>) => void;
}) {
  const [fileName, setFileName] = useState("");
  return (
    <span className={`file-pick${disabled ? " is-disabled" : ""}`}>
      <label className="file-pick-button">
        <input
          className="file-pick-input"
          type="file"
          accept={accept}
          aria-label={label}
          disabled={disabled}
          onChange={(event) => {
            setFileName(event.target.files?.[0]?.name ?? "");
            onChange(event);
          }}
        />
        {buttonText}
      </label>
      {fileName && <span className="file-pick-name" title={fileName}>{fileName}</span>}
    </span>
  );
}

/** The same button for a picture, in the formats a profile can use. */
export function ImagePickButton(props: Omit<Parameters<typeof FilePickButton>[0], "accept">) {
  return <FilePickButton accept="image/png,image/jpeg,image/webp,image/gif,image/avif,image/bmp" {...props} />;
}
