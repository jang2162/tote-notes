import type { Compared } from "../app/docs";

/** What the window of 「비교…」 draws (src/ui-react/compare.tsx; the plain screens have none). */
export interface ComparedView extends Compared {
  name: string;
  /** The file changed while the window was open: what it shows is not what was there at first. */
  again: boolean;
  /** There is nothing left to compare or to answer: the window goes. */
  over: boolean;
}
