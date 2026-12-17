import { act, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SearchBox, { SUGGESTION_DELAY_MS } from "./SearchBox";

const api = vi.hoisted(() => ({ search: vi.fn() }));
const registry = vi.hoisted(() => [
  { id: "anime3rb", name: "Anime3rb", capabilities: {} },
  { id: "akwam", name: "Akwam", capabilities: {} },
  { id: "arabseed", name: "ArabSeed", capabilities: {} },
]);
vi.mock("../../lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../lib/api")>();
  return { ...actual, search: api.search, loadProviderRegistry: () => Promise.resolve(registry) };
});
// Stands in for "Hide adult content": `pending` keeps the titles unchecked.
const visibility = vi.hoisted(() => ({ pending: false }));
vi.mock("./Catalog", () => ({ useVisibleCatalogItems: (items: unknown[]) => (visibility.pending && items.length ? null : items) }));
vi.mock("../Img", () => ({ Img: ({ src }: { src?: string }) => <img data-testid="poster" alt="" src={src} /> }));

const results = [
  { name: "ناروتو الموسم الأول", url: "https://akwam.ss/series/1/naruto", image: "https://img-akwam.dl365s.com/a.jpg", providerId: "akwam" },
  { name: "Naruto Shippuden", url: "https://akwam.ss/series/2/shippuden", image: "https://img-akwam.dl365s.com/b.jpg", providerId: "akwam" },
];

function Harness({ onSearch, onOpenTitle, provider }: {
  onSearch: (text: string, provider?: string) => void;
  onOpenTitle: (url: string) => void;
  provider?: string;
}) {
  const [value, setValue] = useState("");
  return <SearchBox value={value} provider={provider} onChange={setValue} onSearch={onSearch} onOpenTitle={onOpenTitle} />;
}

beforeEach(() => {
  vi.useFakeTimers();
  api.search.mockReset();
  // Only Akwam has these titles; the other providers find nothing.
  api.search.mockImplementation((_query: string, provider: string) => Promise.resolve(provider === "akwam" ? results : []));
  visibility.pending = false;
  localStorage.removeItem("anime3rb.provider");
  localStorage.removeItem("anime3rb.search.excluded-providers");
});
afterEach(() => {
  vi.useRealTimers();
});

async function typeAndWait(text: string) {
  const field = screen.getByRole("combobox", { name: "Search" });
  fireEvent.focus(field);
  fireEvent.change(field, { target: { value: text } });
  await act(async () => { await vi.advanceTimersByTimeAsync(SUGGESTION_DELAY_MS + 10); });
  return field;
}

it("lifts the field over a blurred page when it is focused", () => {
  const { container } = render(<Harness onSearch={vi.fn()} onOpenTitle={vi.fn()} />);
  const field = screen.getByRole("combobox", { name: "Search" });
  expect(container.querySelector(".search-scrim")).toBeNull();
  fireEvent.focus(field);
  expect(container.querySelector(".search-scrim")).not.toBeNull();
  expect(container.querySelector(".searchbox.is-active")).not.toBeNull();
  fireEvent.keyDown(field, { key: "Escape" });
  expect(container.querySelector(".search-scrim")).toBeNull();
});

it("lists matching titles with their posters while typing Arabic", async () => {
  render(<Harness onSearch={vi.fn()} onOpenTitle={vi.fn()} />);
  const field = await typeAndWait("نَاروتو");
  expect(field.getAttribute("dir")).toBe("auto");
  // Diacritics are dropped before the lookup, and every provider is asked.
  expect(api.search.mock.calls).toEqual([["ناروتو", "anime3rb"], ["ناروتو", "akwam"], ["ناروتو", "arabseed"]]);
  const options = screen.getAllByRole("option");
  expect(options).toHaveLength(3);
  expect(options[0].textContent).toBe("Search for “ناروتو”");
  expect(options[1].textContent).toContain("ناروتو الموسم الأول");
  expect(options[1].textContent).toContain("Akwam");
  expect(screen.getAllByTestId("poster").map((image) => image.getAttribute("src"))).toEqual(results.map((card) => card.image));
});

it("opens a chosen title directly", async () => {
  const onOpenTitle = vi.fn();
  const onSearch = vi.fn();
  render(<Harness onSearch={onSearch} onOpenTitle={onOpenTitle} />);
  await typeAndWait("naruto");
  fireEvent.click(screen.getAllByRole("option")[2]);
  expect(onOpenTitle).toHaveBeenCalledWith(results[1].url);
  expect(onSearch).not.toHaveBeenCalled();
  expect(screen.queryByRole("listbox")).toBeNull();
});

