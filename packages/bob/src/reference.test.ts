import * as assert from "node:assert/strict";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, beforeEach, describe, it } from "node:test";
import type { BobReference } from "./model/reference";
import { findDefinitions, findReference } from "./reference";

describe("findReference", () => {
    /** Checks the reference at the position that is marked with "^" in the text. */
    function check(marked: string, expected: string | undefined, kind: BobReference["kind"] = "package"): void {
        const offset = marked.indexOf("^");
        const text = marked.replace("^", "");
        const reference = findReference(text, offset);
        assert.equal(reference?.name, expected);
        if (reference) {
            assert.equal(reference.kind, kind);
            assert.equal(text.slice(reference.start, reference.end).replaceAll('"', ""), expected);
        }
    }

    it("finds simple names", () => {
        check("depends:\n    - a\n    - foo::^bar-baz\n    - b", "foo::bar-baz");
        check("depends:\n    - ^foo", "foo");
        check("depends:\n    - foo^", "foo");
        check('depends: [a, "f^oo"]', "foo");
    });

    it("finds names of detailed entries", () => check("depends:\n    - name: f^oo\n      use: [tools]", "foo"));

    it("finds nested dependencies", () => check('depends:\n    - if: !expr |\n        "${A}" == "b"\n      depends:\n          - f^oo', "foo"));

    it("finds dependencies in nested multiPackages", () => check('multiPackage:\n    "":\n        multiPackage:\n            a:\n                depends:\n                    - f^oo', "foo"));

    it("finds inherited classes", () => {
        check("inherit: [a, foo::b^ar]\ndepends: [b]", "foo::bar", "class");
        check("inherit:\n    - f^oo", "foo", "class");
        check("multiPackage:\n    a:\n        inherit: [f^oo]", "foo", "class");
    });

    for (const section of ["checkoutTools", "buildTools", "packageTools", "checkoutToolsWeak", "buildToolsWeak", "packageToolsWeak"]) {
        it(`finds tools in ${section}`, () => check(`${section}: [a, f^oo]`, "foo", "tool"));
    }

    it("finds conditional tools and tools in multiPackages", () => {
        check('buildTools:\n    - name: f^oo\n      if: "$X"', "foo", "tool");
        check("multiPackage:\n    a:\n        buildTools: [f^oo]", "foo", "tool");
    });

    it("ignores everything else", () => {
        check("depends:\n    - name: foo\n      use: [to^ols]", undefined);
        check("depends:\n    - name: foo\n      alias: b^ar", undefined);
        check("depends:\n    # f^oo\n    - bar", undefined);
        check("depends:\n    - name: foo\n      inherit: Fal^se", undefined);
        check("inher^it: [foo]", undefined);
        check("buildScript: |\n    depends:\n        - f^oo", undefined);
        check("^", undefined);
    });

    it("tolerates syntax errors, e.g. while typing", () => check("depends:\n    - f^oo\n    - name: [\n", "foo"));
});

