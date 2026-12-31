import { fileURLToPath, pathToFileURL } from "node:url";
import { createConnection, DocumentDiagnosticReportKind, InitializeParams, InitializeResult, LocationLink, ProposedFeatures, TextDocuments, TextDocumentSyncKind } from "vscode-languageserver/node";
import { TextDocument } from "vscode-languageserver-textdocument";
import { findDefinitions, findReference, resolveScriptLanguage, ScriptLanguage } from "bob-language-core";

const connection = createConnection(ProposedFeatures.all);
/** Contents of the open documents, including unsaved changes. */
const documents = new TextDocuments(TextDocument);

/** Pending notification about changed files, see onDidChangeWatchedFiles. */
let refreshTimer: NodeJS.Timeout | undefined;

// Custom request of the client. Returns null if the file does not belong to a Bob project.
connection.onRequest("bob/scriptLanguage", async ({ uri }: { uri: string }): Promise<ScriptLanguage | null> => {
    return (await resolveScriptLanguage(fileURLToPath(uri))) ?? null;
});

connection.onInitialize((params: InitializeParams) => {
    console.log("Initializing Bob Language Server...");
    const result: InitializeResult = {
        capabilities: {
            textDocumentSync: TextDocumentSyncKind.Incremental,
            definitionProvider: true,
            diagnosticProvider: {
                interFileDependencies: false,
                workspaceDiagnostics: false,
            },
        },
    };
    return result;
});

connection.onInitialized(() => {
    console.log("Bob Language Server initialized successfully.");
});

// Jumps from an entry of a "depends", "inherit" or tools section to the place that defines the package, class or tool.
connection.onDefinition(async ({ textDocument, position }): Promise<LocationLink[] | null> => {
    const document = documents.get(textDocument.uri);
    const reference = document && findReference(document.getText(), document.offsetAt(position));
    if (!reference) {
        return null;
    }
    const definitions = await findDefinitions(fileURLToPath(textDocument.uri), reference);
    return definitions.map(({ file, line, character }) => {
        const start = { line, character };
        const targetRange = { start, end: start };
        return {
            // Without this range, VS Code would underline only a part of names like "foo::bar-baz".
            originSelectionRange: { start: document.positionAt(reference.start), end: document.positionAt(reference.end) },
            targetUri: pathToFileURL(file).toString(),
            targetRange,
            targetSelectionRange: targetRange,
        };
    });
});

connection.onDidChangeWatchedFiles(() => {
    // Any recipe, class or config file can affect the language of other files. Combine bursts, e.g. a git checkout.
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => {
        void connection.sendNotification("bob/scriptLanguagesChanged");
    }, 200);
});

connection.onDidChangeConfiguration((change) => {
    console.log("Configuration changed:", change.settings);
});

connection.languages.diagnostics.on(async (params) => {
    // Diagnostics are not implemented yet.
    console.log(`Received diagnostics request for ${params.textDocument.uri}`);
    return {
        kind: DocumentDiagnosticReportKind.Full,
        items: [],
    };
});

documents.listen(connection);
// Listen on the connection
connection.listen();
