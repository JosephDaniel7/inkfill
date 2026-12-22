// Backend local: Ollama con FIM nativo (POST /api/generate con prompt + suffix).
// También descarga, carga y libera modelos. Sin dependencias: solo fetch nativo. No importa vscode.

import { fitContext } from '../completion/context';
import { DEFAULT_ENDPOINT } from './endpoint';
import type { Endpoint } from './endpoint';
import type { Backend, Completion, CompletionRequest } from './types';

/** Variante base de Qwen2.5-Coder (no instruct): su plantilla arma el FIM. */
export const OLLAMA_MODEL = 'qwen2.5-coder:1.5b-base-q8_0';
/** Mantiene el modelo cargado 30 minutos para no recargarlo en cada sugerencia. */
const KEEP_ALIVE = '30m';
/** Contexto fijo: debe ser igual en la carga y en cada petición, o Ollama recarga el modelo. */
const NUM_CTX = 4096;
/** Tokens de código que se envían como mucho. Deja sitio a la respuesta y margen, porque se calculan a ojo. */
const MAX_INPUT_TOKENS = 3400;

export type OllamaErrorKind =
	| 'unreachable' | 'model-not-found' | 'http' | 'bad-response' | 'download-failed'
	/** La dirección no es válida, o es la de otro equipo que el usuario no ha confirmado. */
	| 'bad-endpoint' | 'not-confirmed'
	/** Ollama corre en otro equipo y ese código no puede salir de este. */
	| 'must-stay';

/** Error con tipo: la interfaz decide qué mensaje mostrar según `kind`. */
export class OllamaError extends Error {
	readonly kind: OllamaErrorKind;

	constructor(kind: OllamaErrorKind, message: string) {
		super(message);
		this.name = 'OllamaError';
		this.kind = kind;
	}
}

export interface OllamaOptions {
	/** Modelo de las sugerencias. Se lee en cada petición: un cambio vale para la siguiente. */
	model?: () => string;
	/** Dirección de Ollama; undefined si la del ajuste no es válida. También se lee en cada petición. */
	endpoint?: () => Endpoint | undefined;
	/** El usuario aceptó enviar su código a ese otro equipo. Sin confirmar, no se le envía ninguna petición. */
	confirmed?: (endpoint: Endpoint) => boolean;
	/** Se aborta cuando la extensión se cierra. Corta la carga del modelo, que no depende de cada petición. */
	lifetime?: AbortSignal;
	/** El fetch que se usa; las pruebas pasan uno falso. */
	fetchFn?: typeof fetch;
}

/** Avance de una descarga, en bytes. `total` es 0 mientras Ollama no sabe cuánto va a bajar. */
export interface PullProgress {
	completed: number;
	total: number;
}

/** Cuerpo de una petición POST: siempre dice de qué modelo se trata. */
type RequestBody = { model: string } & Record<string, unknown>;

/** Lo que se lee de la respuesta de /api/generate; todo es opcional porque viene de fuera. */
interface GenerateResponse {
	response?: unknown;
	done_reason?: unknown;
}

/** Un modelo de /api/tags (descargados) o de /api/ps (cargados en memoria). */
interface ModelEntry {
	name?: unknown;
	/** Bytes que ocupa en memoria y cuántos de ellos están en la gráfica; solo en /api/ps. */
	size?: unknown;
	size_vram?: unknown;
	/** Solo en /api/tags; `capabilities` falta en las versiones antiguas de Ollama. */
	details?: { parameter_size?: unknown } | null;
	capabilities?: unknown;
}

/** Un modelo descargado. */
export interface InstalledModel {
	name: string;
	/** Tamaño en parámetros, por ejemplo "1.5B"; undefined si Ollama no lo dice. */
	parameters: string | undefined;
	/** Lo que ocupa en el disco. */
	bytes: number;
	/** Sabe rellenar huecos: tiene en cuenta el código de después del cursor. */
	canFill: boolean;
}

export class OllamaBackend implements Backend {
	readonly id = 'ollama';
	readonly kind = 'local';
	private readonly options: OllamaOptions;
	private readonly lifetime: AbortSignal;
	/** Carga en curso, compartida por todas las peticiones que la esperan. */
	private loading: { model: string; done: Promise<void>; controller: AbortController } | undefined;

