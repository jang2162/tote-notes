import { type UILabels, UIProvider, UIScope } from "@develma/ui";
import type { ReactNode } from "react";
import { I18nProvider } from "react-aria-components";

export type RootLabels = Partial<UILabels>;

/** A setting goes back to its default with 「초기화」, as everywhere in the app. */
const LABELS: RootLabels = { reset: "초기화" };

/** What every React part sits in. The density goes on the part's own box, not on `<html>`: it is
 * also how styles.css tells a React part from the rest (`[data-ui-density]`). */
export function Root({
  className,
  labels,
  children,
}: {
  className?: string;
  /** What the parts say by themselves here, over `LABELS`. */
  labels?: RootLabels;
  children: ReactNode;
}) {
  return (
    <I18nProvider locale="ko-KR">
      <UIScope density="compact" lock className={className}>
        <UIProvider toastRegion={false} labels={labels ? { ...LABELS, ...labels } : LABELS}>
          {children}
        </UIProvider>
      </UIScope>
    </I18nProvider>
  );
}