describe("findDefinitions", () => {
    let project: string;

    beforeEach(async () => {
        project = await fs.mkdtemp(path.join(os.tmpdir(), "bob-test-"));
    });

    afterEach(async () => {
        await fs.rm(project, { recursive: true, force: true });
    });

    /** Creates the given files and checks where a package, class or tool is found, given as "file:line:character" with zero-based numbers. */
    async function check(files: Record<string, string>, name: string, expected: string[], from = "recipes/from.yaml", kind: BobReference["kind"] = "package"): Promise<void> {
        for (const [file, content] of Object.entries({ "config.yaml": "", "recipes/from.yaml": "", ...files })) {
            const target = path.join(project, file);
            await fs.mkdir(path.dirname(target), { recursive: true });
            await fs.writeFile(target, content);
        }
        const definitions = await findDefinitions(path.join(project, from), { kind, name });
        const actual = definitions.map(({ file, line, character }) => `${path.relative(project, file).replaceAll(path.sep, "/")}:${line}:${character}`);
        assert.deepEqual(actual, expected);
    }

    it("finds recipes, also in subdirectories and if they are empty", async () => {
        await check({ "recipes/foo.yaml": "root: True" }, "foo", ["recipes/foo.yaml:0:0"]);
        await check({ "recipes/a/b/foo-bar.yaml": "" }, "a::b::foo-bar", ["recipes/a/b/foo-bar.yaml:0:0"]);
    });

    it("finds packages of a multiPackage", async () => {
        const files = { "recipes/a-b/foo.yaml": 'multiPackage:\n    "":\n        root: True\n    x-y:\n    bar:\n        multiPackage:\n            z: {}' };
        await check(files, "a-b::foo", ["recipes/a-b/foo.yaml:1:4"]);
        await check(files, "a-b::foo-x-y", ["recipes/a-b/foo.yaml:3:4"]);
        await check(files, "a-b::foo-bar-z", ["recipes/a-b/foo.yaml:6:12"]);
        // Not a package, because it is only the base of others.
        await check(files, "a-b::foo-bar", []);
    });

    it("distinguishes recipes from multiPackages with a similar name", () => check({ "recipes/foo.yaml": "multiPackage:\n    a:", "recipes/foo-b.yaml": "" }, "foo-b", ["recipes/foo-b.yaml:0:0"]));

    it("finds aliases", async () => {
        await check({ "aliases/foo.yaml": '"target"' }, "foo", ["aliases/foo.yaml:0:0"]);
        await check({ "aliases/bar.yaml": "multiPackage:\n    dev: ${X:-target}-dev" }, "bar-dev", ["aliases/bar.yaml:1:4"]);
    });

    it("finds packages across layers in both directions", async () => {
        const files = { "config.yaml": "layers: [a]", "recipes/top.yaml": "", "layers/a/recipes/foo.yaml": "", "layers/b/recipes/bar.yaml": "" };
        await check(files, "foo", ["layers/a/recipes/foo.yaml:0:0"]);
        await check(files, "top", ["recipes/top.yaml:0:0"], "layers/a/recipes/foo.yaml");
        // This layer is not configured.
        await check(files, "bar", []);
    });

    it("works in classes", () => check({ "classes/c.yaml": "", "recipes/foo.yaml": "" }, "foo", ["recipes/foo.yaml:0:0"], "classes/c.yaml"));

    it("finds classes across layers", async () => {
        const files = { "config.yaml": "layers: [a]", "classes/foo.yaml": "", "recipes/foo.yaml": "", "layers/a/classes/b/c-d.yaml": "", "classes/x.yaml": "" };
        await check(files, "foo", ["classes/foo.yaml:0:0"], undefined, "class");
        await check(files, "b::c-d", ["layers/a/classes/b/c-d.yaml:0:0"], "classes/x.yaml", "class");
        // Classes have no multiPackages.
        await check(files, "foo-bar", [], undefined, "class");
        await check(files, "from", [], undefined, "class");
    });

    it("finds all providers of a tool", async () => {
        const files = {
            "config.yaml": "layers: [a]",
            "recipes/x/one.yaml": "provideTools:\n    other: .\n    foo: usr/bin",
            "recipes/two.yaml": "multiPackage:\n    a:\n        provideTools:\n            foo:\n                path: .\n    b:\n        provideTools: {foo: .}",
            "classes/c.yaml": 'provideTools:\n    "foo": .',
            "layers/a/recipes/three.yaml": "provideTools:\n    foo: .",
            "layers/b/recipes/unused.yaml": "provideTools:\n    foo: .",
            "recipes/.hidden.yaml": "provideTools:\n    foo: .",
            "recipes/user.yaml": "buildTools: [foo]\nprovideTools:\n    foobar: foo",
        };
        await check(files, "foo", ["layers/a/recipes/three.yaml:1:4", "recipes/two.yaml:3:12", "recipes/two.yaml:6:23", "recipes/x/one.yaml:2:4", "classes/c.yaml:1:4"], undefined, "tool");
        await check(files, "missing", [], undefined, "tool");
    });

    it("ignores missing packages, variables and invalid names", async () => {
        for (const name of ["missing", "from-missing", "from-${X}", "..::recipes::from", "../recipes/from", ""]) {
            await check({}, name, []);
        }
    });
});