	constructor(options: OllamaOptions = {}) {
		this.options = options;
		this.lifetime = options.lifetime ?? new AbortController().signal;
	}

	/** Modelo con el que se piden las sugerencias. */
	get model(): string {
		return this.options.model?.() ?? OLLAMA_MODEL;
	}

	/** GET /api/version: responde si Ollama está en marcha. No envía datos. */
	async isAvailable(signal: AbortSignal): Promise<boolean> {
		try {
			return (await this.fetch(this.target(), '/api/version', { signal })).ok;
		} catch {
			return false;
		}
	}

	/** Precarga el modelo. `signal` deja de esperar, pero la carga sigue: servirá para la primera sugerencia. */
	async preload(signal: AbortSignal): Promise<void> {
		await orAbort(this.load(this.model), signal);
	}

	/** Corta la carga en curso, si la hay: quien la espera recibe un AbortError. */
	cancelLoad(): void {
		this.loading?.controller.abort();
	}

	/** Pide la sugerencia: prompt = fragmentos de otros archivos y código antes del cursor, suffix = código después. */
	async complete(req: CompletionRequest, signal: AbortSignal): Promise<Completion> {
		const { model } = this;
		// Se lee una vez: el código va a la misma dirección que se comprueba aquí, aunque el ajuste cambie mientras tanto.
		const target = this.target();
		if (target.remote && req.keepHere === true) {
			throw new OllamaError('must-stay', 'This code must stay on this computer');
		}
		// Si la petición cargara el modelo, cancelarla cortaría la carga: quien teclea sin parar nunca lo tendría listo.
		if (this.loading?.model === model || !(await this.isLoaded(model, signal))) {
			await orAbort(this.load(model), signal);
		}
		const options: Record<string, unknown> = {
			temperature: 0,
			num_predict: req.maxTokens,
			num_ctx: NUM_CTX,
		};
		if (req.stop.length > 0) {
			options.stop = req.stop;
		}
		const { otherFiles, prefix, suffix } = fitContext({ ...req, otherFiles: req.otherFiles ?? '' }, MAX_INPUT_TOKENS);
		const data = await this.generate({
			model,
			prompt: otherFiles + prefix,
			suffix,
			keep_alive: KEEP_ALIVE,
			options,
		}, signal, target);
		if (typeof data.response !== 'string') {
			throw new OllamaError('bad-response', 'Ollama response has no text');
		}
		const completion: Completion = { text: data.response, model };
		// done_reason "length": se acabó num_predict antes de terminar.
		if (data.done_reason === 'length') {
			completion.truncated = true;
		}
		return completion;
	}

	/** GET /api/tags: los modelos descargados y si sirven para completar código. No envía datos. */
	async listModels(signal: AbortSignal): Promise<InstalledModel[]> {
		const entries = await this.modelList('/api/tags', signal);
		const models = entries.map(async (entry): Promise<InstalledModel[]> => {
			const { name, size, details } = entry;
			if (typeof name !== 'string') {
				return [];
			}
			const parameters = details?.parameter_size;
			return [{
				name,
				parameters: typeof parameters === 'string' && parameters !== '' ? parameters : undefined,
				bytes: typeof size === 'number' ? size : 0,
				canFill: canFill(entry.capabilities ?? await this.capabilities(name, signal)),
			}];
		});
		return (await Promise.all(models)).flat();
	}

	/** GET /api/tags: dice si un modelo está descargado. No envía datos. */
	async hasModel(model: string, signal: AbortSignal): Promise<boolean> {
		return (await this.findModel('/api/tags', model, signal)) !== undefined;
	}

	/**
	 * GET /api/ps: dice si un modelo cargado cabe entero en la gráfica; si no, parte va a la CPU y es más lento.
	 * Devuelve undefined si no está cargado o si Ollama corre en otro equipo, que puede no tener gráfica. No envía datos.
	 */
	async fitsInGpu(model: string, signal: AbortSignal): Promise<boolean | undefined> {
		if (this.target().remote) {
			return undefined;
		}
		const entry = await this.findModel('/api/ps', model, signal);
		if (typeof entry?.size !== 'number' || typeof entry.size_vram !== 'number') {
			return undefined;
		}
		return entry.size_vram >= entry.size;
	}

