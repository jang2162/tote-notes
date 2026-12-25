import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { parseReactParts, REACT_PARTS } from "../src/ui/react-parts.ts";
import { builtProblem, partsFor } from "./react-parts.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PREVIEW = "0.11.0-preview.1";
const STABLE = "0.11.0";

it("turns every part on in a preview and none in a stable version", () => {
  expect(parseReactParts(partsFor(PREVIEW))).toEqual(new Set(REACT_PARTS));
  for (const version of [STABLE, "0.10.0", "0.11.0-beta.1"]) expect(partsFor(version)).toBe("");
});

describe("the page as the release builds it", () => {
  const dir = mkdtempSync(join(tmpdir(), "tote-react-parts-"));
  const dist = (version: string) => join(dir, version);
  beforeAll(() => {
    for (const version of [PREVIEW, STABLE]) {
      const env = { ...process.env };
      delete env.VITE_REACT_PARTS;
      const said = execFileSync("node", ["scripts/react-parts.ts", version], {
        cwd: ROOT,
        encoding: "utf8",
      });
      const [, parts] = /^VITE_REACT_PARTS=(.*)\n$/.exec(said) ?? [];
      if (parts) env.VITE_REACT_PARTS = parts;
      execFileSync(
        "node",
        ["node_modules/vite/bin/vite.js", "build", "--outDir", dist(version), "--logLevel=error"],
        { cwd: ROOT, env },
      );
    }
  }, 180_000);
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("holds the parts in a preview alone", () => {
    expect(builtProblem(PREVIEW, dist(PREVIEW))).toBeNull();
    expect(builtProblem(STABLE, dist(STABLE))).toBeNull();
    // And it tells one from the other.
    expect(builtProblem(STABLE, dist(PREVIEW))).toContain("켜져 있다");
    expect(builtProblem(PREVIEW, dist(STABLE))).toContain("꺼져 있다");
  });
});

it("is asked by the release workflow before the build, whatever kind of run, and after it", () => {
  const workflow = readFileSync(join(ROOT, ".github/workflows/release-macos.yml"), "utf8");
  const steps = workflow.split(/^ {6}- /m);
  const at = (text: string) => steps.findIndex((step) => step.includes(text));
  const set = at('node scripts/react-parts.ts "$VERSION" >> "$GITHUB_ENV"');
  const check = at('node scripts/react-parts.ts "$VERSION" dist');
  const builds = steps.flatMap((step, i) => (step.includes("run: pnpm build:mac") ? [i] : []));
  expect(builds).toHaveLength(2);
  expect(set).toBeGreaterThan(0);
  expect(set).toBeLessThan(builds[0]);
  expect(check).toBeGreaterThan(builds[1]);
  for (const step of [steps[set], steps[check]]) {
    expect(step).not.toMatch(/^ {8}if:/m);
    // The runner's shell goes by the last command of a pipe: a failure before it would pass.
    expect(step).not.toMatch(/run: .* \| /);
  }
});
