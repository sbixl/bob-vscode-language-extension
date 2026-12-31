import * as path from "path";
import { languages, TextDocument, window, workspace, ExtensionContext } from "vscode";

import { LanguageClient, LanguageClientOptions, NotificationType0, RequestType, ServerOptions, TransportKind } from "vscode-languageclient/node";
import { registerEmbeddedCompletion } from "./embeddedCompletion";

let client: LanguageClient;

type ScriptLanguage = "bash" | "PowerShell" | "python";

/** Asks the server for the script language of a file. The result is null if the file does not belong to a Bob project. */
const scriptLanguageRequest = new RequestType<{ uri: string }, ScriptLanguage | null, void>("bob/scriptLanguage");
/** Sent by the server when a file changed that may affect the script language of other files. */
const scriptLanguagesChangedNotification = new NotificationType0("bob/scriptLanguagesChanged");
/** Language IDs of documents that may be Bob files. New documents start as plain "yaml" until the server has recognized them. */
const bobYamlLanguageIds = new Set(["yaml", "bob-yaml", "bob-yaml-powershell", "bob-yaml-python"]);

/** Maps a script language to the ID of the VS Code language that highlights scripts without a language suffix accordingly. */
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

/** Entry point of the extension. Starts the language server and registers the code completion for embedded scripts. */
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
        // Register the server for Bob YAML files, regardless of their script language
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

    /** Switches a YAML document that belongs to a Bob project to the Bob language matching its script language. */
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
    const updateOpenDocuments = async (): Promise<void> => {
        await Promise.all(workspace.textDocuments.map(updateLanguage));
    };

    context.subscriptions.push(client.onNotification(scriptLanguagesChangedNotification, updateOpenDocuments), workspace.onDidOpenTextDocument(updateLanguage));
    context.subscriptions.push(registerEmbeddedCompletion(context.globalStorageUri));

    // Start the client. This will also launch the server
    client.start().then(updateOpenDocuments, (error) => outputChannel.appendLine(`Could not start the language server: ${error}`));
}

/** Called by VS Code when the extension is shut down. Stops the language server. */
export function deactivate(): Thenable<void> | undefined {
    if (!client) {
        return undefined;
    }
    return client.stop();
}