	/** Libera la memoria de un modelo. Si no estaba cargado, no hace nada. */
	async unload(model: string, signal: AbortSignal): Promise<void> {
		await this.generate({ model, keep_alive: 0 }, signal);
	}

	/**
	 * POST /api/pull: Ollama descarga un modelo de su registro en internet, que solo recibe el nombre.
	 * Si se cancela, Ollama guarda lo descargado y la próxima vez sigue desde ahí.
	 */
	async pull(model: string, onProgress: (progress: PullProgress) => void, signal: AbortSignal): Promise<void> {
		const res = await this.request('/api/pull', { model }, signal);
		// Un modelo son varios archivos, y Ollama informa de cada uno por separado: aquí se suman.
		const files = new Map<string, PullProgress>();
		let finished = false;
		for await (const event of readJsonLines(res, signal)) {
			if (typeof event.error === 'string') {
				throw new OllamaError('download-failed', event.error.slice(0, 300));
			}
			finished = event.status === 'success';
			if (typeof event.digest === 'string' && typeof event.total === 'number') {
				const completed = typeof event.completed === 'number' ? event.completed : 0;
				files.set(event.digest, { completed, total: event.total });
				onProgress(sumProgress(files.values()));
			}
		}
		if (!finished) {
			throw new OllamaError('download-failed', 'The download ended before it was complete');
		}
	}

	/** GET /api/ps: dice si un modelo está cargado en memoria. */
	private async isLoaded(model: string, signal: AbortSignal): Promise<boolean> {
		return (await this.findModel('/api/ps', model, signal)) !== undefined;
	}

	/** Carga un modelo sin generar nada (una petición sin prompt). Si ya se está cargando, espera la misma carga. */
	private load(model: string): Promise<void> {
		if (this.loading?.model === model) {
			return this.loading.done;
		}
		const controller = new AbortController();
		const signal = AbortSignal.any([this.lifetime, controller.signal]);
		const done = this.generate({ model, keep_alive: KEEP_ALIVE, options: { num_ctx: NUM_CTX } }, signal)
			.then(() => {})
			.finally(() => {
				if (this.loading?.done === done) {
					this.loading = undefined;
				}
			});
		// Si todos dejan de esperar y la carga falla, el error no debe quedar sin atender.
		done.catch(() => {});
		this.loading = { model, done, controller };
		return done;
	}

	/** POST /api/show: lo que sabe hacer un modelo, para las versiones que no lo dicen en la lista. Solo envía su nombre. */
	private async capabilities(model: string, signal: AbortSignal): Promise<unknown> {
		const data = await readJson(await this.request('/api/show', { model }, signal), signal);
		return (data as { capabilities?: unknown } | null)?.capabilities;
	}

	/** Busca un modelo en una lista de Ollama. */
	private async findModel(path: string, model: string, signal: AbortSignal): Promise<ModelEntry | undefined> {
		return (await this.modelList(path, signal))
			.find((entry) => typeof entry.name === 'string' && sameModel(entry.name, model));
	}

	private async modelList(path: string, signal: AbortSignal): Promise<ModelEntry[]> {
		const data = (await readJson(await this.request(path, undefined, signal), signal)) as { models?: unknown } | null;
		if (!Array.isArray(data?.models)) {
			throw new OllamaError('bad-response', `Ollama returned no model list (${path})`);
		}
		return (data.models as (ModelEntry | null)[]).filter((entry) => entry !== null);
	}

	/** POST /api/generate con la respuesta en un solo JSON. */
	private async generate(body: RequestBody, signal: AbortSignal, target = this.target()): Promise<GenerateResponse> {
		const res = await this.request('/api/generate', { ...body, stream: false }, signal, target);
		return ((await readJson(res, signal)) ?? {}) as GenerateResponse;
	}

