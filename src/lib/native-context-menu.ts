/**
 * Hides the WebView's own right-click menu (Back, Reload, Save as, Inspect…),
 * which does not belong in the app and offers actions that break it. Text
 * fields and selected text keep it, so Cut, Copy and Paste still work.
 * Screens that need a menu open the app's own ContextMenu instead.
 */
export function keepsNativeContextMenu(target: EventTarget | null, selection: string): boolean {
  if (selection.trim()) return true;
  if (!(target instanceof Element)) return false;
  return Boolean(target.closest('input:not([type="range"]):not([type="checkbox"]):not([type="radio"]):not([type="file"]), textarea, [contenteditable]:not([contenteditable="false"])'));
}

export function installNativeContextMenuGuard(doc: Document = document): () => void {
  const onContextMenu = (event: MouseEvent) => {
    if (keepsNativeContextMenu(event.target, doc.getSelection()?.toString() ?? "")) return;
    event.preventDefault();
  };
  doc.addEventListener("contextmenu", onContextMenu);
  return () => doc.removeEventListener("contextmenu", onContextMenu);
}
