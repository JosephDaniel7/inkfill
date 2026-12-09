// Punto de entrada de la extensión. VS Code llama a activate() al terminar de arrancar (onStartupFinished).

import * as vscode from 'vscode';
import { OllamaBackend } from './backends/ollama';
import { InkfillCompletionProvider } from './completion/provider';
import { InkfillStatusBar } from './ui/statusBar';

export function activate(context: vscode.ExtensionContext): void {
	const backend = new OllamaBackend();
	const status = new InkfillStatusBar();
	context.subscriptions.push(status);

	// Archivos guardados y sin guardar; el proveedor decide cuándo responder.
	context.subscriptions.push(
		vscode.languages.registerInlineCompletionItemProvider(
			[{ scheme: 'file' }, { scheme: 'untitled' }],
			new InkfillCompletionProvider(backend, status),
		),
	);

	// Precarga: carga el modelo en la GPU al arrancar para que la primera sugerencia sea rápida.
	// Se cancela si la extensión se desactiva antes de terminar.
	const preload = new AbortController();
	context.subscriptions.push({ dispose: () => preload.abort() });
	status.setBusy('loading');
	backend.preload(preload.signal).then(
		() => status.setReady(),
		(err: unknown) => {
			if (!preload.signal.aborted) {
				status.setError(err);
			}
		},
	);
}

export function deactivate(): void {}