	/** GET o, si hay `body`, POST. Convierte los fallos en OllamaError; una cancelación se propaga tal cual. */
	private async request(
		path: string,
		body: RequestBody | undefined,
		signal: AbortSignal,
		target = this.target(),
	): Promise<Response> {
		let res: Response;
		try {
			res = await this.fetch(target, path, body === undefined ? { signal } : {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: JSON.stringify(body),
				signal,
			});
		} catch (err) {
			if (signal.aborted) {
				throw err;
			}
			throw new OllamaError('unreachable', `Cannot connect to ${target.url}`);
		}
		if (res.status === 404 && body !== undefined) {
			throw new OllamaError('model-not-found', `Model ${body.model} not found`);
		}
		if (!res.ok) {
			throw new OllamaError('http', `HTTP ${res.status}`);
		}
		return res;
	}

	/** Adónde va una petición. Falla si la dirección no es válida o es otro equipo sin confirmar. */
	private target(): Endpoint {
		const { endpoint = () => DEFAULT_ENDPOINT, confirmed } = this.options;
		const target = endpoint();
		if (target === undefined) {
			throw new OllamaError('bad-endpoint', 'The Ollama address is not valid');
		}
		if (target.remote && confirmed?.(target) !== true) {
			throw new OllamaError('not-confirmed', 'Ollama is set to another computer that is not confirmed');
		}
		return target;
	}

	/** Todas las peticiones pasan por aquí. No sigue redirecciones: llevarían el código a una dirección sin confirmar. */
	private fetch({ url }: Endpoint, path: string, init: RequestInit): Promise<Response> {
		return (this.options.fetchFn ?? fetch)(`${url}${path}`, { ...init, redirect: 'manual' });
	}
}

/** Dos nombres del mismo modelo: no distinguen mayúsculas y, sin etiqueta, Ollama entiende ":latest". */
export function sameModel(a: string, b: string): boolean {
	const full = (name: string): string => (/:[^/]*$/.test(name) ? name : `${name}:latest`).toLowerCase();
	return full(a) === full(b);
}

/** "insert" es como llama Ollama a rellenar el hueco entre dos textos. */
function canFill(capabilities: unknown): boolean {
	return Array.isArray(capabilities) && capabilities.includes('insert');
}

/** Lee el JSON de una respuesta. */
async function readJson(res: Response, signal: AbortSignal): Promise<unknown> {
	try {
		return await res.json();
	} catch (err) {
		if (signal.aborted) {
			throw err;
		}
		throw new OllamaError('bad-response', 'Invalid JSON from Ollama');
	}
}

/** Lee una respuesta con un objeto JSON por línea, a medida que llega. */
async function* readJsonLines(res: Response, signal: AbortSignal): AsyncGenerator<Record<string, unknown>> {
	const decoder = new TextDecoder();
	let pending = '';
	try {
		for await (const chunk of res.body ?? []) {
			pending += decoder.decode(chunk as Uint8Array, { stream: true });
			const lines = pending.split('\n');
			// La última puede estar a medias: se completa con el siguiente trozo.
			pending = lines.pop() ?? '';
			for (const line of lines) {
				yield* parseLine(line);
			}
		}
	} catch (err) {
		if (signal.aborted || err instanceof OllamaError) {
			throw err;
		}
		throw new OllamaError('unreachable', 'Lost the connection to Ollama');
	}
	yield* parseLine(pending);
}

/** El objeto de una línea; nada si está vacía. */
function parseLine(line: string): Record<string, unknown>[] {
	if (line.trim() === '') {
		return [];
	}
	try {
		const value: unknown = JSON.parse(line);
		return typeof value === 'object' && value !== null ? [value as Record<string, unknown>] : [];
	} catch {
		throw new OllamaError('bad-response', 'Invalid JSON from Ollama');
	}
}

function sumProgress(files: Iterable<PullProgress>): PullProgress {
	const sum: PullProgress = { completed: 0, total: 0 };
	for (const { completed, total } of files) {
		sum.completed += completed;
		sum.total += total;
	}
	return sum;
}

/** Espera una promesa compartida, pero deja de esperar si se cancela `signal`; la promesa sigue su curso. */
function orAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
	return new Promise((resolve, reject) => {
		if (signal.aborted) {
			reject(signal.reason);
			return;
		}
		const onAbort = (): void => reject(signal.reason);
		signal.addEventListener('abort', onAbort, { once: true });
		promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', onAbort));
	});
}
