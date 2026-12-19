import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

import { ico, macFrame } from "./app-icons.ts";

const ICONS = join(dirname(fileURLToPath(import.meta.url)), "../src-tauri/icons");

/** The size and the bytes of each image in an .ico. */
function images(file: Buffer): { size: number; png: Buffer }[] {
  expect([file.readUInt16LE(0), file.readUInt16LE(2)]).toEqual([0, 1]);
  return Array.from({ length: file.readUInt16LE(4) }, (_, i) => {
    const at = 6 + 16 * i;
    const offset = file.readUInt32LE(at + 12);
    return {
      size: file.readUInt8(at) || 256,
      png: file.subarray(offset, offset + file.readUInt32LE(at + 8)),
    };
  });
}

/** The four-letter types of the images in an .icns. */
function icnsTypes(file: Buffer): string[] {
  const types: string[] = [];
  for (let at = 8; at < file.length; at += file.readUInt32BE(at + 4))
    types.push(file.toString("latin1", at, at + 4));
  return types;
}

describe("the app icons", () => {
  it("packs PNG images into an .ico", () => {
    const given = [
      { size: 16, png: Buffer.from("small") },
      { size: 256, png: Buffer.from("large one") },
    ];
    expect(images(ico(given))).toEqual(given);
  });

  it("puts the small drawing in the macOS frame of the full one", () => {
    const source = (name: string) => readFileSync(join(ICONS, "source", name), "utf8");
    const frame = (svg: string) =>
      /^<svg[^>]*(viewBox="[^"]*")[^>]*><g transform="([^"]*)">/.exec(svg);
    const [, box, transform] = frame(macFrame(source("favicon.svg")))!;
    const [, fullBox, fullTransform] = frame(source("app-icon-macos.svg"))!;
    expect(box).toBe(fullBox);
    expect(transform).toBe(fullTransform);
  });

  it("has every size, each image as large as it says", () => {
    const found = images(readFileSync(join(ICONS, "icon.ico")));
    expect(found.map(({ size }) => size)).toEqual([16, 24, 32, 48, 64, 256]);
    // The width in a PNG's IHDR.
    expect(found.map(({ png }) => png.readUInt32BE(16))).toEqual([16, 24, 32, 48, 64, 256]);
  });

  it("shows the app icon's drawing in the README", () => {
    const logo = readFileSync(join(ICONS, "../../docs/manual/images/logo.svg"), "utf8");
    expect(logo).toBe(readFileSync(join(ICONS, "source/app-icon.svg"), "utf8"));
  });

  it("gives macOS no 1x cell of 16 or 32 points, which it would lay on a grey plate", () => {
    const types = icnsTypes(readFileSync(join(ICONS, "icon.icns")));
    expect(types).toEqual(expect.arrayContaining(["ic07", "ic08", "ic09", "ic10", "ic11", "ic12"]));
    for (const type of ["ic04", "ic05", "icp4", "icp5", "is32", "il32"])
      expect(types).not.toContain(type);
  });
});
