import {
  Button,
  EmptyState,
  IconButton,
  SearchInput,
  SystemIcon,
  TextInput,
  ToggleButton,
  Checkbox,
} from "@develma/ui";

import { type Controls, SORT_PATH, type Switchable } from "../ui/controls";
import { destroyIslands, island } from "./island";
import { Store, useStore } from "./store";

/** One stroked path on a 16-unit grid (`strokeIcon` of src/ui/icons.ts). */
export const Stroke = ({ path, size = 16 }: { path: string; size?: number }) => (
  <svg viewBox="0 0 16 16" width={size} height={size} fill="none" className="tn-icon" aria-hidden>
    <path
      d={path}
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

type OnOff = Store<{ on: boolean }>;

const switchable = (el: HTMLElement, store: OnOff): Switchable => ({
  el,
  get on() {
    return store.get().on;
  },
  set on(on) {
    store.set({ on });
  },
});

function Toggle(props: {
  store: OnOff;
  mark: string;
  title: string;
  className: string;
  onChange: () => void;
}) {
  const { store, mark, title, className, onChange } = props;
  return (
    <ToggleButton
      size="sm"
      className={className}
      title={title}
      isSelected={useStore(store).on}
      onChange={(on) => {
        store.set({ on });
        onChange();
      }}
    >
      {mark}
    </ToggleButton>
  );
}

const Check = ({ store, label }: { store: OnOff; label: string }) => (
  <Checkbox isSelected={useStore(store).on} onChange={(on) => store.set({ on })}>
    {label}
  </Checkbox>
);

/** The controls drawn with `@develma/ui`. A press leaves the keys where they were, in the
 * editor most often: a dialog it opens gives them back there. */
export const REACT_CONTROLS: Controls = {
  paneClass: "tn-lists",
  marksPins: false,
  // Both keep their own text: the app reads it off the element and hears its `input`, which the
  // search's × sends too.
  search(label, className) {
    const { el } = island(
      <SearchInput className="tn-wide" aria-label={label} placeholder={label} spellCheck={false} />,
      `tn-grow ${className}-box`,
    );
    return { el, input: el.querySelector("input")! };
  },
  text(label, className) {
    const { el } = island(
      <TextInput className="tn-wide" aria-label={label} placeholder={label} spellCheck={false} />,
      `tn-grow ${className}-box`,
    );
    const input = el.querySelector("input")!;
    return { el, input };
  },
  toggle(mark, title, className, onChange) {
    const store = new Store({ on: false });
    const part = island(<Toggle {...{ store, mark, title, className, onChange }} />);
    return switchable(part.el, store);
  },
  check(label) {
    const store = new Store({ on: false });
    return switchable(island(<Check {...{ store, label }} />).el, store);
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
  button(label, className, onPress) {
    const { el } = island(
      <Button
        color="neutral"
        className="tn-wide"
        label={label}
        preventFocusOnPress
        onClick={onPress}
      />,
      className,
    );
    return { el, offer: (on) => (el.hidden = !on) };
  },
  nothing: (text, className) => island(<EmptyState title={text} />, `tn-nothing ${className}`).el,
  destroy: destroyIslands,
};
