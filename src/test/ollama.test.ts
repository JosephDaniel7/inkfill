// Pruebas del backend de Ollama, con un fetch falso: no se conectan a Ollama. Se ejecutan con: npm test

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseEndpoint } from '../backends/endpoint';
import { OLLAMA_MODEL, OllamaBackend, OllamaError, sameModel } from '../backends/ollama';
import type { OllamaErrorKind, PullProgress } from '../backends/ollama';
import type { CompletionRequest } from '../backends/types';
import { fakeFetch, json } from './helpers';
import type { FetchCall } from './helpers';

const request: CompletionRequest = { prefix: 'a();\n', suffix: '', languageId: 'typescript', maxTokens: 64, stop: [] };
const never = new AbortController().signal;

type Body = Record<string, unknown>;

/** Ollama falso: `loaded` son los modelos en memoria, y `answer` responde a lo que no sea /api/ps. */
function fakeOllama(loaded: string[], answer: (path: string, body: Body, call: FetchCall) => Promise<Response>): {
	fetchFn: typeof fetch;
	/** Peticiones recibidas, por ejemplo "/api/generate carga". */
	seen: string[];
} {
	const seen: string[] = [];
	const { fn } = fakeFetch((call) => {
		const path = new URL(call.url).pathname;
		const body = call.init.body === undefined ? {} : JSON.parse(String(call.init.body)) as Body;
		const isLoad = path === '/api/generate' && body.prompt === undefined;
		seen.push(isLoad ? `${path} carga` : path);
		return path === '/api/ps'
			? json(200, { models: loaded.map((name) => ({ name, size: 100, size_vram: 100 })) })
			: answer(path, body, call);
	});
	return { fetchFn: fn, seen };
}

/** Respuesta por partes, como la de una descarga. Cada texto llega en un trozo distinto. */
function stream(...chunks: string[]): Promise<Response> {
	return Promise.resolve(new Response(new ReadableStream({
		start(controller) {
			for (const chunk of chunks) {
				controller.enqueue(new TextEncoder().encode(chunk));
			}
			controller.close();
		},
	})));
}

/** Descarga un modelo con la respuesta dada y devuelve los avances. */
async function pull(...chunks: string[]): Promise<PullProgress[]> {
	const progress: PullProgress[] = [];
	const { fetchFn } = fakeOllama([], () => stream(...chunks));
	await new OllamaBackend({ fetchFn }).pull('m', (step) => progress.push(step), never);
	return progress;
}

function isOllamaError(kind: OllamaErrorKind): (err: unknown) => boolean {
	return (err) => err instanceof OllamaError && err.kind === kind;
}

/** Deja correr las promesas pendientes. */
function settle(): Promise<void> {
	return new Promise((resolve) => setImmediate(resolve));
}

test('marca la respuesta cortada por el máximo de tokens', async () => {
	const { fetchFn } = fakeOllama([OLLAMA_MODEL], () => json(200, { response: 'b();\nc(', done_reason: 'length' }));
	assert.equal((await new OllamaBackend({ fetchFn }).complete(request, never)).truncated, true);
});

test('una respuesta terminada no se marca como cortada', async () => {
	const { fetchFn } = fakeOllama([OLLAMA_MODEL], () => json(200, { response: 'b();', done_reason: 'stop' }));
	assert.equal((await new OllamaBackend({ fetchFn }).complete(request, never)).truncated, undefined);
});

test('con el modelo ya cargado no lo vuelve a cargar', async () => {
	const { fetchFn, seen } = fakeOllama([OLLAMA_MODEL], () => json(200, { response: 'b();' }));
	await new OllamaBackend({ fetchFn }).complete(request, never);
	assert.deepEqual(seen, ['/api/ps', '/api/generate']);
});

test('usa el modelo elegido en cada petición', async () => {
	const asked: unknown[] = [];
	const { fetchFn } = fakeOllama(['uno', 'dos'], (_path, body) => {
		asked.push(body.model);
		return json(200, { response: 'b();' });
	});
	let model = 'uno';
	const ollama = new OllamaBackend({ model: () => model, fetchFn });
	assert.equal((await ollama.complete(request, never)).model, 'uno');
	model = 'dos';
	assert.equal((await ollama.complete(request, never)).model, 'dos');
	assert.deepEqual(asked, ['uno', 'dos']);
});

