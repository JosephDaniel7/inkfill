// Proveedor de sugerencias en línea (el texto en gris). Responde a Alt+\ y, en Local, también al
// dejar de escribir. El router decide si cada petición va a Local o a la Nube.

import * as vscode from 'vscode';
import { OllamaError } from '../backends/ollama';
import type { CloudError } from '../backends/openaiCompatible';
import { PROVIDERS } from '../backends/providers';
import type { ProviderId } from '../backends/providers';
import type { CompletionRequest } from '../backends/types';
import type { RoutedCompletion, Router, RouteState } from '../router';
import { describeForLog } from '../ui/log';
import { getTrigger, isEnabled } from '../ui/menu';
import type { InkfillStatusBar } from '../ui/statusBar';
import { AUTO_DELAY_MS, shouldSuggest, waitForPause } from './auto';
import { SuggestionCache } from './cache';
import { computeStop } from './stop';
import type { OtherFiles } from './otherFiles';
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
	/** Nombre del modelo local en uso. */
	private readonly localModel: () => string;
	/** Fragmentos de las otras pestañas, solo para Local. */
	private readonly otherFiles: Pick<OtherFiles, 'describe'>;
	private readonly status: InkfillStatusBar;
	private readonly log: vscode.LogOutputChannel;
	/** Sugerencias de Local ya generadas. Solo la usa el modo automático: Alt+\ siempre pide una nueva. */
	private readonly cache = new SuggestionCache();
	/** Último fallo del modo automático, para no registrar el mismo en cada pausa. */
	private lastAutoFailure: string | undefined;

	constructor(
		router: Router,
		routeState: RouteStateFn,
		localModel: () => string,
		otherFiles: Pick<OtherFiles, 'describe'>,
		status: InkfillStatusBar,
		log: vscode.LogOutputChannel,
	) {
		this.router = router;
		this.routeState = routeState;
		this.localModel = localModel;
		this.otherFiles = otherFiles;
		this.status = status;
		this.log = log;
	}

	async provideInlineCompletionItems(
		document: vscode.TextDocument,
		position: vscode.Position,
		context: vscode.InlineCompletionContext,
		token: vscode.CancellationToken,
	): Promise<vscode.InlineCompletionItem[] | undefined> {
		if (token.isCancellationRequested || !isEnabled(document)) {
			return undefined;
		}
		// Todo lo del documento se lee antes del primer await, porque después podría haber cambiado.
		const request = buildRequest(document, position);
		const { prefix, suffix } = request;
		request.otherFiles = this.otherFiles.describe(document, position.line, prefix, suffix);
		const restOfLine = document.lineAt(position.line).text.slice(position.character);
		const state = await this.routeState(document);
		if (token.isCancellationRequested) {
			return undefined;
		}

		// Automático (al dejar de escribir) o manual (Alt+\).
		const auto = context.triggerKind === vscode.InlineCompletionTriggerKind.Automatic;
		if (auto) {
			const allowed = shouldSuggest({
				mode: state.mode,
				localOnly: state.localOnly,
				trigger: getTrigger(document),
				suggestOpen: context.selectedCompletionInfo !== undefined,
				restOfLine,
			});
			if (!allowed) {
				return undefined;
			}
			const cached = this.cache.get({ model: this.localModel(), prefix, suffix });
			if (cached !== undefined) {
				this.log.debug(`Suggestion reused from memory (${cached.length} chars)`);
				return [inlineItem(cached, position)];
			}
		}

		// Cancelación: si VS Code cancela (por ejemplo, porque sigues escribiendo), se aborta la petición.
		const controller = new AbortController();
		const subscription = token.onCancellationRequested(() => controller.abort());
		let cloudError: CloudError | undefined;
		try {
			if (auto && !(await waitForPause(AUTO_DELAY_MS, controller.signal))) {
				return undefined;
			}
			// En automático la barra no muestra "generando": parpadearía en cada pausa.
			if (!auto) {
				this.status.setBusy('generating');
			}
			const started = performance.now();
			// La ruta sale de `state`, el mismo estado que se comprobó arriba: si el automático vio Local,
			// la petición va a Local aunque el modo cambie durante la espera.
			const result = await this.router.complete(request, state, controller.signal, (err) => {
				cloudError = err;
				this.log.warn(`${PROVIDERS[state.provider].name} failed, Local answers: ${describeForLog(err)}`);
			});
			const ms = Math.round(performance.now() - started);
			this.lastAutoFailure = undefined;
			this.showResult(result, ms, state.provider, cloudError);
			const text = postprocess(result.text, suffix, document.languageId, result.truncated === true);
			if (result.backend === 'local') {
				this.cache.set({ model: result.model, prefix, suffix }, text);
			}
			this.logResult(result, ms, text.length, auto);
			if (token.isCancellationRequested || text === '') {
				return undefined;
			}
			return [inlineItem(text, position)];
		} catch (err) {
			// También es una cancelación que se corte la carga del modelo porque se eligió otro o se desactivó Inkfill.
			if (controller.signal.aborted || (err instanceof Error && err.name === 'AbortError')) {
				if (!auto) {
					this.status.setCancelled();
				}
				return undefined; // Una cancelación no es un error.
			}
			if (err instanceof OllamaError && err.kind === 'must-stay') {
				// Tampoco es un fallo: Ollama corre en otro equipo y este código no puede salir de aquí.
				this.status.setBlocked(state.localOnly ? 'local-only' : 'sensitive');
				if (!auto) {
					this.log.info('No suggestion: this code must stay on this computer and Ollama is on another one');
				}
				return undefined;
			}
			// La barra muestra la causa; el detalle va al canal de salida (sin código del usuario).
			this.status.setError(err);
			this.logFailure(describeForLog(err), auto);
			return undefined;
		} finally {
			subscription.dispose();
		}
	}

	/**
	 * Registra solo datos de diagnóstico: de dónde salió, el modelo, el tiempo y el tamaño, nunca el texto.
	 * En automático usa el nivel debug, que VS Code no muestra por defecto, porque hay una por cada pausa.
	 */
	private logResult(result: RoutedCompletion, ms: number, chars: number, auto: boolean): void {
		const via = result.reason === undefined ? result.backend : `${result.backend}, ${result.reason}`;
		const cut = result.truncated === true ? ', token limit reached' : '';
		const message = `Suggestion from ${result.model} (${via}) in ${ms} ms (${chars} chars${cut})`;
		if (auto) {
			this.log.debug(`${message}, automatic`);
		} else {
			this.log.info(message);
		}
	}

	/** Registra un fallo. En automático, uno que se repite se registra solo la primera vez. */
	private logFailure(description: string, auto: boolean): void {
		if (auto && description === this.lastAutoFailure) {
			return;
		}
		if (auto) {
			this.lastAutoFailure = description;
		}
		this.log.error(`Suggestion failed: ${description}`);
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

/** Petición con el código alrededor del cursor: ajustes inkfill.context.* más el tope interno de caracteres. */
function buildRequest(document: vscode.TextDocument, position: vscode.Position): CompletionRequest {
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
	return { prefix, suffix, languageId: document.languageId, maxTokens: MAX_TOKENS, stop: computeStop(suffix) };
}

/** Sugerencia que se inserta en el cursor sin reemplazar nada. */
function inlineItem(text: string, position: vscode.Position): vscode.InlineCompletionItem {
	return new vscode.InlineCompletionItem(text, new vscode.Range(position, position));
}
