import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

const layoutCss = readFileSync(fileURLToPath(new URL("./layout.css", import.meta.url)), "utf8");
const controlsCss = readFileSync(fileURLToPath(new URL("./window-controls.css", import.meta.url)), "utf8");

it("places the rail header across the full app width and starts the sidebar below it", () => {
  expect(layoutCss).toMatch(/\.app\[data-shell="rail"\]\[data-tauri-desktop="true"\]\s*\{\s*--rail-header-height:\s*60px;/s);
  expect(layoutCss).toMatch(/\.app\[data-shell="rail"\]\[data-tauri-desktop="true"\] \.app-shell\s*\{[^}]*grid-template-rows:\s*var\(--rail-header-height\)\s+minmax\(0,\s*1fr\)/s);
  expect(layoutCss).toMatch(/\.app\[data-shell="rail"\]\[data-tauri-desktop="true"\] \.app-main\s*\{\s*display:\s*contents;/s);
  expect(layoutCss).toMatch(/\.app\[data-shell="rail"\]\[data-tauri-desktop="true"\] \.topbar\s*\{[^}]*grid-column:\s*1\s*\/\s*-1;[^}]*grid-row:\s*1;/s);
  expect(layoutCss).toMatch(/\.app\[data-shell="rail"\]\[data-tauri-desktop="true"\] \.app-sidebar\s*\{[^}]*grid-row:\s*2;[^}]*top:\s*var\(--rail-header-height\)/s);
  expect(layoutCss).toMatch(/\.app\[data-shell="rail"\]\[data-tauri-desktop="true"\] \.topbar-start\s*>\s*\.window-controls\s*\{\s*display:\s*flex;/s);
  expect(layoutCss).toMatch(/\.app\[data-shell="rail"\]\[data-tauri-desktop="true"\] \.window-chrome\s*\{\s*display:\s*none;/s);
});

it("keeps window control hit areas usable while tightening the dots and hover icons", () => {
  expect(controlsCss).toMatch(/\.window-control\s*\{[^}]*flex:\s*0\s+0\s+32px;[^}]*width:\s*32px;[^}]*height:\s*40px;/s);
  expect(controlsCss).toMatch(/@media \(hover: none\), \(pointer: coarse\)\s*\{[^}]*flex-basis:\s*48px;/s);
  expect(controlsCss).toMatch(/\.window-control::before\s*\{[^}]*width:\s*16px;[^}]*height:\s*16px;/s);
  expect(controlsCss).toMatch(/\.window-control:hover svg,\s*\.window-control:focus-visible svg\s*\{[^}]*opacity:\s*1;[^}]*color:\s*#fff;/s);
  expect(controlsCss).not.toContain(".window-controls:hover .window-control svg");
});
