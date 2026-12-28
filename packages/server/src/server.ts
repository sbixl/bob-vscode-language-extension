import { createConnection, InitializeParams, InitializeResult, ProposedFeatures, TextDocumentSyncKind, DocumentDiagnosticReportKind } from "vscode-languageserver/node";

// Create a connection for the server, using Node's IPC as a transport.
// Also include all preview / proposed LSP features.
const connection = createConnection(ProposedFeatures.all);

connection.onInitialize((params: InitializeParams) => {
    console.log("Initializing Bob Language Server...");
    const result: InitializeResult = {
        capabilities: {
            textDocumentSync: TextDocumentSyncKind.Incremental,
            // Tell the client that this server supports code completion.
            completionProvider: {
                resolveProvider: true,
            },
            diagnosticProvider: {
                interFileDependencies: false,
                workspaceDiagnostics: false,
            },
        },
    };
    return result;
});

connection.onInitialized(async () => {
    console.log("Bob Language Server initialized successfully.");
});

connection.onDidChangeWatchedFiles((_change) => {
    // Monitored files have change in VSCode
    console.log("We received a file change event");
});

connection.onDidChangeConfiguration((change) => {
    // Handle configuration changes here.
    console.log("Configuration changed:", change.settings);
});

connection.languages.diagnostics.on(async (params) => {
    // Here you would implement the logic to analyze the document and return diagnostics.
    // For demonstration purposes, we'll return an empty array of diagnostics.
    console.log(`Received diagnostics request for ${params.textDocument.uri}`);
    return {
        kind: DocumentDiagnosticReportKind.Full,
        items: [],
    };
});

// Listen on the connection
connection.listen();
