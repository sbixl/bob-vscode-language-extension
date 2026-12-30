import {
    CancellationToken,
    commands,
    CompletionContext,
    CompletionItem,
    CompletionItemKind,
    CompletionItemProvider,
    CompletionList,
    Disposable,
    languages,
    Position,
    Range,
    TextDocument,
    TextEdit,
    Uri,
    workspace,
} from "vscode";
import { EmbeddedLanguage, findScriptBlock, ScriptBlock } from "./scriptBlock";

/** Default script languages of the Bob YAML languages. */
const DOCUMENT_LANGUAGES: Record<string, EmbeddedLanguage> = {
    "bob-yaml": "shellscript",
    "bob-yaml-powershell": "powershell",
    "bob-yaml-python": "python",
};
/** Extensions of the temporary files. */
const FILE_EXTENSIONS: Record<EmbeddedLanguage, string> = { shellscript: "sh", powershell: "ps1", python: "py" };
/** Time in milliseconds to wait for diagnostics of a script, which may have none. */
const DIAGNOSTICS_TIMEOUT = 10_000;
/** Characters that request completions while typing, in addition to word characters. */
const TRIGGER_CHARACTERS = [".", "-", ":", "$", "/", "\\"];

/**
 * Forwards completion requests inside of scripts to the extensions for the respective language.
 *
 * The language extensions only support real files. That's why the script is written to a temporary file instead of
 * being offered as a virtual document.
 */
class EmbeddedCompletionProvider implements CompletionItemProvider {
    private requestCount = 0;

    /** @param directory Directory for the temporary script files. */
    constructor(private readonly directory: Uri) {}

    async provideCompletionItems(document: TextDocument, position: Position, token: CancellationToken, context: CompletionContext): Promise<CompletionList | undefined> {
        const lines = document.getText().split(/\r?\n/);
        const block = findScriptBlock(lines, position.line, position.character, DOCUMENT_LANGUAGES[document.languageId]);
        if (!block) {
            return undefined;
        }

        // A new name for each request avoids waiting until a changed file has been reloaded.
        const uri = Uri.joinPath(this.directory, `${process.pid}-${this.requestCount++}.${FILE_EXTENSIONS[block.language]}`);
        let script: TextDocument | undefined;
        try {
            await workspace.fs.writeFile(uri, Buffer.from(block.text));
            script = await workspace.openTextDocument(uri);
            if (token.isCancellationRequested) {
                return undefined;
            }
            if (script.languageId !== block.language) {
                script = await languages.setTextDocumentLanguage(script, block.language);
            }

            const scriptPosition = new Position(position.line - block.firstLine, position.character - block.indent);
            const result = await commands.executeCommand<CompletionList | undefined>("vscode.executeCompletionItemProvider", uri, scriptPosition, context.triggerCharacter);
            // VS Code already offers the snippets of the embedded language itself.
            const items = (result?.items ?? []).filter((item) => item.kind !== CompletionItemKind.Snippet);
            return new CompletionList(
                items.map((item) => toYamlItem(item, block)),
                result?.isIncomplete,
            );
        } finally {
            if (script) {
                closeAfterDiagnostics(script);
            }
            await workspace.fs.delete(uri).then(undefined, () => undefined);
        }
    }
}

/**
 * Makes the language extensions close a temporary document, so that they remove their diagnostics from the problems view.
 *
 * VS Code itself keeps the document open for a while. Changing the language has the same effect for the extensions. The
 * PowerShell extension reports diagnostics with a delay and never removes those of an already closed document. That's
 * why the document must not be closed before they have arrived.
 */
function closeAfterDiagnostics(document: TextDocument): void {
    const close = () => {
        clearTimeout(timer);
        listener.dispose();
        if (!document.isClosed) {
            languages.setTextDocumentLanguage(document, "plaintext").then(undefined, () => undefined);
        }
    };
    const listener = languages.onDidChangeDiagnostics(({ uris }) => {
        if (uris.some((uri) => uri.toString() === document.uri.toString()) && languages.getDiagnostics(document.uri).length > 0) {
            close();
        }
    });
    const timer = setTimeout(close, DIAGNOSTICS_TIMEOUT);
}

/** Converts a range of the script into the corresponding range of the YAML document. */
function toYamlRange(range: Range, block: ScriptBlock): Range {
    const convert = (position: Position) => new Position(position.line + block.firstLine, position.character + block.indent);
    return new Range(convert(range.start), convert(range.end));
}

/** Adapts a completion item of the script to the YAML document. Modifies and returns the given item. */
function toYamlItem(item: CompletionItem, block: ScriptBlock): CompletionItem {
    // VS Code also sets the deprecated textEdit, which would take precedence over the converted range.
    item.textEdit = undefined;
    if (item.range instanceof Range) {
        item.range = toYamlRange(item.range, block);
    } else if (item.range) {
        item.range = { inserting: toYamlRange(item.range.inserting, block), replacing: toYamlRange(item.range.replacing, block) };
    }
    // For example the import statements that Pylance adds.
    item.additionalTextEdits = item.additionalTextEdits?.map((edit) => new TextEdit(toYamlRange(edit.range, block), edit.newText.replace(/\n/g, "\n" + " ".repeat(block.indent))));
    // Other commands may refer to the temporary file.
    if (!item.command?.command.startsWith("editor.action.")) {
        item.command = undefined;
    }
    return item;
}

/**
 * Registers the code completion for scripts in Bob YAML files.
 *
 * @param storageUri Storage directory of the extension, in which the temporary script files are created.
 */
export function registerEmbeddedCompletion(storageUri: Uri): Disposable {
    const selector = Object.keys(DOCUMENT_LANGUAGES).map((language) => ({ scheme: "file", language }));
    // The storage may have the scheme "vscode-userdata", which Pylance does not support.
    const directory = Uri.joinPath(storageUri.with({ scheme: "file" }), "embedded");
    return languages.registerCompletionItemProvider(selector, new EmbeddedCompletionProvider(directory), ...TRIGGER_CHARACTERS);
}
