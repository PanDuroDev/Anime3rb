import { describe, expect, it } from "vitest";
import { browseOptionLabel } from "./browse-labels";

describe("browseOptionLabel", () => {
  it("uses English names for the provider's slugs", () => {
    expect(browseOptionLabel("action")).toBe("Action");
    expect(browseOptionLabel("slice-of-life")).toBe("Slice of Life");
    expect(browseOptionLabel("sci-fi")).toBe("Sci-Fi");
    expect(browseOptionLabel("tv-special")).toBe("TV Special");
    expect(browseOptionLabel("ova")).toBe("OVA");
    expect(browseOptionLabel("addition_date")).toBe("Date added");
    expect(browseOptionLabel("release_date")).toBe("Release date");
    expect(browseOptionLabel("rate")).toBe("Rating");
    expect(browseOptionLabel("name")).toBe("Name");
  });

  it("labels the unsorted placeholder and unknown slugs", () => {
    expect(browseOptionLabel("")).toBe("Default");
    expect(browseOptionLabel("brand-new-kind")).toBe("Brand New Kind");
  });
});
