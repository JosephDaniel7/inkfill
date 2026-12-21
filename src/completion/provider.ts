// Proveedor de sugerencias en línea (el texto en gris). Por ahora solo responde al disparo manual (Alt+\).
// El router decide si cada petición va a Local o a la Nube.

import * as vscode from 'vscode';
import type { CloudError } from '../backends/openaiCompatible';
import { PROVIDERS } from '../backends/providers';
import type { ProviderId } from '../backends/providers';
import type { CompletionRequest } from '../backends/types';
import type { RoutedCompletion, Router, RouteState } from '../router';
import { describeForLog } from '../ui/log';
import type { InkfillStatusBar } from '../ui/statusBar';
import { computeStop } from './stop';
import { postprocess } from './postprocess';
import {
	clampPrefix, clampSetting, clampSuffix, lineWindow,
	LINES_AFTER, LINES_BEFORE, MAX_PREFIX_CHARS, MAX_SUFFIX_CHARS,
} from './context';

/** Máximo de tokens por sugerencia: alcanza para una o pocas líneas sin alargar la espera. */
const MAX_TOKENS = 64;

/** Arma el estado del que depende la ruta (modo, privacidad, archivo y key) para un documento. */
export type RouteStateFn = (document: vscode.TextDocument) => Promise<RouteState>;

export class InkfillCompletionProvider implements vscode.InlineCompletionItemProvider {
	private readonly router: Router;
	private readonly routeState: RouteStateFn;
	private readonly status: InkfillStatusBar;
	private readonly log: vscode.LogOutputChannel;

	constructor(router: Router, routeState: RouteStateFn, status: InkfillStatusBar, log: vscode.LogOutputChannel) {
		this.router = router;
		this.routeState = routeState;
		this.status = status;
		this.log = log;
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
		const state = await this.routeState(document);

		// Cancelación: si VS Code cancela (por ejemplo, porque sigues escribiendo), se aborta la petición.
		const controller = new AbortController();
		const subscription = token.onCancellationRequested(() => controller.abort());
		this.status.setBusy('generating');
		const started = performance.now();
		let cloudError: CloudError | undefined;
		try {
			const result = await this.router.complete(request, state, controller.signal, (err) => {
				cloudError = err;
				this.log.warn(`${PROVIDERS[state.provider].name} failed, Local answers: ${describeForLog(err)}`);
			});
			const ms = Math.round(performance.now() - started);
			this.showResult(result, ms, state.provider, cloudError);
			const text = postprocess(result.text, suffix, document.languageId, result.truncated === true);
			// Solo datos de diagnóstico: de dónde salió, el modelo, el tiempo y el tamaño, nunca el texto.
			const via = result.reason === undefined ? result.backend : `${result.backend}, ${result.reason}`;
			const cut = result.truncated === true ? ', token limit reached' : '';
			this.log.info(`Suggestion from ${result.model} (${via}) in ${ms} ms (${text.length} chars${cut})`);
			if (token.isCancellationRequested || text === '') {
				return undefined;
			}
			return [new vscode.InlineCompletionItem(text, new vscode.Range(position, position))];
		} catch (err) {
			if (controller.signal.aborted) {
				this.status.setReady();
				return undefined; // Una cancelación no es un error.
			}
			// La barra muestra la causa; el detalle va al canal de salida (sin código del usuario).
			this.status.setError(err);
			this.log.error(`Suggestion failed: ${describeForLog(err)}`);
			return undefined;
		} finally {
			subscription.dispose();
		}
	}

	/** Muestra en la barra de dónde salió la sugerencia y, si la nube falló, por qué. */
	private showResult(
		result: RoutedCompletion,
		ms: number,
		provider: ProviderId,
		cloudError: CloudError | undefined,
	): void {
		const last = { ms, model: result.model };
		if (result.reason === 'paused' || cloudError?.kind === 'rate-limited') {
			this.status.setPaused(provider, this.router.pausedUntil(provider), last);
		} else if (cloudError !== undefined) {
			this.status.setFallback(provider, cloudError, last);
		} else if (result.reason === 'sensitive') {
			this.status.setReady(last, vscode.l10n.t('This file is sensitive, so it was not sent to the cloud.'));
		} else {
			this.status.setReady(last);
		}
	}
}
