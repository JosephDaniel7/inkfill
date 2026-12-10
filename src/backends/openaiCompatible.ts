// Cliente genérico para APIs de chat compatibles con OpenAI. Los modelos de chat no rellenan
// huecos por sí solos: se les pide con un prompt el texto que va en el cursor.
// Sin dependencias: solo fetch nativo. No importa vscode.

import type { Backend, Completion, CompletionRequest } from './types';

/**
 * Tiempo máximo de una petición a la nube; al superarlo, se pasa a Local.
 * Es corto a propósito: una sugerencia que tarda más ya no ayuda.
 */
export const CLOUD_TIMEOUT_MS = 5000;
/** Pausa tras un 429 cuando el servicio no dice cuándo reintentar. */
export const DEFAULT_RETRY_MS = 60_000;

/** Instrucciones para el modelo, en inglés porque los modelos las siguen mejor. */
const SYSTEM_PROMPT =
	'You are a code completion engine. The user sends a file with the marker <CURSOR>. ' +
	'Reply with ONLY the code to insert at <CURSOR>, without explanations or code fences. ' +
	'Do not repeat the code that is already before or after the cursor.';

export type CloudErrorKind =
	| 'no-key' // no hay key guardada
	| 'unreachable' // sin conexión con el servicio
	| 'timeout' // se superó el tiempo máximo, o código 408
	| 'unauthorized' // 401: key inválida o desactivada
	| 'no-credits' // 402: sin créditos (también con saldo negativo)
	| 'forbidden' // 403: moderación o permisos
	| 'rate-limited' // 429: límite por minuto o por día
	| 'data-policy' // ningún proveedor cumple la configuración de privacidad de la cuenta
	| 'unavailable' // 502, 503 u otro 5xx: modelo caído o sin proveedor
	| 'bad-request' // 400 u otro 4xx
	| 'bad-response'; // respuesta sin texto o con un formato inesperado

/** Error con tipo. Tras un 429, `retryAt` (milisegundos desde 1970) dice cuándo reintentar. */
export class CloudError extends Error {
	readonly kind: CloudErrorKind;
	readonly status: number | undefined;
	readonly retryAt: number | undefined;

	constructor(kind: CloudErrorKind, message: string, status?: number, retryAt?: number) {
		super(message);
		this.name = 'CloudError';
		this.kind = kind;
		this.status = status;
		this.retryAt = retryAt;
	}
}

export interface ChatMessage {
	role: 'system' | 'user';
	content: string;
}

/** Mensajes de chat que piden solo el texto que va en el cursor. */
export function buildChatMessages(req: CompletionRequest): ChatMessage[] {
	return [
		{ role: 'system', content: SYSTEM_PROMPT },
		{ role: 'user', content: `Language: ${req.languageId}\n\n${req.prefix}<CURSOR>${req.suffix}` },
	];
}

/** Tipo de error según el código HTTP. */
export function kindFromStatus(status: number): CloudErrorKind {
	switch (status) {
		case 401:
			return 'unauthorized';
		case 402:
			return 'no-credits';
		case 403:
			return 'forbidden';
		case 408:
			return 'timeout';
		case 429:
			return 'rate-limited';
	}
	return status >= 500 ? 'unavailable' : 'bad-request';
}

/** Cuándo reintentar tras un 429: Retry-After (segundos), X-RateLimit-Reset (hora) o 60 s. */
export function parseRetryAt(headers: Headers, now: number): number {
	const retryAfter = Number(headers.get('retry-after'));
	if (Number.isFinite(retryAfter) && retryAfter > 0) {
		return now + retryAfter * 1000;
	}
	// La hora puede venir en milisegundos o en segundos desde 1970.
	const reset = Number(headers.get('x-ratelimit-reset'));
	const resetMs = reset > 1e12 ? reset : reset * 1000;
	if (Number.isFinite(resetMs) && resetMs > now) {
		return resetMs;
	}
	return now + DEFAULT_RETRY_MS;
}

export interface OpenAICompatibleOptions {
	/** Identificador, por ejemplo "openrouter". */
	id: string;
	/** URL base de la API, por ejemplo "https://openrouter.ai/api/v1". */
	baseUrl: string;
	/** Modelos en orden de preferencia; se leen en cada petición, por si cambian los ajustes. */
	models: () => string[];
	/** Lee la key guardada; undefined si no hay. */
	getApiKey: () => Promise<string | undefined>;
	/** Encabezados adicionales, por ejemplo los de atribución. */
	headers?: Record<string, string>;
	/** Tiempo máximo por petición, en milisegundos. */
	timeoutMs?: number;
	/** El fetch que se usa; las pruebas pasan uno falso. */
	fetchFn?: typeof fetch;
}

/** Forma de la respuesta de chat; todo es opcional porque viene de fuera. */
interface ChatResponse {
	model?: unknown;
	error?: BodyError;
	choices?: { message?: { content?: unknown }; finish_reason?: unknown; error?: BodyError }[];
	usage?: { completion_tokens?: unknown; completion_tokens_details?: { reasoning_tokens?: unknown } };
}

interface BodyError {
	code?: unknown;
	message?: unknown;
}

export class OpenAICompatibleBackend implements Backend {
	readonly id: string;
	readonly kind = 'cloud';
	protected readonly options: OpenAICompatibleOptions;

	constructor(options: OpenAICompatibleOptions) {
		this.id = options.id;
		this.options = options;
	}