it("opens the results page from the search row, from Enter, and from the keyboard", async () => {
  const onSearch = vi.fn();
  const onOpenTitle = vi.fn();
  render(<Harness onSearch={onSearch} onOpenTitle={onOpenTitle} />);
  let field = await typeAndWait("one piece");
  fireEvent.click(screen.getAllByRole("option")[0]);
  expect(onSearch).toHaveBeenLastCalledWith("one piece");

  field = await typeAndWait("  one   piece ");
  fireEvent.submit(field.closest("form") as HTMLFormElement);
  expect(onSearch).toHaveBeenLastCalledWith("one piece");

  field = await typeAndWait("naruto");
  fireEvent.keyDown(field, { key: "ArrowDown" });
  fireEvent.keyDown(field, { key: "ArrowDown" });
  expect(field.getAttribute("aria-activedescendant")).toBe(screen.getAllByRole("option")[1].id);
  fireEvent.submit(field.closest("form") as HTMLFormElement);
  expect(onOpenTitle).toHaveBeenCalledWith(results[0].url);
  expect(onSearch).toHaveBeenCalledTimes(2);
});

it("waits for a pause in typing and skips one-letter lookups", async () => {
  render(<Harness onSearch={vi.fn()} onOpenTitle={vi.fn()} />);
  await typeAndWait("n");
  expect(api.search).not.toHaveBeenCalled();
  expect(screen.getAllByRole("option")).toHaveLength(1);
});

it("shows titles still being checked for adult content as loading, not as no match", async () => {
  visibility.pending = true;
  const { container } = render(<Harness onSearch={vi.fn()} onOpenTitle={vi.fn()} />);
  await typeAndWait("naruto");
  expect(screen.queryByText(/No titles match yet/)).toBeNull();
  expect(container.querySelector(".search-suggestion-skeletons")).not.toBeNull();
  expect(screen.getByRole("listbox").getAttribute("aria-busy")).toBe("true");
});

it("says so when nothing matches", async () => {
  api.search.mockResolvedValue([]);
  render(<Harness onSearch={vi.fn()} onOpenTitle={vi.fn()} />);
  await typeAndWait("zzzz");
  expect(screen.getByText(/No titles match yet/)).not.toBeNull();
});

