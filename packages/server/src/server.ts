import * as fs from "node:fs/promises";
import * as path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createConnection, DocumentDiagnosticReportKind, InitializeParams, InitializeResult, ProposedFeatures, TextDocumentSyncKind, WorkspaceFolder } from "vscode-languageserver/node";
import { parseDocument } from "yaml";

const connection = createConnection(ProposedFeatures.all);
type ScriptLanguage = "bash" | "PowerShell" | "python";

const workspaceScriptLanguages = new Map<string, ScriptLanguage>();
const configReloadTimers = new Map<string, NodeJS.Timeout>();

function isScriptLanguage(value: unknown): value is ScriptLanguage {
    return value === "bash" || value === "PowerShell" || value === "python";
}

function setWorkspaceScriptLanguage(folder: WorkspaceFolder, language: ScriptLanguage): void {
    if (workspaceScriptLanguages.get(folder.uri) === language) {
        return;
    }

    workspaceScriptLanguages.set(folder.uri, language);
    connection.console.info(`Applying ${language} script mode to workspace ${folder.name}.`);
    connection.sendNotification("bob/scriptLanguage", {
        workspaceUri: folder.uri,
        scriptLanguage: language,
    });
}

async function loadWorkspaceScriptLanguage(folder: WorkspaceFolder): Promise<void> {
    const configPath = path.join(fileURLToPath(folder.uri), "config.yaml");

    try {
        const source = await fs.readFile(configPath, "utf8");
        const document = parseDocument(source);

        if (document.errors.length > 0) {
            connection.console.warn(`Could not parse ${configPath}: ${document.errors[0].message}`);
            setWorkspaceScriptLanguage(folder, "bash");
            return;
        }

        const value = document.get("scriptLanguage");
        if (value === undefined) {
            setWorkspaceScriptLanguage(folder, "bash");
            connection.console.info(`Bob scriptLanguage for ${folder.name}: bash (default)`);
            return;
        }

        if (!isScriptLanguage(value)) {
            connection.console.warn(`Unsupported scriptLanguage in ${configPath}: ${String(value)}. Using bash.`);
            setWorkspaceScriptLanguage(folder, "bash");
            return;
        }

        setWorkspaceScriptLanguage(folder, value);
        connection.console.info(`Bob scriptLanguage for ${folder.name}: ${value}`);
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") {
            setWorkspaceScriptLanguage(folder, "bash");
            connection.console.info(`No config.yaml in ${folder.name}; using bash.`);
            return;
        }

        connection.console.error(`Could not read ${configPath}: ${error instanceof Error ? error.message : String(error)}`);
        setWorkspaceScriptLanguage(folder, "bash");
    }
}

connection.onInitialize((params: InitializeParams) => {
    console.log("Initializing Bob Language Server...");
    const result: InitializeResult = {
        capabilities: {
            textDocumentSync: TextDocumentSyncKind.Incremental,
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
    const folders = await connection.workspace.getWorkspaceFolders();

    for (const folder of folders ?? []) {
        await loadWorkspaceScriptLanguage(folder);
    }
});

connection.onDidChangeWatchedFiles(async (change) => {
    for (const folder of (await connection.workspace.getWorkspaceFolders()) ?? []) {
        const configUri = pathToFileURL(path.join(fileURLToPath(folder.uri), "config.yaml")).href;
        if (change.changes.some((changedFile) => changedFile.uri === configUri)) {
            const pendingTimer = configReloadTimers.get(folder.uri);
            if (pendingTimer) {
                clearTimeout(pendingTimer);
            }

            configReloadTimers.set(
                folder.uri,
                setTimeout(() => {
                    configReloadTimers.delete(folder.uri);
                    void loadWorkspaceScriptLanguage(folder);
                }, 200),
            );
        }
    }
});

connection.onDidChangeConfiguration((change) => {
    console.log("Configuration changed:", change.settings);
});

connection.languages.diagnostics.on(async (params) => {
    console.log(`Received diagnostics request for ${params.textDocument.uri}`);
    return {
        kind: DocumentDiagnosticReportKind.Full,
        items: [],
    };
});

// Listen on the connection
connection.listen();
