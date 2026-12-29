import * as path from "path";
import { languages, window, workspace, ExtensionContext } from "vscode";

import { LanguageClient, LanguageClientOptions, NotificationType, ServerOptions, TransportKind } from "vscode-languageclient/node";

let client: LanguageClient;

type ScriptLanguage = "bash" | "PowerShell" | "python";

interface ScriptLanguageNotification {
    workspaceUri: string;
    scriptLanguage: ScriptLanguage;
}

const scriptLanguageNotification = new NotificationType<ScriptLanguageNotification>("bob/scriptLanguage");
const bobYamlLanguageIds = new Set(["yaml", "bob-yaml", "bob-yaml-powershell", "bob-yaml-python"]);
const workspaceScriptLanguages = new Map<string, ScriptLanguage>();

function bobYamlLanguageId(scriptLanguage: ScriptLanguage): string {
    switch (scriptLanguage) {
        case "PowerShell":
            return "bob-yaml-powershell";
        case "python":
            return "bob-yaml-python";
        default:
            return "bob-yaml";
    }
}

export function activate(context: ExtensionContext) {
    console.log('Congratulations, your extension "bob-language-support-client" is now active!');
    const outputChannel = window.createOutputChannel("Bob Language Support");
    context.subscriptions.push(outputChannel);
    outputChannel.appendLine("Client activated.");

    // The server is implemented in node
    const serverModule = context.asAbsolutePath(path.join("packages", "server", "out", "server.js"));

    const serverOptions: ServerOptions = {
        run: { module: serverModule, transport: TransportKind.ipc },
        debug: {
            module: serverModule,
            transport: TransportKind.ipc,
        },
    };

    const clientOptions: LanguageClientOptions = {
        // Register the server for plain text documents
        documentSelector: [
            { scheme: "file", language: "bob-yaml" },
            { scheme: "file", language: "bob-yaml-powershell" },
            { scheme: "file", language: "bob-yaml-python" },
        ],
        synchronize: {
            // Notify the server about file changes to *.yaml files contained in the workspace
            fileEvents: workspace.createFileSystemWatcher("**/*.yaml"),
        },
    };

    client = new LanguageClient("bobLanguageServer", "Bob Language Server", serverOptions, clientOptions);

    client.onNotification(scriptLanguageNotification, async ({ workspaceUri, scriptLanguage }) => {
        workspaceScriptLanguages.set(workspaceUri, scriptLanguage);
        const languageId = bobYamlLanguageId(scriptLanguage);
        const documents = workspace.textDocuments.filter((document) => bobYamlLanguageIds.has(document.languageId) && workspace.getWorkspaceFolder(document.uri)?.uri.toString() === workspaceUri);

        outputChannel.appendLine(`Server selected ${scriptLanguage} for ${workspaceUri}. ${documents.length} open Bob YAML document(s) matched.`);
        await Promise.all(
            documents
                .filter((document) => document.languageId !== languageId)
                .map(async (document) => {
                    const updatedDocument = await languages.setTextDocumentLanguage(document, languageId);
                    outputChannel.appendLine(`Changed ${document.uri.toString()} to ${updatedDocument.languageId}.`);
                }),
        );
    });

    context.subscriptions.push(
        workspace.onDidOpenTextDocument(async (document) => {
            if (!bobYamlLanguageIds.has(document.languageId)) {
                return;
            }

            const folderUri = workspace.getWorkspaceFolder(document.uri)?.uri.toString();
            const scriptLanguage = folderUri ? workspaceScriptLanguages.get(folderUri) : undefined;
            outputChannel.appendLine(`Opened ${document.uri.toString()} as ${document.languageId}; workspace scriptLanguage=${scriptLanguage ?? "pending"}.`);
            if (!scriptLanguage) {
                return;
            }

            const languageId = bobYamlLanguageId(scriptLanguage);
            if (document.languageId !== languageId) {
                const updatedDocument = await languages.setTextDocumentLanguage(document, languageId);
                outputChannel.appendLine(`Restored ${document.uri.toString()} to ${updatedDocument.languageId}.`);
            }
        }),
    );

    // Start the client. This will also launch the server
    client.start();
}

export function deactivate(): Thenable<void> | undefined {
    if (!client) {
        return undefined;
    }
    return client.stop();
}
