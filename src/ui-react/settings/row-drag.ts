import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";

import { DRAG_START_PX } from "../../ui/tab-bar";
import { landing, moveItem } from "../../ui/workspace-settings";

interface RowDrag<T> {
  /** The rows in the order they would be left in, while one is dragged. */
  shown: readonly T[];
  /** For the box around the list. */
  handlers: {
    onPointerDownCapture: (event: ReactPointerEvent<HTMLElement>) => void;
    onDragStartCapture: (event: React.DragEvent) => void;
  };
}

/** Drags the rows of the `ReorderList` inside the box by their grips, with pointer events.
 *
 * The part's own mouse drag is HTML5's, which never lands in the app: with `dragDropEnabled` wry
 * takes every drag over the web view for itself (react design spec 「위험」). The part keeps the
 * keyboard's way. Goes once `ReorderList` follows the pointer itself.
 *
 * As in the plain list (`workspacesSection`): the row follows the pointer, the others step aside,
 * and off the list's sides, on Escape or when the window loses focus it goes back. Only the first
 * `movable` rows move or are places to land. */
export function useRowDrag<T>(
  items: readonly T[],
  movable: number,
  onReorder: (items: T[]) => void,
): RowDrag<T> {
  const [shown, setShown] = useState<readonly T[] | null>(null);
  const cancel = useRef<(() => void) | null>(null);
  // The rows read again, or gone: what is dragged is no longer the row it was.
  useEffect(() => () => cancel.current?.(), [items]);

  const onPointerDownCapture = (down: ReactPointerEvent<HTMLElement>) => {
    const grip = (down.target as Element).closest('[slot="drag"]');
    if (down.button !== 0 || !grip) return;
    cancel.current?.();
    const rows = [...down.currentTarget.querySelectorAll<HTMLElement>('[role="row"]')];
    const from = rows.findIndex((row) => row.contains(grip));
    if (from < 0 || from >= movable || rows.length !== items.length) return;
    // As laid out, before any is moved.
    const boxes = rows.map((row) => row.getBoundingClientRect());
    const lowest = boxes[0].top - boxes[from].top;
    const highest = boxes[movable - 1].bottom - boxes[from].bottom;
    const listening = new AbortController();
    let dragging = false;
    let to = from;

    const draw = (dy: number) => {
      const order = moveItem([...rows.keys()], from, to);
      let top = boxes[0].top;
      for (const index of order) {
        const shift = index === from ? dy : top - boxes[index].top;
        rows[index].style.transform = shift ? `translateY(${shift}px)` : "";
        top += boxes[index].height;
      }
    };
    const follow = (event: PointerEvent) => {
      const { left, right } = boxes[from];
      const inside = event.clientX >= left && event.clientX <= right;
      const dy = event.clientY - down.clientY;
      const next = inside ? landing(boxes, from, movable, dy) : from;
      if (next !== to) {
        to = next;
        setShown(moveItem(items, from, to));
      }
      draw(inside ? Math.min(highest, Math.max(lowest, dy)) : 0);
    };
    const finish = (drop: boolean) => {
      listening.abort();
      cancel.current = null;
      if (!dragging) return;
      for (const row of rows) row.style.transform = "";
      rows[from].classList.remove("tn-dragged");
      setShown(null);
      if (drop && to !== from) onReorder(moveItem(items, from, to));
    };
    const ours = (event: PointerEvent) => event.pointerId === down.pointerId;
    const up = (event: PointerEvent) => {
      if (!ours(event)) return;
      if (dragging) follow(event);
      finish(true);
    };
    const move = (event: PointerEvent) => {
      if (!ours(event)) return;
      // Let go where no release was heard: out of the window.
      if (event.buttons === 0) return dragging ? up(event) : finish(false);
      if (!dragging) {
        const far = Math.hypot(event.clientX - down.clientX, event.clientY - down.clientY);
        if (far <= DRAG_START_PX) return;
        dragging = true;
        rows[from].classList.add("tn-dragged");
      }
      follow(event);
    };
    // Before the dialog's own Escape: it stays open.
    const key = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !dragging) return;
      event.preventDefault();
      event.stopPropagation();
      finish(false);
    };
    const listen = { signal: listening.signal };
    window.addEventListener("pointermove", move, listen);
    window.addEventListener("pointerup", up, listen);
    window.addEventListener("pointercancel", () => finish(false), listen);
    window.addEventListener("blur", () => finish(false), listen);
    window.addEventListener("keydown", key, { ...listen, capture: true });
    cancel.current = () => finish(false);
  };

  return {
    shown: shown ?? items,
    handlers: {
      onPointerDownCapture,
      // An HTML5 drag would take the pointer away.
      onDragStartCapture: (event) => {
        event.preventDefault();
        event.stopPropagation();
      },
    },
  };
}
