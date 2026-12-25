/** Which parts a release draws with React (react design spec 「스위치」): every one in a preview, for
 * the person to look at before they are turned on for good, and none in a stable version.
 *   node scripts/react-parts.ts <version>          prints `VITE_REACT_PARTS=…` for the build, or nothing
 *   node scripts/react-parts.ts <version> <dist>   exits 1 unless the page in <dist> was built so
 * The release workflow runs both, a dry run too. */

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { REACT_PARTS } from "../src/ui/react-parts.ts";

/** What `VITE_REACT_PARTS` is for `version`; empty for a stable one. */
export const partsFor = (version: string): string =>
  version.includes("-preview.") ? REACT_PARTS.join(",") : "";

/** What is wrong with the page built into `dist` as that of `version`; null when nothing is. Vite
 * writes the variable's value into the script, and nothing there when it is not set. */
export function builtProblem(version: string, dist: string): string | null {
  const scripts = readdirSync(join(dist, "assets")).filter((name) => name.endsWith(".js"));
  if (scripts.length === 0) return `${dist} 에 빌드한 스크립트가 없다`;
  const on = scripts.some((name) =>
    readFileSync(join(dist, "assets", name), "utf8").includes(REACT_PARTS.join(",")),
  );
  if (on === (partsFor(version) !== "")) return null;
  return on
    ? `정식 버전 ${version} 의 화면에 새 화면이 켜져 있다`
    : `시험 버전 ${version} 의 화면에 새 화면이 꺼져 있다`;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [version, dist] = process.argv.slice(2);
  if (!version) {
    console.error("쓰는 법: node scripts/react-parts.ts <버전> [<dist 폴더>]");
    process.exit(2);
  }
  const parts = partsFor(version);
  if (dist === undefined) {
    if (parts) console.log(`VITE_REACT_PARTS=${parts}`);
  } else {
    const problem = builtProblem(version, dist);
    if (problem) {
      console.error(problem);
      process.exit(1);
    }
    console.log(`${version}: 새 화면 ${parts || "꺼짐"}`);
  }
}
