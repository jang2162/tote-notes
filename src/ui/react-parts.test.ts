import { describe, expect, it } from "vitest";

import { parseReactParts } from "./react-parts";

describe("parseReactParts", () => {
  it("takes a name it does not know, or none, for no part", () => {
    for (const text of [null, undefined, "", " ", "on", "true", "Settings"])
      expect(parseReactParts(text)).toEqual(new Set());
  });

  it("takes the parts named, whatever else is", () => {
    expect(parseReactParts("settings")).toEqual(new Set(["settings"]));
    expect(parseReactParts(" tabs , other,settings")).toEqual(new Set(["settings", "tabs"]));
  });
});
