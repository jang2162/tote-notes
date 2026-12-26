/** The values the shipped app must keep (docs/superpowers/specs/2026-10-25-tote-notes-mac-distribution-design.md):
 * one place guards them so a config edit that would break the release or the updates fails here. */

import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const json = (path: string) => JSON.parse(readFileSync(join(ROOT, path), "utf8"));
const conf = json("src-tauri/tauri.conf.json");
const dev = json("src-tauri/tauri.dev.conf.json");

describe("the release config", () => {
  it("names the app Tote Notes, com.develma.totenotes, and the debug build apart from it", () => {
    // Fixed once released: a new identifier makes an update look like another app.
    expect(conf.identifier).toBe("com.develma.totenotes");
    expect(conf.productName).toBe("Tote Notes");
    // `Contents/MacOS/tote`: the `tote` script in the bundle runs it by that name
    // (src-tauri/resources/tote), and the update relaunches it (src-tauri/src/app/update.rs).
    expect(conf.mainBinaryName).toBe("tote");
    // Apart, so the debug app and the installed one never take each other's single instance.
    expect(dev.identifier).toBe("com.develma.totenotes.dev");
    expect(dev.productName).toBe("Tote Notes Dev");
    expect(dev.mainBinaryName).toBeUndefined();
  });

  it("looks for the bundles under the app's name and releases them without spaces", () => {
    const workflow = readFileSync(join(ROOT, ".github/workflows/release-macos.yml"), "utf8");
    const name = conf.productName;
    expect(workflow).toContain(`app="$BUNDLE/macos/${name}.app"`);
    expect(workflow).toContain(`dmg="$BUNDLE/dmg/${name}_\${VERSION}_universal.dmg"`);
    expect(workflow).toContain(`TAR_PATH=$BUNDLE/macos/${name}.app.tar.gz`);
    // GitHub turns a space in an asset name into a dot, and latest.json would point at nothing.
    const base = /base="([^"]*)"/.exec(workflow)?.[1];
    expect(base).toBe(`${name.replaceAll(" ", "-")}_\${VERSION}_universal`);
    // The update archive is uploaded under the name latest.json points at; the check of the
    // uploaded list only sees what was uploaded, so a wrong address would be published.
    const named = (pattern: RegExp) => pattern.exec(workflow)?.[1].replaceAll("$base", base!);
    const archive = `Tote-Notes_\${VERSION}_universal.app.tar.gz`;
    expect(named(/cp "\$TAR_PATH" "\$out\/([^"]*)"/)).toBe(archive);
    expect(named(/cp "\$TAR_PATH\.sig" "\$out\/([^"]*)"/)).toBe(`${archive}.sig`);
    expect(
      named(
        /--url "https:\/\/github\.com\/\$GITHUB_REPOSITORY\/releases\/download\/\$GITHUB_REF_NAME\/([^"]*)"/,
      ),
    ).toBe(archive);
    expect(named(/--sig "\$out\/([^"]*)"/)).toBe(`${archive}.sig`);
  });

  it("runs every action at a commit and lets only the publishing job write", () => {
    const read = (name: string) => readFileSync(join(ROOT, ".github/workflows", name), "utf8");
    for (const name of ["release-macos.yml", "ci.yml"]) {
      const uses = [...read(name).matchAll(/uses: (.+)$/gm)].map((m) => m[1]);
      expect(uses.length).toBeGreaterThan(0);
      // A tag can be moved to other code, which would get the job's secrets and token.
      for (const action of uses) expect(action).toMatch(/^[\w./-]+@[0-9a-f]{40} # v\d/);
    }
    const [before, publish] = read("release-macos.yml").split(/^ {2}publish:$/m);
    expect(before).not.toContain("contents: write");
    expect(publish).toContain("contents: write");
    expect(publish).not.toContain("actions/checkout");
  });

  it("builds a tag only once ci passed on its commit", () => {
    const workflow = readFileSync(join(ROOT, ".github/workflows/release-macos.yml"), "utf8");
    expect(workflow).toMatch(/^ {2}macos:\n {4}needs: gate$/m);
    expect(workflow).toMatch(/^ {2}publish:\n {4}needs: macos$/m);
    const step = /- name: 태그 커밋의 ci 통과 확인\n[^]*? {8}run: \|\n((?: {10}.*\n|\n)+)/.exec(
      workflow,
    )![1];
    // `gh` gives one answer per call, the last one from then on; `sleep` does not wait.
    const gate = (...answers: string[]) => {
      const dir = mkdtempSync(join(tmpdir(), "tote-gate-"));
      try {
        writeFileSync(join(dir, "answers"), answers.map((a) => `${a}\n`).join(""));
        const gh = `#!/bin/bash\ncd "${dir}"; echo x >> calls; n=$(grep -c x calls)\nsed -n "$n{p;q;}; \\$p" answers\n`;
        writeFileSync(join(dir, "gh"), gh, { mode: 0o755 });
        writeFileSync(join(dir, "sleep"), "#!/bin/bash\n", { mode: 0o755 });
        const env = { ...process.env, PATH: `${dir}${delimiter}${process.env.PATH}` };
        return spawnSync("bash", ["-e", "-c", step], { env, encoding: "utf8" }).status;
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    };
    expect(gate("completed success url")).toBe(0);
    // The tag went up while ci ran, or before its run was there.
    expect(gate("none none ", "in_progress none url", "completed success url")).toBe(0);
    expect(gate("completed failure url")).toBe(1);
    expect(gate("in_progress none url", "completed cancelled url")).toBe(1);
    expect(gate("none none ")).toBe(1);
  });

  it("builds a preview and a stable version with the same screens", () => {
    // Which parts React draws is the code's to say (src/ui/react-parts.ts), whatever the version.
    const read = (path: string) => readFileSync(join(ROOT, path), "utf8");
    for (const path of [".github/workflows/release-macos.yml", "package.json"])
      expect(read(path), path).not.toContain("REACT_PARTS");
  });

  it("publishes a preview as a prerelease that leaves the latest release alone", () => {
    const workflow = readFileSync(join(ROOT, ".github/workflows/release-macos.yml"), "utf8");
    const step = /- name: 릴리스 공개\n[^]*? {8}run: \|\n((?: {10}.*\n|\n)+)/.exec(workflow)![1];
    /** The commands the step gives `gh`, with no release of the tag there yet. */
    const publish = (version: string) => {
      const dir = mkdtempSync(join(tmpdir(), "tote-publish-"));
      try {
        mkdirSync(join(dir, "release"));
        writeFileSync(join(dir, "release/latest.json"), "{}");
        const gh = `#!/bin/bash\necho "$*" >> "${dir}/calls"\ncase "$*" in *isDraft*) exit 1 ;; *assets*) echo latest.json ;; esac\n`;
        writeFileSync(join(dir, "gh"), gh, { mode: 0o755 });
        writeFileSync(join(dir, "sha256sum"), "#!/bin/bash\n", { mode: 0o755 });
        const env = {
          ...process.env,
          PATH: `${dir}${delimiter}${process.env.PATH}`,
          RUNNER_TEMP: dir,
          GITHUB_REF_NAME: `v${version}`,
          VERSION: version,
        };
        const run = spawnSync("bash", ["-e", "-c", step], { cwd: dir, env, encoding: "utf8" });
        expect(run.status, run.stderr).toBe(0);
        return readFileSync(join(dir, "calls"), "utf8").trimEnd().split("\n");
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    };
    const preview = publish("0.11.0-preview.1");
    expect(preview.at(-1)).toBe(
      "release edit v0.11.0-preview.1 --draft=false --prerelease --latest=false",
    );
    // The same files as a stable one, latest.json with them.
    expect(preview.find((call) => call.startsWith("release create"))).toContain(
      "release/latest.json",
    );
    expect(publish("0.11.0").at(-1)).toBe(
      "release edit v0.11.0 --draft=false --prerelease=false --latest",
    );
  });

  it("bundles a DMG under the hardened runtime for macOS 13", () => {
    expect(conf.bundle.targets).toEqual(expect.arrayContaining(["app", "dmg"]));
    expect(conf.bundle.macOS.hardenedRuntime).toBe(true);
    expect(conf.bundle.macOS.minimumSystemVersion).toBe("13.0");
    // The workflow turns it on with --config; set here, every local build without the update
    // key would fail.
    expect(conf.bundle.createUpdaterArtifacts).not.toBe(true);
  });

  it("asks for no entitlements under the hardened runtime", () => {
    // A tote bundle signed ad hoc with the runtime on starts, takes a `tote` command through the
    // single instance and logs no refusal without any: the app is not sandboxed, and WebKit runs
    // the page's JavaScript and WebAssembly in its own process. Add one only for a thing that is
    // refused, with the refusal it fixes.
    expect(conf.bundle.macOS.entitlements).toBeUndefined();
  });

  it("offers tote in Finder for the text it colours, without taking another app's files", () => {
    // Every extension a bundled language claims: tote edits any file that is not media or a PDF
    // (`kind_for`, src-tauri/src/workspace/memo.rs), and these are the ones it highlights.
    // Left out: `.plist`, most of them binary, and `.ts`·`.mts`, which macOS takes for video
    // (public.mpeg-2-transport-stream, public.avchd-mpeg-2-transport-stream) whatever is inside —
    // a TypeScript `.ts` gets that type too, so naming either would offer tote for every such
    // video. tote still opens them when the person picks it.
    const languages = json("src-tauri/resources/extensions/tote.languages/package.json").contributes
      .languages as { extensions?: string[] }[];
    const claimed = new Set(languages.flatMap((l) => (l.extensions ?? []).map((e) => e.slice(1))));
    for (const left of ["plist", "ts", "mts"]) claimed.delete(left);
    // The bundler turns these extensions into content types (`extension_to_uti` in tauri-utils)
    // and writes them into the same entry, and macOS ignores an entry's extensions once it names
    // content types: they are named as types in an entry of their own.
    const typed: Record<string, string> = {
      txt: "public.plain-text",
      html: "public.html",
      htm: "public.html",
      json: "public.json",
      xml: "public.xml",
      svg: "public.svg-image",
    };
    const [byExtension, byType] = conf.bundle.fileAssociations;
    expect(byExtension.contentTypes).toBeUndefined();
    expect(byExtension.ext.filter((e: string) => e in typed)).toEqual([]);
    expect(byType.ext).toEqual([]);
    expect(new Set(byType.contentTypes)).toEqual(new Set(Object.values(typed)));
    expect(new Set([...byExtension.ext, ...Object.keys(typed)])).toEqual(claimed);
    for (const association of conf.bundle.fileAssociations) {
      // Alternate: listed under 「다음으로 열기」, never made the default over the person's choice.
      expect(association).toMatchObject({ role: "Editor", rank: "Alternate" });
    }
  });

  it("keeps the page's connections to the app itself", () => {
    // Update checks leave from Rust; the page never talks to github.com.
    expect(conf.app.security.csp["connect-src"]).toBe("ipc: http://ipc.localhost tote-file:");
  });

  it("checks for updates at the releases' latest.json, signed for the version announced", () => {
    const updater = conf.plugins.updater;
    expect(updater.endpoints).toEqual([
      "https://github.com/jang2162/tote-notes/releases/latest/download/latest.json",
    ]);
    // Without it, an old signed bundle could be announced under a higher version.
    expect(updater.requireSignedVersion).toBe(true);
    // The placeholder until the key is made (docs/guides/release-macos.md); the release fails on it.
    expect(updater.pubkey).toBeTruthy();
  });

  it("gives the page no updater or process permission", () => {
    // The check, the download and the restart are Rust's (src-tauri/src/app/update.rs). The page
    // gets the dialog and, for the title bar tabs, window drag and zoom, and nothing of the two.
    expect(json("src-tauri/capabilities/default.json").permissions).toEqual([
      "core:default",
      "dialog:allow-open",
      "core:window:allow-start-dragging",
      "core:window:allow-toggle-maximize",
    ]);
  });

  it("leaves no trace of the old identifier outside the dated history", () => {
    // Plans, specs and reports under docs/superpowers are history and keep the name they had.
    // Put together so this file does not match itself; `[._]` takes the socket's spelling too.
    const old = ["dev", "tote", "note"].join("[._]");
    let found = "";
    try {
      found = execFileSync("git", ["grep", "-nE", old, "--", ".", ":!docs/superpowers"], {
        cwd: ROOT,
        encoding: "utf8",
      });
    } catch (error) {
      // git grep exits 1 when nothing matches.
      if ((error as { status?: number }).status !== 1) throw error;
    }
    expect(found).toBe("");
  });
});
