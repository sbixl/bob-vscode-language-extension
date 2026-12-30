import * as path from "path";
import { languages, TextDocument, window, workspace, ExtensionContext } from "vscode";

import { LanguageClient, LanguageClientOptions, NotificationType0, RequestType, ServerOptions, TransportKind } from "vscode-languageclient/node";
import { registerEmbeddedCompletion } from "./embeddedCompletion";

let client: LanguageClient;

type ScriptLanguage = "bash" | "PowerShell" | "python";

// The result is null if the file does not belong to a Bob project.
const scriptLanguageRequest = new RequestType<{ uri: string }, ScriptLanguage | null, void>("bob/scriptLanguage");
const scriptLanguagesChangedNotification = new NotificationType0("bob/scriptLanguagesChanged");
const bobYamlLanguageIds = new Set(["yaml", "bob-yaml", "bob-yaml-powershell", "bob-yaml-python"]);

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

    const updateLanguage = async (document: TextDocument): Promise<void> => {
        if (document.uri.scheme !== "file" || !bobYamlLanguageIds.has(document.languageId)) {
            return;
        }

        try {
            const scriptLanguage = await client.sendRequest(scriptLanguageRequest, { uri: document.uri.toString() });
            // Leave YAML files outside of Bob projects alone.
            if (!scriptLanguage || document.isClosed) {
                return;
            }

            const languageId = bobYamlLanguageId(scriptLanguage);
            if (document.languageId !== languageId) {
                await languages.setTextDocumentLanguage(document, languageId);
                outputChannel.appendLine(`Changed ${document.uri.toString()} to ${languageId}.`);
            }
        } catch (error) {
            outputChannel.appendLine(`Could not determine the language of ${document.uri.toString()}: ${error instanceof Error ? error.message : String(error)}`);
        }
    };
    const updateOpenDocuments = () => Promise.all(workspace.textDocuments.map(updateLanguage));

    context.subscriptions.push(client.onNotification(scriptLanguagesChangedNotification, updateOpenDocuments), workspace.onDidOpenTextDocument(updateLanguage));
    context.subscriptions.push(registerEmbeddedCompletion(context.globalStorageUri));

    // Start the client. This will also launch the server
    client.start().then(updateOpenDocuments, (error) => outputChannel.appendLine(`Could not start the language server: ${error}`));
}

export function deactivate(): Thenable<void> | undefined {
    if (!client) {
        return undefined;
    }
    return client.stop();
}
