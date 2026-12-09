// Router: decide si una petición va a Local o a la Nube y aplica el respaldo.
// La nube solo se usa con permiso y nunca con archivos sensibles; si la nube falla, responde
// Local; de Local nunca se pasa a la Nube. No importa vscode.

import { CloudError, DEFAULT_RETRY_MS } from './backends/openaiCompatible';
import type { Backend, Completion, CompletionRequest } from './backends/types';

/** Estado del que depende la decisión; lo arma la extensión con los ajustes y el almacenamiento de VS Code. */
export interface RouteState {
	/** Modo elegido en la barra (ajuste inkfill.mode). */
	mode: 'local' | 'cloud';
	/** El usuario aceptó el aviso de privacidad. */
	consent: boolean;
	/** El proyecto está en "solo local". */
	localOnly: boolean;
	/** El archivo es sensible (.env, claves…). */
	sensitive: boolean;
	/** Hay una key guardada. */
	hasKey: boolean;
}

/** Por qué una petición va a Local. */
export type LocalReason = 'mode' | 'local-only' | 'sensitive' | 'no-consent' | 'no-key' | 'paused' | 'fallback';

export type Route = { target: 'cloud' } | { target: 'local'; reason: LocalReason };

/** Una sugerencia, con el backend que la generó y, si fue Local, el motivo. */
export interface RoutedCompletion extends Completion {
	backend: 'local' | 'cloud';
	reason?: LocalReason;
}

/** Decide adónde va una petición. `pausedUntil` es la hora hasta la que la nube está en pausa. */
export function decideRoute(state: RouteState, now: number, pausedUntil: number): Route {
	if (state.mode === 'local') {
		return { target: 'local', reason: 'mode' };
	}
	if (state.localOnly) {
		return { target: 'local', reason: 'local-only' };
	}
	if (state.sensitive) {
		return { target: 'local', reason: 'sensitive' };
	}
	if (!state.consent) {
		return { target: 'local', reason: 'no-consent' };
	}
	if (!state.hasKey) {
		return { target: 'local', reason: 'no-key' };
	}
	if (now < pausedUntil) {
		return { target: 'local', reason: 'paused' };
	}
	return { target: 'cloud' };
}

export class Router {
	private readonly local: Backend;
	private readonly cloud: Backend;
	private readonly now: () => number;
	private paused = 0;

	constructor(local: Backend, cloud: Backend, now: () => number = Date.now) {
		this.local = local;
		this.cloud = cloud;
		this.now = now;
	}

	/** Hora (milisegundos desde 1970) hasta la que la nube está en pausa tras un 429; 0 si no lo está. */
	get pausedUntil(): number {
		return this.paused;
	}

	/**
	 * Pide la sugerencia al backend que toque. Si la nube falla, llama a `onFallback` con el error
	 * y responde Local. La cancelación de VS Code se propaga sin respaldo.
	 */
	async complete(
		req: CompletionRequest,
		state: RouteState,
		signal: AbortSignal,
		onFallback: (err: CloudError) => void = () => {},
	): Promise<RoutedCompletion> {
		const route = decideRoute(state, this.now(), this.paused);
		if (route.target === 'local') {
			return { ...(await this.local.complete(req, signal)), backend: 'local', reason: route.reason };
		}
		try {
			return { ...(await this.cloud.complete(req, signal)), backend: 'cloud' };
		} catch (err) {
			if (signal.aborted) {
				throw err;
			}
			const cloudError = err instanceof CloudError
				? err
				: new CloudError('bad-response', err instanceof Error ? err.message : 'Unexpected error');
			if (cloudError.kind === 'rate-limited') {
				// Pausa para no gastar intentos: los fallidos también pueden contar en la cuota.
				this.paused = cloudError.retryAt ?? this.now() + DEFAULT_RETRY_MS;
			}
			onFallback(cloudError);
			// Respaldo automático de Nube a Local.
			return { ...(await this.local.complete(req, signal)), backend: 'local', reason: 'fallback' };
		}
	}
}
