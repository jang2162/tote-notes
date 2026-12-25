import { Button, IconButton } from "@develma/ui";

import type { Public } from "../ui/dom";
import type { SettingsButton } from "../ui/settings-button";
import { type SidebarToggle, TOGGLE_NAMES } from "../ui/sidebar-toggle";
import { CAN, type TrashButton, trashButtonTitle } from "../ui/trash-button";
import { ARROW, type UpdateButton } from "../ui/update-button";
import { Stroke } from "./controls";
import { island } from "./island";

const TEETH = [0, 45, 90, 135, 180, 225, 270, 315];

const Gear = () => (
  <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden>
    <circle cx="8" cy="8" r="4" fill="none" stroke="currentColor" strokeWidth="2" />
    {TEETH.map((turn) => (
      <rect
        key={turn}
        x="6.75"
        y="1"
        width="2.5"
        height="3"
        rx="0.5"
        fill="currentColor"
        transform={`rotate(${turn} 8 8)`}
      />
    ))}
  </svg>
);

/** A window with a column down its left side. */
const PANEL =
  "M3.75 2.75h8.5a2 2 0 0 1 2 2v6.5a2 2 0 0 1-2 2h-8.5a2 2 0 0 1-2-2v-6.5a2 2 0 0 1 2-2zM6 3v10";

const withKeys = (name: string, shortcut: string | null | undefined) =>
  shortcut ? `${name} (${shortcut})` : name;

export class ReactSettingsButton implements Public<SettingsButton> {
  private readonly part = island(null);
  readonly el = this.part.el;

  constructor(private readonly onPress: () => void) {
    this.setShortcut(undefined);
  }

  setShortcut(shortcut: string | null | undefined): void {
    this.part.draw(
      <IconButton
        className="settings-button"
        label="설정"
        tooltip={withKeys("설정", shortcut)}
        icon={<Gear />}
        preventFocusOnPress
        onClick={this.onPress}
      />,
    );
  }
}

export class ReactTrashButton implements Public<TrashButton> {
  private readonly part = island(null);
  readonly el = this.part.el;
  private count = 0;
  private open = false;

  constructor(private readonly onPress: () => void) {
    this.draw();
  }

  setCount(count: number): void {
    this.count = count;
    this.draw();
  }

  setOpen(open: boolean): void {
    this.open = open;
    this.draw();
  }

  private draw(): void {
    this.part.draw(
      <IconButton
        className="trash-button"
        label="휴지통"
        tooltip={trashButtonTitle(this.count)}
        icon={<Stroke path={CAN} />}
        aria-pressed={this.open}
        preventFocusOnPress
        onClick={this.onPress}
      />,
    );
  }
}

export class ReactUpdateButton implements Public<UpdateButton> {
  private readonly part = island(null, "tn-grow");
  readonly el = this.part.el;

  constructor(
    private readonly onPress: () => void,
    private readonly onShown: (shown: boolean) => void,
  ) {}

  show(version: string): void {
    const words = `업데이트 ${version}`;
    this.part.draw(
      <Button
        className="tn-wide update-button"
        size="sm"
        sizing="compact"
        // The row's width cuts a long version short; the whole of it is here.
        title={words}
        startIcon={<Stroke path={ARROW} />}
        preventFocusOnPress
        onClick={this.onPress}
      >
        <span className="tn-cut update-label">{words}</span>
      </Button>,
    );
    this.onShown(true);
  }

  hide(): void {
    this.part.draw(null);
    this.onShown(false);
  }
}

export class ReactSidebarToggle implements Public<SidebarToggle> {
  private readonly part = island(null, "sidebar-toggle-box");
  readonly el = this.part.el;
  private readonly name: string;
  private readonly expanded: boolean;
  private shortcut: string | null | undefined;
  private update = false;

  constructor(
    role: "collapse" | "expand",
    private readonly onPress: () => void,
  ) {
    this.name = TOGGLE_NAMES[role];
    this.expanded = role === "collapse";
    this.draw();
  }

  focus(): void {
    this.el.querySelector("button")?.focus();
  }

  setShortcut(shortcut: string | null | undefined): void {
    this.shortcut = shortcut;
    this.draw();
  }

  /** Only on the button that expands: with the sidebar open the update button is in view. */
  setUpdate(waiting: boolean): void {
    if (this.expanded) return;
    this.update = waiting;
    this.draw();
  }

  private draw(): void {
    const suffix = this.update ? " · 업데이트 있음" : "";
    this.part.draw(
      <IconButton
        className={this.update ? "sidebar-toggle has-update" : "sidebar-toggle"}
        size="sm"
        label={this.name + suffix}
        tooltip={withKeys(this.name, this.shortcut) + suffix}
        icon={<Stroke path={PANEL} />}
        dot={this.update}
        aria-expanded={this.expanded}
        preventFocusOnPress
        onClick={this.onPress}
      />,
    );
  }
}