test('cancelar una petición no corta la carga del modelo, y la siguiente espera la misma', async () => {
	let finishLoad: (res: Response) => void = () => {};
	let loadSignal: AbortSignal | null | undefined;
	const { fetchFn, seen } = fakeOllama([], (_path, body, call) => {
		if (body.prompt !== undefined) {
			return json(200, { response: 'b();' });
		}
		loadSignal = call.init.signal;
		return new Promise((resolve) => { finishLoad = resolve; });
	});
	const ollama = new OllamaBackend({ fetchFn });
	const typing = new AbortController();
	const first = ollama.complete(request, typing.signal);
	await settle();
	typing.abort();
	await assert.rejects(first, { name: 'AbortError' });
	assert.equal(loadSignal?.aborted, false);

	const second = ollama.complete(request, never);
	await settle();
	finishLoad(new Response('{}'));
	assert.equal((await second).text, 'b();');
	assert.deepEqual(seen, ['/api/ps', '/api/generate carga', '/api/generate']);
});

test('cerrar la extensión sí corta la carga', async () => {
	let loadSignal: AbortSignal | null | undefined;
	const { fetchFn } = fakeOllama([], (_path, _body, call) => {
		loadSignal = call.init.signal;
		return json(200, {});
	});
	const lifetime = new AbortController();
	await new OllamaBackend({ fetchFn, lifetime: lifetime.signal }).preload(never);
	lifetime.abort();
	assert.equal(loadSignal?.aborted, true);
});

test('la carga se puede cortar: quien la espera recibe una cancelación, y la siguiente empieza de nuevo', async () => {
	const loads: AbortSignal[] = [];
	const { fetchFn } = fakeOllama([], (_path, body, { init }) => {
		if (body.prompt !== undefined) {
			return json(200, { response: 'x' });
		}
		loads.push(init.signal as AbortSignal);
		return loads.length > 1 ? json(200, {}) : new Promise((_resolve, reject) => {
			init.signal?.addEventListener('abort', () => reject(init.signal?.reason));
		});
	});
	const backend = new OllamaBackend({ fetchFn });
	const waiting = backend.complete(request, never);
	await settle();
	backend.cancelLoad();
	await assert.rejects(waiting, { name: 'AbortError' });
	assert.equal(loads[0].aborted, true);
	assert.equal((await backend.complete(request, never)).text, 'x');
	assert.equal(loads.length, 2);
});

test('si la carga falla, la petición falla con la causa y la siguiente lo intenta de nuevo', async () => {
	let status = 404;
	const { fetchFn } = fakeOllama([], () => json(status, { response: 'b();' }));
	const ollama = new OllamaBackend({ fetchFn });
	await assert.rejects(ollama.complete(request, never), isOllamaError('model-not-found'));
	status = 200;
	assert.equal((await ollama.complete(request, never)).text, 'b();');
});

test('si Ollama no responde, el error lo dice', async () => {
	const { fn } = fakeFetch(() => Promise.reject(new TypeError('fetch failed')));
	const ollama = new OllamaBackend({ fetchFn: fn });
	await assert.rejects(ollama.complete(request, never), isOllamaError('unreachable'));
	await assert.rejects(ollama.hasModel('m', never), isOllamaError('unreachable'));
	assert.equal(await ollama.isAvailable(never), false);
});

test('sabe si un modelo está descargado, sin distinguir mayúsculas', async () => {
	const { fetchFn } = fakeOllama([], () => json(200, { models: [{ name: 'qwen:7b-q4_k_m' }, null, {}] }));
	const ollama = new OllamaBackend({ fetchFn });
	assert.equal(await ollama.hasModel('qwen:7b-q4_K_M', never), true);
	assert.equal(await ollama.hasModel('qwen:7b', never), false);
});

test('lista los modelos y sabe cuáles rellenan huecos, sin más peticiones', async () => {
	const { fetchFn, seen } = fakeOllama([], () => json(200, { models: [
		{ name: 'a:1b', size: 5, details: { parameter_size: '1B' }, capabilities: ['completion', 'insert'] },
		{ name: 'b:latest', size: 7, capabilities: ['completion'] },
		null,
		{ size: 1 },
	] }));
	assert.deepEqual(await new OllamaBackend({ fetchFn }).listModels(never), [
		{ name: 'a:1b', parameters: '1B', bytes: 5, canFill: true },
		{ name: 'b:latest', parameters: undefined, bytes: 7, canFill: false },
	]);
	assert.deepEqual(seen, ['/api/tags']);
});

