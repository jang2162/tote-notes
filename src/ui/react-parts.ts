/** The parts drawn with React, all of them unless some are named (react design spec 「스위치」). */
export type ReactPart = "settings" | "tabs" | "dialogs" | "quick" | "lists" | "bars" | "sidebar";

export const REACT_PARTS: readonly ReactPart[] = [
  "settings",
  "tabs",
  "dialogs",
  "quick",
  "lists",
  "bars",
  "sidebar",
];

export const REACT_PARTS_KEY = "tote.react-parts";

/** The parts `text` names, comma separated; a name that is none of them is dropped. */
export function parseReactParts(text: string | null | undefined): Set<ReactPart> {
  const named = (text ?? "").split(",").map((name) => name.trim());
  return new Set(REACT_PARTS.filter((part) => named.includes(part)));
}

/** What the page's storage says, else what the build was made with (`VITE_REACT_PARTS`), else every
 * part. An empty name is none: the plain screens. No release names any, and nothing in the app
 * writes the storage. */
export function reactParts(): Set<ReactPart> {
  let stored: string | null = null;
  try {
    stored = localStorage.getItem(REACT_PARTS_KEY);
  } catch {
    // No storage to read: as built.
  }
  const named = stored ?? import.meta.env.VITE_REACT_PARTS;
  return named == null ? new Set(REACT_PARTS) : parseReactParts(named);
}
