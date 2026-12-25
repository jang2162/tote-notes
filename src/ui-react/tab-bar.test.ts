import { describe, expect, it } from "vitest";

import { movedTab } from "./tab-bar";

describe("movedTab", () => {
  const before = ["a", "b", "c", "d"];

  it("names the tab that was moved and its place, its old one counted too", () => {
    expect(movedTab(before, ["b", "c", "a", "d"])).toEqual({ id: "a", index: 3 });
    expect(movedTab(before, ["d", "a", "b", "c"])).toEqual({ id: "d", index: 0 });
  });

  it("takes either of two neighbours that changed places", () => {
    expect(movedTab(before, ["b", "a", "c", "d"])).toEqual({ id: "a", index: 2 });
  });

  it("is nothing for the same order", () => {
    expect(movedTab(before, before)).toBeNull();
  });
});
