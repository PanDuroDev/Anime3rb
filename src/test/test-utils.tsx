import type { ReactElement, ReactNode } from "react";
import {
  render as rtlRender,
  type RenderOptions,
} from "@testing-library/react";

function TestProviders({ children }: { children: ReactNode }) {
  return <>{children}</>;
}

export function render(
  ui: ReactElement,
  options: Omit<RenderOptions, "wrapper"> = {},
) {
  return rtlRender(ui, { wrapper: TestProviders, ...options });
}

export { act, screen, waitFor, within } from "@testing-library/react";
export { default as userEvent } from "@testing-library/user-event";
