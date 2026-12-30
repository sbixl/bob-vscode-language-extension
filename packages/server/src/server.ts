import { fileURLToPath } from "node:url";
import { createConnection, DocumentDiagnosticReportKind, InitializeParams, InitializeResult, ProposedFeatures, TextDocumentSyncKind } from "vscode-languageserver/node";
import { resolveScriptLanguage, ScriptLanguage } from "./scriptLanguage";

const connection = createConnection(ProposedFeatures.all);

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

// Listen on the connection
connection.listen();
