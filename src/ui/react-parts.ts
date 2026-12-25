/** The parts drawn with React, all off unless named (react design spec 「스위치」). */
export type ReactPart = "settings" | "tabs" | "dialogs" | "quick" | "lists" | "bars" | "sidebar";

/** Every one: a preview turns them all on (scripts/react-parts.ts). */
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

/** What the page's storage says, else what the build was made with (`VITE_REACT_PARTS`). */
export function reactParts(): Set<ReactPart> {
  let stored: string | null = null;
  try {
    stored = localStorage.getItem(REACT_PARTS_KEY);
  } catch {
    // No storage to read: as built.
  }
  return parseReactParts(stored ?? import.meta.env.VITE_REACT_PARTS);
}
