/** Rebuilds src-tauri/icons, and the README's logo, from the logo's SVGs in src-tauri/icons/source.
 * Run it whenever one of them changes: `pnpm icons` (macOS only, for `iconutil`). The outputs are
 * committed. */

import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ICONS = join(ROOT, "src-tauri/icons");

/** Up to this size the logo has a drawing of its own (favicon.svg): one thick memo line, where the
 * full drawing's two would blur. */
const SMALL_MAX = 32;
const ICO_SIZES = [16, 24, 32, 48, 64, 256];
/** The cells of the macOS .iconset and their pixels. No 1x cell of 16 or 32 points: macOS 27 takes
 * one for an icon of the wrong shape, whatever its margin, and lays it on a grey plate. Without
 * them it scales a larger cell down, with no plate. Seen by drawing `NSWorkspace.icon(forFile:)`
 * of a bundle with the .icns at 16 and 32 points, 1x and 2x. */
const ICNS_CELLS = {
  "16x16@2x": 32,
  "32x32@2x": 64,
  "128x128": 128,
  "128x128@2x": 256,
  "256x256": 256,
  "256x256@2x": 512,
  "512x512": 512,
  "512x512@2x": 1024,
};

/** An .ico of PNG images, smallest first. */
export function ico(images: { size: number; png: Uint8Array }[]): Buffer {
  const header = Buffer.alloc(6 + 16 * images.length);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);
  let offset = header.length;
  images.forEach(({ size, png }, i) => {
    const at = 6 + 16 * i;
    // One byte each: 0 stands for 256.
    header.writeUInt8(size % 256, at);
    header.writeUInt8(size % 256, at + 1);
    header.writeUInt16LE(1, at + 4);
    header.writeUInt16LE(32, at + 6);
    header.writeUInt32LE(png.length, at + 8);
    header.writeUInt32LE(offset, at + 12);
    offset += png.length;
  });
  return Buffer.concat([header, ...images.map(({ png }) => png)]);
}

/** The small drawing in the frame app-icon-macos.svg puts the full one in: an 824px plate in 1024,
 * clear around it. Edge to edge it gets the grey plate too. */
export function macFrame(svg: string): string {
  const inner = /^<svg[^>]*>(.*)<\/svg>\s*$/s.exec(svg)?.[1];
  if (inner === undefined) throw new Error("not a single <svg>");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024"><g transform="translate(100 100) scale(${824 / 96})">${inner}</g></svg>`;
}

function main(): void {
  const temp = mkdtempSync(join(tmpdir(), "tote-icons-"));
  try {
    const source = (name: string) => join(ICONS, "source", `${name}.svg`);
    /** Draws `svg` at each size and returns where the PNG of one size is. */
    const draw = (svg: string, sizes: number[]): ((size: number) => string) => {
      const out = mkdtempSync(join(temp, "png-"));
      execFileSync(
        "pnpm",
        ["exec", "tauri", "icon", svg, "-o", out].concat(
          sizes.flatMap((size) => ["-p", String(size)]),
        ),
        { cwd: ROOT, stdio: ["ignore", "ignore", "inherit"] },
      );
      return (size) => join(out, `${size}x${size}.png`);
    };
    const small = draw(source("favicon"), [16, 24, 32]);
    const full = draw(source("app-icon"), [48, 64, 128, 256]);
    const mac = draw(source("app-icon-macos"), [64, 128, 256, 512, 1024]);
    const macSmallSvg = join(temp, "mac-small.svg");
    writeFileSync(macSmallSvg, macFrame(readFileSync(source("favicon"), "utf8")));
    const macSmall = draw(macSmallSvg, [32]);
    const tray = draw(source("tray-template"), [36]);
    const pick = (size: number) => (size <= SMALL_MAX ? small(size) : full(size));

    copyFileSync(pick(32), join(ICONS, "32x32.png"));
    copyFileSync(pick(128), join(ICONS, "128x128.png"));
    copyFileSync(pick(256), join(ICONS, "128x128@2x.png"));
    // 18pt, the menu bar's icon height, at 2x.
    copyFileSync(tray(36), join(ICONS, "tray-template.png"));
    copyFileSync(source("app-icon"), join(ROOT, "docs/manual/images/logo.svg"));

    writeFileSync(
      join(ICONS, "icon.ico"),
      ico(ICO_SIZES.map((size) => ({ size, png: readFileSync(pick(size)) }))),
    );

    const iconset = join(temp, "icon.iconset");
    mkdirSync(iconset);
    for (const [cell, size] of Object.entries(ICNS_CELLS))
      copyFileSync(
        size <= SMALL_MAX ? macSmall(size) : mac(size),
        join(iconset, `icon_${cell}.png`),
      );
    execFileSync("iconutil", ["-c", "icns", iconset, "-o", join(ICONS, "icon.icns")]);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
