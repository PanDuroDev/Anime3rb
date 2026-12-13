import { afterEach, expect, it } from "vitest";
import { installNativeContextMenuGuard, keepsNativeContextMenu } from "./native-context-menu";

afterEach(() => { document.body.innerHTML = ""; });

it("keeps the WebView menu only for text fields and selected text", () => {
  document.body.innerHTML = '<input id="t" type="text"><input id="r" type="range"><div id="d"></div><textarea id="a"></textarea>';
  expect(keepsNativeContextMenu(document.getElementById("t"), "")).toBe(true);
  expect(keepsNativeContextMenu(document.getElementById("a"), "")).toBe(true);
  expect(keepsNativeContextMenu(document.getElementById("r"), "")).toBe(false);
  expect(keepsNativeContextMenu(document.getElementById("d"), "")).toBe(false);
  expect(keepsNativeContextMenu(document.getElementById("d"), "copied text")).toBe(true);
});

it("cancels the WebView menu everywhere else", () => {
  document.body.innerHTML = '<div id="d"></div><input id="t">';
  const remove = installNativeContextMenuGuard();
  const onPage = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
  document.getElementById("d")?.dispatchEvent(onPage);
  expect(onPage.defaultPrevented).toBe(true);
  const inField = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
  document.getElementById("t")?.dispatchEvent(inField);
  expect(inField.defaultPrevented).toBe(false);
  remove();
});