test('si la lista no dice qué sabe hacer un modelo, lo pregunta enviando solo su nombre', async () => {
	const bodies: Body[] = [];
	const { fetchFn, seen } = fakeOllama([], (path, body) => {
		if (path === '/api/tags') {
			return json(200, { models: [{ name: 'a:1b', size: 5 }] });
		}
		bodies.push(body);
		return json(200, { capabilities: ['completion', 'insert'] });
	});
	const [model] = await new OllamaBackend({ fetchFn }).listModels(never);
	assert.equal(model.canFill, true);
	assert.deepEqual(seen, ['/api/tags', '/api/show']);
	assert.deepEqual(bodies, [{ model: 'a:1b' }]);
});

test('un nombre sin etiqueta es el mismo modelo con ":latest"', () => {
	assert.equal(sameModel('Starcoder2', 'starcoder2:latest'), true);
	assert.equal(sameModel('starcoder2', 'starcoder2:3b'), false);
	assert.equal(sameModel('localhost:5000/modelo', 'localhost:5000/modelo:latest'), true);
});

test('una lista de modelos con otro formato es un error', async () => {
	const { fetchFn } = fakeOllama([], () => json(200, null));
	await assert.rejects(new OllamaBackend({ fetchFn }).hasModel('m', never), isOllamaError('bad-response'));
});

test('sabe si un modelo cargado cabe entero en la gráfica', async () => {
	const { fn } = fakeFetch(() => json(200, {
		models: [{ name: 'entero', size: 100, size_vram: 100 }, { name: 'partido', size: 100, size_vram: 60 }],
	}));
	const ollama = new OllamaBackend({ fetchFn: fn });
	assert.equal(await ollama.fitsInGpu('entero', never), true);
	assert.equal(await ollama.fitsInGpu('partido', never), false);
	assert.equal(await ollama.fitsInGpu('otro', never), undefined);
});

test('liberar un modelo no envía código', async () => {
	let sent: Body = {};
	const { fetchFn } = fakeOllama([], (_path, body) => {
		sent = body;
		return json(200, { done_reason: 'unload' });
	});
	await new OllamaBackend({ fetchFn }).unload('m', never);
	assert.deepEqual(sent, { model: 'm', keep_alive: 0, stream: false });
});

test('la descarga suma el avance de todos los archivos', async () => {
	assert.deepEqual(await pull(
		'{"status":"pulling manifest"}\n',
		'{"status":"pulling a","digest":"a","total":100}\n{"status":"pulling a","digest":"a","total":100,"completed":40}\n',
		'{"status":"pulling a","digest":"a","total":100,"completed":100}\n',
		'{"status":"pulling b","digest":"b","total":10,"completed":10}\n{"status":"success"}\n',
	), [
		{ completed: 0, total: 100 }, { completed: 40, total: 100 }, { completed: 100, total: 100 }, { completed: 110, total: 110 },
	]);
});

test('la descarga entiende líneas partidas y sin salto final', async () => {
	assert.deepEqual(
		await pull('{"status":"x","dig', 'est":"a","total":5,"completed":5}\n{"status":"suc', 'cess"}'),
		[{ completed: 5, total: 5 }],
	);
});

test('una descarga que no termina bien es un error', async () => {
	await assert.rejects(pull('{"status":"pulling manifest"}\n', '{"error":"file does not exist"}\n'), (err) => (
		err instanceof OllamaError && err.kind === 'download-failed' && err.message === 'file does not exist'
	));
	await assert.rejects(pull('{"status":"pulling manifest"}\n'), isOllamaError('download-failed'));
	await assert.rejects(pull('esto no es JSON\n'), isOllamaError('bad-response'));
});

test('una descarga se puede cancelar', async () => {
	const controller = new AbortController();
	const { fetchFn } = fakeOllama([], (_path, _body, { init }) => Promise.resolve(new Response(new ReadableStream({
		start(body) {
			body.enqueue(new TextEncoder().encode('{"status":"x","digest":"a","total":9,"completed":1}\n'));
			init.signal?.addEventListener('abort', () => body.error(init.signal?.reason));
		},
	}))));
	const pulling = new OllamaBackend({ fetchFn }).pull('m', () => controller.abort(), controller.signal);
	await assert.rejects(pulling, { name: 'AbortError' });
});

const REMOTE = 'http://192.168.1.20:11434';

