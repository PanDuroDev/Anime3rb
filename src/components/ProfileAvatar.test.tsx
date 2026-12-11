import { beforeEach, expect, it, vi } from "vitest";
import { ProfileAvatarImage } from "./ProfileAvatar";
import { ASSET_CHANGED_EVENT, getAsset } from "../lib/avatar-assets";
import { act, render, waitFor } from "../test/test-utils";

vi.mock("../lib/avatar-assets", () => ({
  ASSET_CHANGED_EVENT: "anime3rb:asset-changed",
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

it("refreshes an uploaded avatar when its stored asset changes", async () => {
  stubReducedMotion(false);
  const mockGetAsset = vi.mocked(getAsset);
  mockGetAsset.mockResolvedValue({ blob: { tag: "avatar:acc-v1" } } as never);

  const { container } = render(<ProfileAvatarImage avatar={avatar} />);
  await waitFor(() => expect(container.querySelector("img")?.src).toContain("blob:avatar:acc-v1"));

  mockGetAsset.mockResolvedValue({ blob: { tag: "avatar:acc-v2" } } as never);
  await act(async () => {
    window.dispatchEvent(new CustomEvent(ASSET_CHANGED_EVENT, { detail: "avatar:acc" }));
  });

  await waitFor(() => expect(container.querySelector("img")?.src).toContain("blob:avatar:acc-v2"));
  expect(mockGetAsset).toHaveBeenCalledTimes(2);
});
