// Proveedor de sugerencias en línea (el texto en gris). En F1 solo responde al disparo manual (Alt+\).

import * as vscode from 'vscode';
import type { Backend, CompletionRequest } from '../backends/types';
import { computeStop } from './stop';

/** Máximo de tokens por sugerencia (PLAN.md §4.1: entre 64 y 128). */
const MAX_TOKENS = 64;
/** Provisional hasta el paso 6: ventana fija de líneas; luego sale de los ajustes y lleva tope de caracteres. */
const LINES_BEFORE = 150;
const LINES_AFTER = 50;

export class InkfillCompletionProvider implements vscode.InlineCompletionItemProvider {
	private readonly backend: Backend;

	constructor(backend: Backend) {
		this.backend = backend;
	}

	async provideInlineCompletionItems(
		document: vscode.TextDocument,
		position: vscode.Position,
		context: vscode.InlineCompletionContext,
		token: vscode.CancellationToken,
	): Promise<vscode.InlineCompletionItem[] | undefined> {
		// Solo disparo manual (Alt+\). El automático llega en F3.
		if (context.triggerKind !== vscode.InlineCompletionTriggerKind.Invoke || token.isCancellationRequested) {
			return undefined;
		}

		// Código antes y después del cursor, dentro de la ventana de líneas.
		const startLine = Math.max(0, position.line - LINES_BEFORE);
		const endLine = Math.min(document.lineCount - 1, position.line + LINES_AFTER);
		const suffix = document.getText(new vscode.Range(position, document.lineAt(endLine).range.end));
		const request: CompletionRequest = {
			prefix: document.getText(new vscode.Range(startLine, 0, position.line, position.character)),
			suffix,
			languageId: document.languageId,
			maxTokens: MAX_TOKENS,
			stop: computeStop(suffix),
		};

		// Cancelación: si VS Code cancela (por ejemplo, porque sigues escribiendo), se aborta la petición.
		const controller = new AbortController();
		const subscription = token.onCancellationRequested(() => controller.abort());
		const started = performance.now();
		try {
			const text = await this.backend.complete(request, controller.signal);
			// Provisional hasta el paso 7 (barra de estado): el tiempo va a la consola de depuración.
			console.log(`[inkfill] suggestion in ${Math.round(performance.now() - started)} ms`);
			if (token.isCancellationRequested || text.trim() === '') {
				return undefined;
			}
			return [new vscode.InlineCompletionItem(text, new vscode.Range(position, position))];
		} catch (err) {
			if (controller.signal.aborted) {
				return undefined; // Una cancelación no es un error.
			}
			// Provisional hasta el paso 7: el error va a la consola de depuración (sin código del usuario).
			console.error('[inkfill] suggestion failed:', err);
			return undefined;
		} finally {
			subscription.dispose();
		}
	}
}
