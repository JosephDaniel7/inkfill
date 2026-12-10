// Backend local: Ollama con FIM nativo (POST /api/generate con prompt + suffix).
// Sin dependencias: solo fetch nativo. No importa vscode.

import type { Backend, Completion, CompletionRequest } from './types';

/** Dirección local de Ollama (por ahora, fija). */
export const OLLAMA_ENDPOINT = 'http://localhost:11434';
/** Variante base de Qwen2.5-Coder (no instruct): su plantilla arma el FIM. */
export const OLLAMA_MODEL = 'qwen2.5-coder:1.5b-base-q8_0';
/** Mantiene el modelo cargado 30 minutos para no recargarlo en cada sugerencia. */
const KEEP_ALIVE = '30m';
/** Contexto fijo: debe ser igual en la precarga y en cada petición, o Ollama recarga el modelo. */
const NUM_CTX = 4096;

export type OllamaErrorKind = 'unreachable' | 'model-not-found' | 'http' | 'bad-response';

/** Error con tipo: la interfaz decide qué mensaje mostrar según `kind`. */
export class OllamaError extends Error {
	readonly kind: OllamaErrorKind;

	constructor(kind: OllamaErrorKind, message: string) {
		super(message);
		this.name = 'OllamaError';
		this.kind = kind;
	}
}

/** Lo que se lee de la respuesta de /api/generate; todo es opcional porque viene de fuera. */
interface GenerateResponse {
	response?: unknown;
	done_reason?: unknown;
}

export class OllamaBackend implements Backend {
	readonly id = 'ollama';
	readonly kind = 'local';

	/** GET /api/version: responde si Ollama está en marcha. No envía datos. */
	async isAvailable(signal: AbortSignal): Promise<boolean> {
		try {
			const res = await fetch(`${OLLAMA_ENDPOINT}/api/version`, { signal });
			return res.ok;
		} catch {
			return false;
		}
	}

	/** Precarga: una petición sin prompt carga el modelo en memoria sin generar nada. */
	async preload(signal: AbortSignal): Promise<void> {
		await this.post({
			model: OLLAMA_MODEL,
			stream: false,
			keep_alive: KEEP_ALIVE,
			options: { num_ctx: NUM_CTX },
		}, signal);
	}

	/** Pide la sugerencia: prompt = código antes del cursor, suffix = código después. */
	async complete(req: CompletionRequest, signal: AbortSignal): Promise<Completion> {
		const options: Record<string, unknown> = {
			temperature: 0,
			num_predict: req.maxTokens,
			num_ctx: NUM_CTX,
		};
		if (req.stop.length > 0) {
			options.stop = req.stop;
		}
		const data = await this.post({
			model: OLLAMA_MODEL,
			prompt: req.prefix,
			suffix: req.suffix,
			stream: false,
			keep_alive: KEEP_ALIVE,
			options,
		}, signal);
		if (typeof data.response !== 'string') {
			throw new OllamaError('bad-response', 'Ollama response has no text');
		}
		const completion: Completion = { text: data.response, model: OLLAMA_MODEL };
		// done_reason "length": se acabó num_predict antes de terminar.
		if (data.done_reason === 'length') {
			completion.truncated = true;
		}
		return completion;
	}

	/** POST /api/generate. Convierte los fallos en OllamaError; una cancelación se propaga tal cual. */
	private async post(body: object, signal: AbortSignal): Promise<GenerateResponse> {
		let res: Response;
		try {
			res = await fetch(`${OLLAMA_ENDPOINT}/api/generate`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify(body),
				signal,
			});
		} catch (err) {
			if (signal.aborted) {
				throw err;
			}
			throw new OllamaError('unreachable', `Cannot connect to ${OLLAMA_ENDPOINT}`);
		}
		if (res.status === 404) {
			throw new OllamaError('model-not-found', `Model ${OLLAMA_MODEL} not found`);
		}
		if (!res.ok) {
			throw new OllamaError('http', `HTTP ${res.status}`);
		}
		try {
			return (await res.json()) as GenerateResponse;
		} catch (err) {
			if (signal.aborted) {
				throw err;
			}
			throw new OllamaError('bad-response', 'Invalid JSON from Ollama');
		}
	}
}
