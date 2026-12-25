import { Button, EmptyState, IconButton, SearchInput, SystemIcon } from "@develma/ui";

import { type Controls, SORT_PATH } from "../ui/controls";
import { island } from "./island";

/** One stroked path on a 16-unit grid (`strokeIcon` of src/ui/icons.ts). */
export const Stroke = ({ path, size = 16 }: { path: string; size?: number }) => (
  <svg viewBox="0 0 16 16" width={size} height={size} fill="none" stroke="currentColor" aria-hidden>
    <path d={path} strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

/** The lists' controls drawn with `@develma/ui`. A press leaves the keys where they were, in the
 * editor most often: a dialog it opens gives them back there. */
export const REACT_CONTROLS: Controls = {
  paneClass: "tn-lists",
  marksPins: false,
  search(label) {
    // The field keeps its own text: the list reads it off the element and hears its `input`, which
    // the part's × sends too.
    const { el } = island(
      <SearchInput aria-label={label} placeholder={label} spellCheck={false} />,
      "tn-grow",
    );
    return { el, input: el.querySelector("input")! };
  },
  sort: (label, onPress) =>
    island(
      <IconButton
        size="sm"
        label={label}
        icon={<Stroke path={SORT_PATH} />}
        preventFocusOnPress
        onClick={onPress}
      />,
    ).el,
  back: (label, onPress) =>
    island(
      <IconButton
        size="sm"
        label={label}
        icon={<SystemIcon name="chevronLeft" />}
        preventFocusOnPress
        onClick={onPress}
      />,
    ).el,
  button(label, onPress) {
    const { el } = island(
      <Button
        color="neutral"
        className="tn-wide"
        label={label}
        preventFocusOnPress
        onClick={onPress}
      />,
      "trash-empty",
    );
    return { el, offer: (on) => (el.hidden = !on) };
  },
  nothing: (text, className) => island(<EmptyState title={text} />, `tn-nothing ${className}`).el,
};