// Search has no platform branch; these pin that the phone (Android/iOS,
// touch) and desktop (Windows/macOS/Linux, mouse) builds behave the same.
describe.each([
  ["Android phone", "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36", true],
  ["iPhone", "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148", true],
  ["Windows desktop", "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0 Safari/537.36 Edg/131.0", false],
  ["macOS desktop", "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15", false],
])("on %s", (_label, userAgent, coarse) => {
  beforeEach(() => {
    vi.spyOn(navigator, "userAgent", "get").mockReturnValue(userAgent);
    vi.stubGlobal("matchMedia", (query: string) => ({
      matches: coarse && /coarse|hover: none/.test(query),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it.each(["هجوم العمالقة", "  ون   بيس ", "الهيـــبة", "attack on titan", "naruto "])("looks up %j cleaned and lists its titles", async (typed) => {
    const onOpenTitle = vi.fn();
    render(<Harness onSearch={vi.fn()} onOpenTitle={onOpenTitle} />);
    await typeAndWait(typed);
    expect(api.search).toHaveBeenCalledTimes(registry.length);
    for (const call of api.search.mock.calls) {
      expect(call[0]).toBe(typed.replace(/\u0640/g, "").replace(/\s+/g, " ").trim());
    }
    const options = screen.getAllByRole("option");
    expect(options).toHaveLength(1 + results.length);
    fireEvent.click(options[1]);
    expect(onOpenTitle).toHaveBeenCalledWith(results[0].url);
  });
});

describe("search across providers", () => {
  it("merges one title found on several providers into one row that names them", async () => {
    api.search.mockImplementation((_query: string, provider: string) => Promise.resolve(
      provider === "anime3rb"
        ? [{ name: "Naruto Shippuden", url: "https://anime3rb.com/titles/naruto-shippuden", image: "a3.jpg" }]
        : provider === "akwam" ? results : [],
    ));
    const onOpenTitle = vi.fn();
    render(<Harness onSearch={vi.fn()} onOpenTitle={onOpenTitle} />);
    await typeAndWait("naruto");
    const options = screen.getAllByRole("option");
    // The query row, the merged Shippuden row and Akwam's other title.
    expect(options).toHaveLength(3);
    const merged = options.find((option) => option.textContent?.includes("Naruto Shippuden"));
    expect(merged?.textContent).toContain("Anime3rb · Akwam");
    // The provider chosen in Settings opens first.
    fireEvent.click(merged as HTMLElement);
    expect(onOpenTitle).toHaveBeenCalledWith("https://anime3rb.com/titles/naruto-shippuden");
  });

  it("keeps the titles of providers that answered when another one fails", async () => {
    api.search.mockImplementation((_query: string, provider: string) =>
      provider === "anime3rb" ? Promise.reject(new Error("blocked")) : Promise.resolve(provider === "akwam" ? results : []));
    render(<Harness onSearch={vi.fn()} onOpenTitle={vi.fn()} />);
    await typeAndWait("naruto");
    expect(screen.getAllByRole("option")).toHaveLength(3);
    expect(screen.queryByText(/could not be loaded/)).toBeNull();
  });

  it("says titles could not be loaded only when every provider failed", async () => {
    api.search.mockRejectedValue(new Error("offline"));
    render(<Harness onSearch={vi.fn()} onOpenTitle={vi.fn()} />);
    await typeAndWait("naruto");
    expect(screen.getByText(/Titles could not be loaded/)).not.toBeNull();
  });

  it("skips providers switched off for search in Settings", async () => {
    localStorage.setItem("anime3rb.search.excluded-providers", JSON.stringify(["arabseed"]));
    render(<Harness onSearch={vi.fn()} onOpenTitle={vi.fn()} />);
    await typeAndWait("naruto");
    expect(api.search.mock.calls.map((call) => call[1])).toEqual(["anime3rb", "akwam"]);
  });
});

describe("provider button", () => {
  it("narrows one search to a provider without changing the one chosen in Settings", async () => {
    const onSearch = vi.fn();
    render(<Harness onSearch={onSearch} onOpenTitle={vi.fn()} />);
    const field = await typeAndWait("one piece");
    expect(api.search).toHaveBeenCalledTimes(3);

    const button = screen.getByRole("button", { name: "Search provider: All providers" });
    fireEvent.click(button);
    // The menu replaces the suggestions while it is open.
    expect(screen.queryByRole("listbox")).toBeNull();
    const items = screen.getAllByRole("menuitemradio");
    expect(items.map((item) => item.textContent)).toEqual(["All providers", "Anime3rb", "Akwam", "ArabSeed"]);
    expect(items[0].getAttribute("aria-checked")).toBe("true");

    api.search.mockClear();
    fireEvent.click(items[2]);
    expect(screen.queryByRole("menu")).toBeNull();
    expect(screen.getByRole("button", { name: "Search provider: Akwam" })).toBeTruthy();
    await act(async () => { await vi.advanceTimersByTimeAsync(SUGGESTION_DELAY_MS + 10); });
    expect(api.search.mock.calls).toEqual([["one piece", "akwam"]]);
    expect(screen.getAllByRole("option")).toHaveLength(3);

    fireEvent.submit(field.closest("form") as HTMLFormElement);
    expect(onSearch).toHaveBeenLastCalledWith("one piece", "akwam");
    expect(localStorage.getItem("anime3rb.provider")).toBeNull();
  });

  it("goes back to every provider when All is picked again or the search reopens", async () => {
    const onSearch = vi.fn();
    render(<Harness onSearch={onSearch} onOpenTitle={vi.fn()} />);
    let field = await typeAndWait("naruto");
    fireEvent.click(screen.getByRole("button", { name: "Search provider: All providers" }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: /ArabSeed/ }));
    fireEvent.click(screen.getByRole("button", { name: "Search provider: ArabSeed" }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: /All providers/ }));
    fireEvent.submit(field.closest("form") as HTMLFormElement);
    expect(onSearch).toHaveBeenLastCalledWith("naruto");

    field = await typeAndWait("naruto");
    fireEvent.click(screen.getByRole("button", { name: "Search provider: All providers" }));
    fireEvent.click(screen.getByRole("menuitemradio", { name: /Akwam/ }));
    fireEvent.keyDown(field, { key: "Escape" });
    await typeAndWait("naruto");
    expect(screen.getByRole("button", { name: "Search provider: All providers" })).toBeTruthy();
  });

  it("starts from the provider of the results page on screen, and Escape closes only the menu", async () => {
    render(<Harness provider="akwam" onSearch={vi.fn()} onOpenTitle={vi.fn()} />);
    const field = await typeAndWait("naruto");
    expect(api.search.mock.calls).toEqual([["naruto", "akwam"]]);
    fireEvent.click(screen.getByRole("button", { name: "Search provider: Akwam" }));
    expect(screen.getByRole("menu")).toBeTruthy();
    fireEvent.keyDown(field, { key: "Escape" });
    expect(screen.queryByRole("menu")).toBeNull();
    expect(document.querySelector(".searchbox.is-active")).not.toBeNull();
  });
});