	/** No usa la red: está disponible si hay una key guardada. */
	async isAvailable(): Promise<boolean> {
		return (await this.options.getApiKey()) !== undefined;
	}

	async complete(req: CompletionRequest, signal: AbortSignal): Promise<Completion> {
		const key = await this.options.getApiKey();
		if (key === undefined) {
			throw new CloudError('no-key', 'No API key');
		}
		const models = this.options.models();
		if (models.length === 0) {
			throw new CloudError('bad-request', 'No models configured');
		}
		// Se aborta si VS Code cancela o si se supera el tiempo máximo.
		const timeoutMs = this.options.timeoutMs ?? CLOUD_TIMEOUT_MS;
		const timeout = AbortSignal.timeout(timeoutMs);
		const combined = AbortSignal.any([signal, timeout]);
		const fetchFn = this.options.fetchFn ?? fetch;

		let res: Response;
		try {
			res = await fetchFn(`${this.options.baseUrl}/chat/completions`, {
				method: 'POST',
				headers: {
					...this.options.headers,
					'Content-Type': 'application/json',
					Authorization: `Bearer ${key}`,
				},
				body: JSON.stringify(this.requestBody(req, models)),
				signal: combined,
			});
		} catch (err) {
			const unreachable = new CloudError('unreachable', `Cannot connect to ${this.options.baseUrl}`);
			throw failure(err, signal, timeout, timeoutMs, unreachable);
		}
		if (!res.ok) {
			throw this.httpError(res.status, await readErrorMessage(res), res.headers);
		}

		let data: ChatResponse;
		try {
			data = (await res.json()) as ChatResponse;
		} catch (err) {
			throw failure(err, signal, timeout, timeoutMs, new CloudError('bad-response', 'Invalid JSON'));
		}
		// Algunos errores llegan dentro de una respuesta 200.
		const bodyError = data.error ?? data.choices?.[0]?.error;
		if (bodyError !== undefined) {
			const message = typeof bodyError.message === 'string' ? bodyError.message.slice(0, 160) : '';
			throw this.httpError(Number(bodyError.code) || 500, message, res.headers);
		}
		const choice = data.choices?.[0];
		const text = choice?.message?.content;
		const model = typeof data.model === 'string' ? data.model : models[0];
		// Sin texto, o vacío porque se acabó el máximo de tokens (por ejemplo, razonando): es un fallo,
		// así que responde Local. El mensaje da el modelo, el motivo y los tokens, nunca contenido.
		if (typeof text !== 'string' || (text === '' && choice?.finish_reason === 'length')) {
			throw new CloudError('bad-response', `Response has no text (${describeEmpty(model, data)})`);
		}
		const completion: Completion = { text, model };
		if (choice?.finish_reason === 'length') {
			completion.truncated = true;
		}
		return completion;
	}

	/** Cuerpo de la petición. OpenRouter lo cambia para enviar la lista de modelos. */
	protected requestBody(req: CompletionRequest, models: string[]): Record<string, unknown> {
		const body: Record<string, unknown> = {
			model: models[0],
			messages: buildChatMessages(req),
			temperature: 0,
			max_tokens: req.maxTokens,
		};
		if (req.stop.length > 0) {
			body.stop = req.stop;
		}
		return body;
	}

	/** Tipo de error; las subclases reconocen casos propios, como la política de datos. */
	protected classify(status: number, _message: string): CloudErrorKind {
		return kindFromStatus(status);
	}

	private httpError(status: number, message: string, headers: Headers): CloudError {
		const kind = this.classify(status, message);
		const retryAt = kind === 'rate-limited' ? parseRetryAt(headers, Date.now()) : undefined;
		const text = message === '' ? `HTTP ${status}` : `HTTP ${status}: ${message}`;
		return new CloudError(kind, text, status, retryAt);
	}
}

/** Fallo de red o de lectura. La cancelación de VS Code se propaga tal cual: no es un error. */
function failure(
	err: unknown,
	signal: AbortSignal,
	timeout: AbortSignal,
	timeoutMs: number,
	otherwise: CloudError,
): unknown {
	if (signal.aborted) {
		return err;
	}
	if (timeout.aborted) {
		return new CloudError('timeout', `No response in ${timeoutMs} ms`);
	}
	return otherwise;
}

/** Datos para diagnosticar una respuesta sin texto: modelo, motivo de fin y tokens. Nunca contenido. */
function describeEmpty(model: string, data: ChatResponse): string {
	const finish = data.choices?.[0]?.finish_reason;
	const output = data.usage?.completion_tokens;
	const reasoning = data.usage?.completion_tokens_details?.reasoning_tokens;
	return [
		`model: ${model.slice(0, 80)}`,
		`finish_reason: ${typeof finish === 'string' ? finish.slice(0, 20) : 'none'}`,
		`output tokens: ${typeof output === 'number' ? output : '?'}`,
		`reasoning tokens: ${typeof reasoning === 'number' ? reasoning : '?'}`,
	].join(', ');
}

/** Mensaje del cuerpo de error, recortado. Nunca se lee `metadata`, que puede traer el código enviado. */
async function readErrorMessage(res: Response): Promise<string> {
	try {
		const body = (await res.json()) as { error?: BodyError };
		const message = body.error?.message;
		return typeof message === 'string' ? message.slice(0, 160) : '';
	} catch {
		return '';
	}
}
