// Punto de entrada de la extensión. VS Code llama a activate() al terminar de arrancar (onStartupFinished).

import * as vscode from 'vscode';
import { OllamaBackend } from './backends/ollama';
import { InkfillCompletionProvider } from './completion/provider';

export function activate(context: vscode.ExtensionContext): void {
	const provider = new InkfillCompletionProvider(new OllamaBackend());
	// Archivos guardados y sin guardar; el proveedor decide cuándo responder.
	context.subscriptions.push(
		vscode.languages.registerInlineCompletionItemProvider(
			[{ scheme: 'file' }, { scheme: 'untitled' }],
			provider,
		),
	);
}

export function deactivate(): void {}
