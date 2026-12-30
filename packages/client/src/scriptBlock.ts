/** VS Code language IDs of the supported script languages. */
export type EmbeddedLanguage = "shellscript" | "powershell" | "python";

/** A script embedded in a YAML document. */
export interface ScriptBlock {
    language: EmbeddedLanguage;
    /** First line of the script in the YAML document. */
    firstLine: number;
    /** Number of characters that YAML strips from the beginning of each line. */
    indent: number;
    /** The script as Bob sees it. */
    text: string;
}

/**
 * Matches the line that starts a script, e.g. "buildScriptPwsh: |". Only block scalars are supported.
 *
 * Groups: 1. indentation of the key, 2. language suffix, 3. and 4. explicit indentation indicator, which may be given
 * before ("|2-") or after ("|-2") the chomping indicator.
 */
const HEADER = /^( *)(?:(?:checkout|build|package)(?:Script|Setup)|fingerprintScript)(Bash|Pwsh|Python)? *: *[|>](?:([1-9])[+-]?|[+-]([1-9])?)? *(?: #.*)?$/;

/** Languages of the key suffixes, which take precedence over the default language of the document. */
const SUFFIX_LANGUAGES: Record<string, EmbeddedLanguage> = { Bash: "shellscript", Pwsh: "powershell", Python: "python" };

/** Returns the number of leading whitespace characters. */
function indentOf(line: string): number {
    return line.length - line.trimStart().length;
}

/**
 * Finds the script block that contains the given position.
 *
 * @param lines All lines of the YAML document.
 * @param defaultLanguage Language of scripts whose key has no language suffix.
 * @returns undefined if the position is not inside of a script.
 */
export function findScriptBlock(lines: string[], line: number, character: number, defaultLanguage: EmbeddedLanguage): ScriptBlock | undefined {
    // On an empty line only the cursor position tells whether it still belongs to the script.
    let minIndent = lines[line].trim() ? indentOf(lines[line]) : character;

    for (let i = line - 1; i >= 0 && minIndent > 0; i--) {
        const header = HEADER.exec(lines[i]);
        const keyIndent = indentOf(lines[i]);
        if (header && keyIndent < minIndent) {
            const block = readBlock(lines, i, keyIndent, Number(header[3] ?? header[4] ?? 0), character);
            return character >= block.indent ? { ...block, language: header[2] ? SUFFIX_LANGUAGES[header[2]] : defaultLanguage } : undefined;
        }
        if (lines[i].trim()) {
            minIndent = Math.min(minIndent, keyIndent);
        }
    }
    return undefined;
}

/**
 * Reads the script that follows a header line.
 *
 * @param header Line number of the header.
 * @param keyIndent Indentation of the key in the header line.
 * @param explicitIndent Indentation indicator of the header, relative to the key, or 0 to detect the indentation from the
 * first line with text.
 * @param character Cursor position, used as indentation as long as the script is empty.
 */
function readBlock(lines: string[], header: number, keyIndent: number, explicitIndent: number, character: number): Omit<ScriptBlock, "language"> {
    const firstLine = header + 1;
    let end = firstLine;
    while (end < lines.length && (!lines[end].trim() || indentOf(lines[end]) > keyIndent)) {
        end++;
    }

    const content = lines.slice(firstLine, end);
    const firstText = content.find((text) => text.trim());
    const indent = explicitIndent ? keyIndent + explicitIndent : firstText !== undefined ? indentOf(firstText) : character;
    return { firstLine, indent, text: content.map((text) => text.slice(indent)).join("\n") };
}
