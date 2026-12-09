import { beforeEach, expect, it, vi } from "vitest";
import { ProfileAvatarImage } from "./ProfileAvatar";
import { render, waitFor } from "../test/test-utils";

vi.mock("../lib/avatar-assets", () => ({
  getAsset: vi.fn(async (key: string) => ({ blob: { tag: key } })),
}));

const avatar = { kind: "upload" as const, assetKey: "avatar:acc", posterKey: "avatar-poster:acc" };

function stubReducedMotion(matches: boolean) {
  window.matchMedia = vi.fn().mockReturnValue({
    matches,
    media: "(prefers-reduced-motion: reduce)",
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }) as unknown as typeof window.matchMedia;
}

beforeEach(() => {
  URL.createObjectURL = vi.fn((value: Blob) => `blob:${(value as unknown as { tag: string }).tag}`);
  URL.revokeObjectURL = vi.fn();
});

it("animates uploaded avatars in the picker when motion is allowed", async () => {
  stubReducedMotion(false);
  const { container } = render(<ProfileAvatarImage avatar={avatar} />);
  await waitFor(() => expect(container.querySelector("img")?.src).toContain("blob:avatar:acc"));
});

it("uses the static poster when reduced motion is requested or a still is needed", async () => {
  stubReducedMotion(true);
  const { container } = render(<ProfileAvatarImage avatar={avatar} />);
  await waitFor(() => expect(container.querySelector("img")?.src).toContain("blob:avatar-poster:acc"));

  stubReducedMotion(false);
  const still = render(<ProfileAvatarImage avatar={avatar} still />);
  await waitFor(() => expect(still.container.querySelector("img")?.src).toContain("blob:avatar-poster:acc"));
});
