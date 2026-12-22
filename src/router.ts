// Router: decide si una petición va a Local o a la Nube y aplica el respaldo.
// La nube solo se usa con permiso y nunca con archivos sensibles; si el proveedor elegido falla,
// responde Local, nunca otro proveedor; de Local nunca se pasa a la Nube. No importa vscode.

import { CloudError, DEFAULT_RETRY_MS } from './backends/openaiCompatible';
import type { ProviderId } from './backends/providers';
import type { Backend, Completion, CompletionRequest } from './backends/types';

/**
 * Veces seguidas que un proveedor puede no responder, o decir que está saturado, antes de quedar en pausa. Sin
 * esto, cada sugerencia esperaría el tiempo máximo antes de pasar a Local.
 */
export const MAX_MISSES = 2;

/** Estado del que depende la decisión; lo arma la extensión con los ajustes y el almacenamiento de VS Code. */
export interface RouteState {
	/** Modo elegido en la barra (ajuste inkfill.mode). */
	mode: 'local' | 'cloud';
	/** Proveedor de nube elegido. El aviso y la key de este estado son los suyos. */
	provider: ProviderId;
	/** El usuario aceptó el aviso de privacidad de ese proveedor. */
	consent: boolean;
	/** El proyecto está en "solo local". */
	localOnly: boolean;
	/** El archivo es sensible (.env, claves…). */
	sensitive: boolean;
	/** Hay una key guardada para ese proveedor. */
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

/** Decide adónde va una petición. `pausedUntil` es la hora hasta la que su proveedor está en pausa. */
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
	private readonly clouds: Readonly<Record<ProviderId, Backend>>;
	private readonly now: () => number;
	/** Hora hasta la que cada proveedor está en pausa: el límite de uno no afecta a los demás. */
	private readonly paused = new Map<ProviderId, number>();
	/** Veces seguidas que cada proveedor no ha respondido. */
	private readonly misses = new Map<ProviderId, number>();

	constructor(local: Backend, clouds: Readonly<Record<ProviderId, Backend>>, now: () => number = Date.now) {
		this.local = local;
		this.clouds = clouds;
		this.now = now;
	}

	/** Hora (milisegundos desde 1970) hasta la que un proveedor está en pausa, por un límite o porque no responde; 0 si no lo está. */
	pausedUntil(provider: ProviderId): number {
		return this.paused.get(provider) ?? 0;
	}

	/** Quita la pausa de un proveedor: con otra key, el límite de la anterior ya no cuenta. */
	resume(provider: ProviderId): void {
		this.paused.delete(provider);
		this.misses.delete(provider);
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
		const { provider } = state;
		const route = decideRoute(state, this.now(), this.pausedUntil(provider));
		if (route.target === 'local') {
			return this.askLocal(req, state, route.reason, signal);
		}
		try {
			// Los fragmentos de otros archivos nunca van a la nube: el aviso de privacidad no los incluye.
			const cloudReq = { ...req, otherFiles: undefined };
			const completion = await this.clouds[provider].complete(cloudReq, signal);
			this.misses.delete(provider);
			return { ...completion, backend: 'cloud' };
		} catch (err) {
			if (signal.aborted) {
				throw err;
			}
			const cloudError = err instanceof CloudError
				? err
				: new CloudError('bad-response', err instanceof Error ? err.message : 'Unexpected error');
			if (cloudError.kind === 'rate-limited') {
				// Pausa para no gastar intentos: los fallidos también pueden contar en la cuota.
				this.paused.set(provider, cloudError.retryAt ?? this.now() + DEFAULT_RETRY_MS);
			}
			this.countMiss(provider, cloudError);
			onFallback(cloudError);
			// Respaldo automático de Nube a Local.
			return this.askLocal(req, state, 'fallback', signal);
		}
	}

	/** Pone en pausa al proveedor que lleva varias peticiones sin responder. Cualquier otra respuesta borra la cuenta. */
	private countMiss(provider: ProviderId, { kind }: CloudError): void {
		if (kind !== 'timeout' && kind !== 'unavailable') {
			this.misses.delete(provider);
			return;
		}
		// La cuenta sigue tras la pausa: si el proveedor continúa igual, basta un fallo más para repetirla.
		const misses = (this.misses.get(provider) ?? 0) + 1;
		this.misses.set(provider, misses);
		if (misses >= MAX_MISSES) {
			this.paused.set(provider, this.now() + DEFAULT_RETRY_MS);
		}
	}

	/** Pide la sugerencia a Local. Marca el código que no puede salir del equipo, por si Ollama corre en otro. */
	private async askLocal(
		req: CompletionRequest,
		{ localOnly, sensitive }: RouteState,
		reason: LocalReason,
		signal: AbortSignal,
	): Promise<RoutedCompletion> {
		const completion = await this.local.complete({ ...req, keepHere: localOnly || sensitive }, signal);
		return { ...completion, backend: 'local', reason };
	}
}
