// Proveedor de sugerencias en línea (el texto en gris). Por ahora solo responde al disparo manual (Alt+\).

import * as vscode from 'vscode';
import type { Backend, CompletionRequest } from '../backends/types';
import type { InkfillStatusBar } from '../ui/statusBar';
import { computeStop } from './stop';
import { postprocess } from './postprocess';
import {
	clampPrefix, clampSetting, clampSuffix, lineWindow,
	LINES_AFTER, LINES_BEFORE, MAX_PREFIX_CHARS, MAX_SUFFIX_CHARS,
} from './context';

/** Máximo de tokens por sugerencia: alcanza para una o pocas líneas sin alargar la espera. */
const MAX_TOKENS = 64;

export class InkfillCompletionProvider implements vscode.InlineCompletionItemProvider {
	private readonly backend: Backend;
	private readonly status: InkfillStatusBar;

	constructor(backend: Backend, status: InkfillStatusBar) {
		this.backend = backend;
		this.status = status;
	}

	async provideInlineCompletionItems(
		document: vscode.TextDocument,
		position: vscode.Position,
		context: vscode.InlineCompletionContext,
		token: vscode.CancellationToken,
	): Promise<vscode.InlineCompletionItem[] | undefined> {
		// Solo disparo manual (Alt+\). El disparo automático llegará más adelante.
		if (context.triggerKind !== vscode.InlineCompletionTriggerKind.Invoke || token.isCancellationRequested) {
			return undefined;
		}

		// Ventana de contexto: ajustes inkfill.context.* más el tope interno de caracteres.
		const config = vscode.workspace.getConfiguration('inkfill.context', document);
		const { startLine, endLine } = lineWindow(
			position.line,
			document.lineCount,
			clampSetting(config.get('linesBefore'), LINES_BEFORE),
			clampSetting(config.get('linesAfter'), LINES_AFTER),
		);
		const prefix = clampPrefix(
			document.getText(new vscode.Range(startLine, 0, position.line, position.character)),
			MAX_PREFIX_CHARS,
		);
		const suffix = clampSuffix(
			document.getText(new vscode.Range(position, document.lineAt(endLine).range.end)),
			MAX_SUFFIX_CHARS,
		);
		const request: CompletionRequest = {
			prefix,
			suffix,
			languageId: document.languageId,
			maxTokens: MAX_TOKENS,
			stop: computeStop(suffix),
		};

		// Cancelación: si VS Code cancela (por ejemplo, porque sigues escribiendo), se aborta la petición.
		const controller = new AbortController();
		const subscription = token.onCancellationRequested(() => controller.abort());
		this.status.setBusy('generating');
		const started = performance.now();
		try {
			const completion = await this.backend.complete(request, controller.signal);
			this.status.setReady(Math.round(performance.now() - started));
			const text = postprocess(completion.text, suffix, document.languageId);
			if (token.isCancellationRequested || text === '') {
				return undefined;
			}
			return [new vscode.InlineCompletionItem(text, new vscode.Range(position, position))];
		} catch (err) {
			if (controller.signal.aborted) {
				this.status.setReady();
				return undefined; // Una cancelación no es un error.
			}
			// La barra muestra la causa; el detalle va al registro del Extension Host (sin código del usuario).
			this.status.setError(err);
			console.error('[inkfill] suggestion failed:', err);
			return undefined;
		} finally {
			subscription.dispose();
		}
	}
}