/** Backend con Ollama en la dirección dada y las peticiones que hace, con su dirección completa. */
function backendAt(address: () => string, confirmed: boolean, onCall: () => void = () => {}): { backend: OllamaBackend; calls: FetchCall[] } {
	const { fn, calls } = fakeFetch((call) => {
		onCall();
		return call.url.endsWith('/api/ps')
			? json(200, { models: [{ name: OLLAMA_MODEL, size: 100, size_vram: 0 }] })
			: json(200, { response: 'b();', models: [], status: 'success' });
	});
	return { backend: new OllamaBackend({ fetchFn: fn, endpoint: () => parseEndpoint(address()), confirmed: () => confirmed }), calls };
}

test('otro equipo sin confirmar no recibe ninguna petición, ni siquiera sin código', async () => {
	const { backend, calls } = backendAt(() => REMOTE, false);
	const blocked = isOllamaError('not-confirmed');
	await assert.rejects(backend.complete(request, never), blocked);
	await assert.rejects(backend.preload(never), blocked);
	await assert.rejects(backend.listModels(never), blocked);
	await assert.rejects(backend.hasModel('m', never), blocked);
	await assert.rejects(backend.fitsInGpu('m', never), blocked);
	await assert.rejects(backend.unload('m', never), blocked);
	await assert.rejects(backend.pull('m', () => {}, never), blocked);
	assert.equal(await backend.isAvailable(never), false);
	assert.equal(calls.length, 0);
});

test('sin decir si está confirmado, otro equipo tampoco recibe nada', async () => {
	const { fn, calls } = fakeFetch(() => json(200, {}));
	const backend = new OllamaBackend({ fetchFn: fn, endpoint: () => parseEndpoint(REMOTE) });
	await assert.rejects(backend.complete(request, never), isOllamaError('not-confirmed'));
	assert.equal(calls.length, 0);
});

test('otro equipo confirmado recibe las peticiones en su dirección', async () => {
	const { backend, calls } = backendAt(() => `${REMOTE}/ollama/`, true);
	assert.equal((await backend.complete(request, never)).text, 'b();');
	assert.deepEqual(calls.map(({ url }) => url), [`${REMOTE}/ollama/api/ps`, `${REMOTE}/ollama/api/generate`]);
	// No sabemos si ese equipo tiene gráfica: no se dice que el modelo no cabe.
	assert.equal(await backend.fitsInGpu(OLLAMA_MODEL, never), undefined);
});

test('el código que no puede salir del equipo no llega a otro, aunque esté confirmado', async () => {
	const { backend, calls } = backendAt(() => REMOTE, true);
	await assert.rejects(backend.complete({ ...request, keepHere: true }, never), isOllamaError('must-stay'));
	assert.equal(calls.length, 0);
	const here = backendAt(() => 'http://127.0.0.1:9999', false);
	assert.equal((await here.backend.complete({ ...request, keepHere: true }, never)).text, 'b();');
});

test('si la dirección cambia a mitad de una petición, el código va a la que se comprobó', async () => {
	let address = 'http://localhost:11434';
	const { backend, calls } = backendAt(() => address, true, () => { address = REMOTE; });
	await backend.complete({ ...request, keepHere: true }, never);
	const sent = calls.filter(({ init }) => init.body !== undefined);
	assert.deepEqual(sent.map(({ url }) => url), ['http://localhost:11434/api/generate']);
});

test('una dirección que no es válida no envía nada', async () => {
	const { backend, calls } = backendAt(() => 'ftp://x', true);
	await assert.rejects(backend.complete(request, never), isOllamaError('bad-endpoint'));
	assert.equal(calls.length, 0);
});

test('no sigue redirecciones, que podrían llevar el código a otra dirección', async () => {
	const { fn, calls } = fakeFetch(() => Promise.resolve(new Response(null, { status: 307, headers: { Location: 'http://example.com' } })));
	await assert.rejects(new OllamaBackend({ fetchFn: fn }).complete(request, never), isOllamaError('http'));
	assert.deepEqual(calls.map(({ init }) => init.redirect), ['manual']);
});

test('los fragmentos de otros archivos van delante del código', async () => {
	let prompt: unknown;
	const { fetchFn } = fakeOllama([OLLAMA_MODEL], (_path, body) => {
		prompt = body.prompt;
		return json(200, { response: 'b();' });
	});
	const backend = new OllamaBackend({ fetchFn });
	await backend.complete({ ...request, otherFiles: '// File: a.ts\n\n' }, never);
	assert.equal(prompt, '// File: a.ts\n\na();\n');
	await backend.complete(request, never);
	assert.equal(prompt, 'a();\n');
});
