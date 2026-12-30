import * as assert from "node:assert/strict";
import { describe, it } from "node:test";
import { EmbeddedLanguage, findScriptBlock, ScriptBlock } from "./scriptBlock";

/** Searches the script block at the position marked with "§" in the given document. */
function find(document: string, defaultLanguage: EmbeddedLanguage = "shellscript"): ScriptBlock | undefined {
    const lines = document.split("\n");
    const line = lines.findIndex((text) => text.includes("§"));
    assert.notEqual(line, -1, "The document has no cursor.");
    const character = lines[line].indexOf("§");
    lines[line] = lines[line].replace("§", "");
    return findScriptBlock(lines, line, character, defaultLanguage);
}

describe("findScriptBlock", () => {
    it("returns the position and the unindented text of the script", () => {
        assert.deepEqual(find("root: True\nbuildScript: |\n    if true; then\n        ec§ho\n    fi\npackageScript: |\n    cp"), {
            language: "shellscript",
            firstLine: 2,
            indent: 4,
            text: "if true; then\n    echo\nfi",
        });
    });

    it("finds scripts in nested mappings", () => {
        const block = find("multiPackage:\n    foo:\n        buildScript: |\n            ma§ke\n    bar:\n        root: True");
        assert.equal(block?.text, "make");
        assert.equal(block?.indent, 12);
    });

    it("keeps empty lines inside of the script", () => {
        assert.equal(find("buildScript: |\n    a\n\n    b§")?.text, "a\n\nb");
    });

    describe("keys", () => {
        for (const key of ["checkoutScript", "buildScript", "packageScript", "checkoutSetup", "buildSetup", "packageSetup", "fingerprintScript"]) {
            it(`recognizes ${key}`, () => {
                assert.equal(find(`${key}: |\n    x§`)?.text, "x");
            });
        }

        it("ignores other keys", () => {
            assert.equal(find("description: |\n    x§"), undefined);
            assert.equal(find("myBuildScript: |\n    x§"), undefined);
        });

        it("ignores scripts that are not block scalars", () => {
            assert.equal(find("buildScript: ma§ke"), undefined);
            assert.equal(find("buildScript:\n    ma§ke"), undefined);
        });
    });

    describe("language", () => {
        it("uses the default language for keys without suffix", () => {
            assert.equal(find("buildScript: |\n    x§", "python")?.language, "python");
        });

        const suffixes: [string, EmbeddedLanguage, EmbeddedLanguage][] = [
            ["Bash", "shellscript", "python"],
            ["Pwsh", "powershell", "shellscript"],
            ["Python", "python", "shellscript"],
        ];
        for (const [suffix, language, defaultLanguage] of suffixes) {
            it(`prefers the suffix ${suffix} over the default language`, () => {
                assert.equal(find(`buildScript${suffix}: |\n    x§`, defaultLanguage)?.language, language);
            });
        }
    });

    describe("header", () => {
        for (const indicator of ["|", ">", "|-", "|+", ">-", "| # comment"]) {
            it(`accepts "${indicator}"`, () => {
                assert.equal(find(`buildScript: ${indicator}\n    x§`)?.text, "x");
            });
        }

        for (const indicator of ["|2", "|2-", "|-2"]) {
            it(`respects the indentation indicator of "${indicator}"`, () => {
                const block = find(`buildScript: ${indicator}\n    x§`);
                assert.equal(block?.indent, 2);
                assert.equal(block?.text, "  x");
            });
        }

        it("applies the indentation indicator relative to the key", () => {
            assert.equal(find("foo:\n  buildScript: |2\n      x§")?.indent, 4);
        });
    });

    describe("cursor", () => {
        it("is outside of the script on the header line and after the script", () => {
            assert.equal(find("buildScript: |§\n    x"), undefined);
            assert.equal(find("buildScript: |\n    x\nroot: Tr§ue"), undefined);
        });

        it("is outside of the script if it is left of the script's indentation", () => {
            assert.equal(find("buildScript: |\n  §  x"), undefined);
        });

        it("uses its column as indentation of an empty script", () => {
            assert.deepEqual(find("buildScript: |\n    §"), { language: "shellscript", firstLine: 1, indent: 4, text: "" });
        });

        it("may be on an empty line after the script if it is indented", () => {
            assert.equal(find("buildScript: |\n    x\n    §")?.text, "x\n");
            assert.equal(find("buildScript: |\n    x\n§"), undefined);
        });
    });
});
