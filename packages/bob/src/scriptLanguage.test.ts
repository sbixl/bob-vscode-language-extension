import * as assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import type { ScriptLanguage } from "./model/scriptLanguage";
import { resolveScriptLanguage } from "./scriptLanguage";

const RECIPE = "recipes/foo.yaml";

describe("resolveScriptLanguage", () => {
    let project: string;

    beforeEach(async () => {
        project = await fs.mkdtemp(path.join(os.tmpdir(), "bob-test-"));
    });

    afterEach(async () => {
        await fs.rm(project, { recursive: true, force: true });
    });

    /** Creates the given files in the project and checks the language of one of them. */
    async function check(files: Record<string, string>, file: string, expected: ScriptLanguage | undefined): Promise<void> {
        for (const [name, content] of Object.entries(files)) {
            const target = path.join(project, name);
            await fs.mkdir(path.dirname(target), { recursive: true });
            await fs.writeFile(target, content);
        }
        assert.equal(await resolveScriptLanguage(path.join(project, file)), expected);
    }

    describe("project detection", () => {
        it("ignores a recipes directory without any other Bob file", () => check({ [RECIPE]: "" }, RECIPE, undefined));

        for (const marker of ["config.yaml", "default.yaml", "classes/a.yaml"]) {
            it(`recognizes a project by ${marker}`, () => check({ [RECIPE]: "", [marker]: "" }, RECIPE, "bash"));
        }

        it("ignores files outside of the Bob directories", () => check({ [RECIPE]: "", "config.yaml": "", "other/x.yaml": "" }, "other/x.yaml", undefined));

        it("ignores hidden files and other extensions", async () => {
            await check({ [RECIPE]: "", "config.yaml": "", "recipes/.x.yaml": "" }, "recipes/.x.yaml", undefined);
            await check({ "recipes/x.yml": "" }, "recipes/x.yml", undefined);
        });

        it("finds recipes in subdirectories", () => check({ "config.yaml": "scriptLanguage: python", "recipes/a/b.yaml": "" }, "recipes/a/b.yaml", "python"));

        it("uses the default language for config files", () => check({ [RECIPE]: "", "config.yaml": "scriptLanguage: python", "default.yaml": "" }, "default.yaml", "python"));
    });

    describe("recipes and classes", () => {
        it("prefers the recipe over its classes and the project", () =>
            check({ "config.yaml": "scriptLanguage: bash", [RECIPE]: "scriptLanguage: PowerShell\ninherit: [a]", "classes/a.yaml": "scriptLanguage: python" }, RECIPE, "PowerShell"));

        it("prefers classes over the project", () =>
            check({ "config.yaml": "scriptLanguage: PowerShell", [RECIPE]: "inherit: [a]", "classes/a.yaml": "scriptLanguage: python" }, RECIPE, "python"));

        it("uses the last inherited class", () =>
            check({ [RECIPE]: "inherit: [a, b]", "classes/a.yaml": "scriptLanguage: python", "classes/b.yaml": "scriptLanguage: PowerShell" }, RECIPE, "PowerShell"));

        it("prefers a class over the classes it inherits", () =>
            check({ [RECIPE]: "inherit: [a]", "classes/a.yaml": "inherit: [b]\nscriptLanguage: python", "classes/b.yaml": "scriptLanguage: PowerShell" }, RECIPE, "python"));

        it("visits each class only once", () =>
            check({ [RECIPE]: "inherit: [a, b, a]", "classes/a.yaml": "scriptLanguage: python", "classes/b.yaml": "scriptLanguage: PowerShell" }, RECIPE, "PowerShell"));

        it("finds classes in namespaces", () => check({ [RECIPE]: "inherit: ['a::b']", "classes/a/b.yaml": "scriptLanguage: python" }, RECIPE, "python"));

        it("resolves the language of a class from its hierarchy", () =>
            check({ [RECIPE]: "", "classes/a.yaml": "inherit: [b]", "classes/b.yaml": "scriptLanguage: python" }, "classes/a.yaml", "python"));

        it("tolerates cyclic and missing classes", () =>
            check({ [RECIPE]: "inherit: [a, missing]", "classes/a.yaml": "inherit: [b]", "classes/b.yaml": "inherit: [a]\nscriptLanguage: python" }, RECIPE, "python"));

        it("ignores invalid languages", () => check({ "config.yaml": "scriptLanguage: python", [RECIPE]: "scriptLanguage: ruby" }, RECIPE, "python"));

        it("tolerates syntax errors, e.g. while typing", () => check({ "config.yaml": "", [RECIPE]: "scriptLanguage: python\nfoo: [" }, RECIPE, "python"));

        it("applies inheritPrepend before and inheritAppend after the classes of the recipe", async () => {
            const classes = { "classes/a.yaml": "scriptLanguage: python", "classes/b.yaml": "scriptLanguage: PowerShell" };
            await check({ ...classes, "config.yaml": "inheritPrepend: [a]", [RECIPE]: "inherit: [b]" }, RECIPE, "PowerShell");
            await check({ ...classes, "config.yaml": "inheritAppend: [a]", [RECIPE]: "inherit: [b]" }, RECIPE, "python");
        });
    });

    describe("multiPackage", () => {
        it("uses the common language of all packages", () =>
            check({ "config.yaml": "", [RECIPE]: "multiPackage:\n  a: {scriptLanguage: python}\n  b: {scriptLanguage: python}" }, RECIPE, "python"));

        it("uses the language of the top level if the packages disagree", () =>
            check({ "config.yaml": "", [RECIPE]: "scriptLanguage: PowerShell\nmultiPackage:\n  a: {scriptLanguage: python}\n  b: {scriptLanguage: bash}" }, RECIPE, "PowerShell"));

        it("inherits the language of the enclosing level", () => check({ "config.yaml": "", [RECIPE]: "scriptLanguage: python\nmultiPackage:\n  a:\n  b: {root: True}" }, RECIPE, "python"));
    });

    describe("layers", () => {
        /** Two layers that append classes with different languages. The one that Bob parses last wins. */
        const layers = {
            [RECIPE]: "",
            "layers/a/config.yaml": "inheritAppend: [a]",
            "layers/a/classes/a.yaml": "scriptLanguage: python",
            "layers/b/config.yaml": "inheritAppend: [b]",
            "layers/b/classes/b.yaml": "scriptLanguage: PowerShell",
        };
        /** A layer "a" that uses the class of its sub-layer "sub". */
        const withSubLayer = (directory: string) => ({
            [RECIPE]: "inherit: [sub]",
            "layers/a/config.yaml": "layers: [sub]",
            [`${directory}/classes/sub.yaml`]: "scriptLanguage: python",
        });

        it("follows the order in config.yaml", async () => {
            await check({ ...layers, "config.yaml": "layers: [a, b]" }, RECIPE, "PowerShell");
            await check({ "config.yaml": "layers: [b, a]" }, RECIPE, "python");
        });

        it("accepts SCM specifications", () => check({ ...layers, "config.yaml": "layers:\n  - name: a\n    scm: git\n    url: foo" }, RECIPE, "python"));

        it("applies the settings of the project last", () =>
            check({ ...layers, "config.yaml": "layers: [a, b]\ninheritAppend: [c]", "classes/c.yaml": "scriptLanguage: bash" }, RECIPE, "bash"));

        it("ignores layers that are not configured", () => check({ ...layers, "config.yaml": "layers: [a]" }, RECIPE, "python"));

        it("ignores missing layers and invalid names", () => check({ ...layers, "config.yaml": "layers: [missing, a, ../layers/b]" }, RECIPE, "python"));

        it("uses the default language of the layer that contains the recipe", () =>
            check({ [RECIPE]: "", "config.yaml": "scriptLanguage: python\nlayers: [a]", "layers/a/config.yaml": "scriptLanguage: PowerShell", "layers/a/recipes/x.yaml": "" }, "layers/a/recipes/x.yaml", "PowerShell"));

        it("treats a layer that is not configured as a project of its own", () =>
            check({ ...layers, "config.yaml": "layers: [a]", "layers/b/recipes/x.yaml": "" }, "layers/b/recipes/x.yaml", "PowerShell"));

        it("finds nested sub-layers before Bob 0.25", async () => {
            await check({ ...withSubLayer("layers/a/layers/sub"), "config.yaml": "bobMinimumVersion: '0.24'\nlayers: [a]" }, RECIPE, "python");
            await check({ "config.yaml": "layers: [a]" }, RECIPE, "python");
        });

        it("finds sub-layers next to each other with managed layers", async () => {
            await check({ ...withSubLayer("layers/sub"), "config.yaml": "bobMinimumVersion: '0.25'\nlayers: [a]" }, RECIPE, "python");
            await check({ "config.yaml": "bobMinimumVersion: '1.0'\nlayers: [a]" }, RECIPE, "python");
            await check({ "config.yaml": "policies: {managedLayers: true}\nlayers: [a]" }, RECIPE, "python");
            await check({ "config.yaml": "bobMinimumVersion: '1.0'\npolicies: {managedLayers: false}\nlayers: [a]" }, RECIPE, "bash");
        });

        it("tolerates layers that name each other", () =>
            check({ [RECIPE]: "", "config.yaml": "bobMinimumVersion: '1.0'\nlayers: [a]", "layers/a/config.yaml": "layers: [b]", "layers/b/config.yaml": "layers: [a]" }, RECIPE, "bash"));
    });
});
