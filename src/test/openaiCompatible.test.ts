// Pruebas del cliente de chat genérico. Usan un fetch falso: ninguna se conecta a la red.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildChatMessages, CloudError, OpenAICompatibleBackend, parseRetryAt } from '../backends/openaiCompatible';
import type { CloudErrorKind, ServiceError } from '../backends/openaiCompatible';
import type { CompletionRequest } from '../backends/types';
import { fakeFetch, hangingFetch, json, rejectsWith } from './helpers';

const REQUEST: CompletionRequest = {
	prefix: 'function sumar(a, b) {\n  ',
	suffix: '\n}',
	languageId: 'typescript',
	maxTokens: 64,
	stop: ['\n}'],
};

/** Respuesta correcta de chat. */
const OK_BODY = { model: 'model-a', choices: [{ message: { content: 'return a + b;' } }] };

/** `key` null = sin key guardada (pasar undefined activaría el valor por defecto). */
function makeBackend(fetchFn: typeof fetch, timeoutMs = 1000, key: string | null = 'fake-key') {
	return new OpenAICompatibleBackend({
		id: 'test',
		baseUrl: 'https://api.example.test/v1',
		models: () => ['model-a'],
		getApiKey: async () => key ?? undefined,
		timeoutMs,
		fetchFn,
	});
}

function run(fetchFn: typeof fetch, timeoutMs?: number): Promise<unknown> {
	return makeBackend(fetchFn, timeoutMs).complete(REQUEST, new AbortController().signal);
}

test('el prompt lleva el lenguaje y la marca del cursor', () => {
	const [system, user] = buildChatMessages(REQUEST);
	assert.equal(system.role, 'system');
	assert.match(system.content, /<CURSOR>/);
	assert.equal(user.content, 'Language: typescript\n\nfunction sumar(a, b) {\n  <CURSOR>\n}');
});

test('envía la petición de chat con la key y los parámetros', async () => {
	const fake = fakeFetch(() => json(200, OK_BODY));
	assert.deepEqual(await run(fake.fn), { text: 'return a + b;', model: 'model-a' });
	const { url, init } = fake.calls[0];
	assert.equal(url, 'https://api.example.test/v1/chat/completions');
	assert.equal((init.headers as Record<string, string>).Authorization, 'Bearer fake-key');
	const body = JSON.parse(String(init.body));
	assert.equal(body.model, 'model-a');
	assert.equal(body.temperature, 0);
	assert.equal(body.max_tokens, 64);
	assert.deepEqual(body.stop, ['\n}']);
	assert.equal(body.messages.length, 2);
});

test('sin secuencias de parada no envía stop', async () => {
	const fake = fakeFetch(() => json(200, OK_BODY));
	await makeBackend(fake.fn).complete({ ...REQUEST, stop: [] }, new AbortController().signal);
	assert.equal('stop' in JSON.parse(String(fake.calls[0].init.body)), false);
});

test('sin key no se conecta', async () => {
	const fake = fakeFetch(() => json(200, OK_BODY));
	await rejectsWith(makeBackend(fake.fn, 1000, null).complete(REQUEST, new AbortController().signal), 'no-key');
	assert.equal(fake.calls.length, 0);
});

test('convierte los códigos HTTP en errores con tipo', async () => {
	const cases: [number, string][] = [
		[400, 'bad-request'], [401, 'unauthorized'], [402, 'no-credits'], [403, 'forbidden'], [404, 'bad-request'],
		[408, 'timeout'], [429, 'rate-limited'], [502, 'unavailable'], [503, 'unavailable'],
	];
	for (const [status, kind] of cases) {
		const fake = fakeFetch(() => json(status, { error: { code: status, message: 'fallo' } }));
		const err = await rejectsWith(run(fake.fn), kind);
		assert.equal(err.status, status);
	}
});

test('no sigue redirecciones, que podrían llevar el código a otra dirección', async () => {
	const fake = fakeFetch(() => json(307, {}));
	await rejectsWith(run(fake.fn), 'bad-request');
	assert.deepEqual(fake.calls.map(({ init }) => init.redirect), ['manual']);
});

test('los errores no incluyen la key', async () => {
	const fake = fakeFetch(() => json(401, { error: { code: 401, message: 'Invalid key' } }));
	const err = await rejectsWith(run(fake.fn), 'unauthorized');
	assert.equal(err.message, 'HTTP 401: Invalid key');
	assert.equal(err.message.includes('fake-key'), false);
});

test('tras un 429 dice cuándo reintentar', async () => {
	const fake = fakeFetch(() => json(429, { error: { message: 'Rate limit exceeded' } }, { 'Retry-After': '30' }));
	const before = Date.now();
	const err = await rejectsWith(run(fake.fn), 'rate-limited');
	assert.ok(err.retryAt !== undefined && err.retryAt >= before + 30_000 && err.retryAt <= Date.now() + 30_000);
});

test('la hora de reintento sale de Retry-After, de X-RateLimit-Reset o es de 60 s', () => {
	const now = 1_800_000_000_000;
	assert.equal(parseRetryAt(new Headers({ 'Retry-After': '10' }), now), now + 10_000);
	assert.equal(parseRetryAt(new Headers({ 'X-RateLimit-Reset': String(now + 5_000) }), now), now + 5_000);
	assert.equal(parseRetryAt(new Headers({ 'X-RateLimit-Reset': String(now / 1000 + 7) }), now), now + 7_000);
	assert.equal(parseRetryAt(new Headers(), now), now + 60_000);
});

test('un error dentro de una respuesta 200 también es un error', async () => {
	const top = fakeFetch(() => json(200, { error: { code: 429, message: 'Rate limit exceeded' } }));
	await rejectsWith(run(top.fn), 'rate-limited');
	const inChoice = fakeFetch(() => json(200, { choices: [{ error: { code: 502, message: 'Provider down' } }] }));
	await rejectsWith(run(inChoice.fn), 'unavailable');
});

test('una respuesta sin texto o que no es JSON es bad-response', async () => {
	await rejectsWith(run(fakeFetch(() => json(200, { choices: [] })).fn), 'bad-response');
	const notJson = fakeFetch(() => Promise.resolve(new Response('<html>', { status: 200 })));
	await rejectsWith(run(notJson.fn), 'bad-response');
});

test('sin texto, el error dice el modelo, el motivo de fin y los tokens, sin contenido', async () => {
	const body = {
		model: 'vendor/thinker:free',
		choices: [{ message: { content: null, reasoning: 'secreto' }, finish_reason: 'length' }],
		usage: { completion_tokens: 64, completion_tokens_details: { reasoning_tokens: 64 } },
	};
	const err = await rejectsWith(run(fakeFetch(() => json(200, body)).fn), 'bad-response');
	assert.equal(
		err.message,
		'Response has no text (model: vendor/thinker:free, finish_reason: length, output tokens: 64, reasoning tokens: 64)',
	);
	assert.equal(err.message.includes('secreto'), false);
});

test('un texto vacío por agotar el máximo es un fallo; vacío con stop, no', async () => {
	const empty = (finish: string) =>
		fakeFetch(() => json(200, { model: 'model-a', choices: [{ message: { content: '' }, finish_reason: finish }] }));
	await rejectsWith(run(empty('length').fn), 'bad-response');
	assert.deepEqual(await run(empty('stop').fn), { text: '', model: 'model-a' });
});

test('marca la respuesta cortada por el máximo de tokens', async () => {
	const body = { model: 'model-a', choices: [{ message: { content: 'a();\nb(' }, finish_reason: 'length' }] };
	assert.deepEqual(await run(fakeFetch(() => json(200, body)).fn), { text: 'a();\nb(', model: 'model-a', truncated: true });
});

test('sin conexión es unreachable; si se supera el tiempo máximo, timeout', async () => {
	await rejectsWith(run(fakeFetch(() => Promise.reject(new TypeError('fetch failed'))).fn), 'unreachable');
	await rejectsWith(run(hangingFetch().fn, 20), 'timeout');
});

test('la cancelación de VS Code no se convierte en un error de nube', async () => {
	const controller = new AbortController();
	const promise = makeBackend(hangingFetch().fn).complete(REQUEST, controller.signal);
	controller.abort();
	await assert.rejects(promise, (err: unknown) => !(err instanceof CloudError));
});

test('la URL base puede ser una función que se calcula en cada petición', async () => {
	const fake = fakeFetch(() => json(200, OK_BODY));
	let account = 'uno';
	const backend = new OpenAICompatibleBackend({
		id: 'test',
		baseUrl: async () => `https://api.example.test/${account}/v1`,
		models: () => ['model-a'],
		getApiKey: async () => 'fake-key',
		fetchFn: fake.fn,
	});
	await backend.complete(REQUEST, new AbortController().signal);
	account = 'dos';
	await backend.complete(REQUEST, new AbortController().signal);
	assert.deepEqual(fake.calls.map((call) => call.url), [
		'https://api.example.test/uno/v1/chat/completions',
		'https://api.example.test/dos/v1/chat/completions',
	]);
});

test('si falta un dato para la URL base, no se conecta', async () => {
	const fake = fakeFetch(() => json(200, OK_BODY));
	const backend = new OpenAICompatibleBackend({
		id: 'test',
		baseUrl: () => Promise.reject(new CloudError('no-key', 'No account')),
		models: () => ['model-a'],
		getApiKey: async () => 'fake-key',
		fetchFn: fake.fn,
	});
	await rejectsWith(backend.complete(REQUEST, new AbortController().signal), 'no-key');
	assert.equal(fake.calls.length, 0);
});

test('el error de conexión nombra el servicio, no la URL', async () => {
	const err = await rejectsWith(run(fakeFetch(() => Promise.reject(new TypeError('fetch failed'))).fn), 'unreachable');
	assert.equal(err.message, 'Cannot connect to test');
});

test('lee el mensaje de error en los tres formatos conocidos', async () => {
	const error = { code: 429, message: 'Too many requests' };
	for (const body of [{ error }, { success: false, errors: [error] }, [{ error }]]) {
		const err = await rejectsWith(run(fakeFetch(() => json(429, body)).fn), 'rate-limited');
		assert.equal(err.message, 'HTTP 429: Too many requests');
	}
});

test('un cuerpo de error vacío o con otro formato deja solo el código HTTP', async () => {
	for (const body of [null, [], {}, { errors: [] }, { error: null }, { error: { message: 42 } }]) {
		const err = await rejectsWith(run(fakeFetch(() => json(503, body)).fn), 'unavailable');
		assert.equal(err.message, 'HTTP 503');
	}
});

test('una lista de errores vacía en una respuesta correcta no es un fallo', async () => {
	const fake = fakeFetch(() => json(200, { ...OK_BODY, errors: [], error: null }));
	assert.deepEqual(await run(fake.fn), { text: 'return a + b;', model: 'model-a' });
});

test('un servicio puede usar su código interno para el tipo de error y la hora de reintento', async () => {
	class DailyQuotaBackend extends OpenAICompatibleBackend {
		protected override classify(status: number, error: ServiceError): CloudErrorKind {
			return error.code === 9001 ? 'rate-limited' : super.classify(status, error);
		}
		protected override retryAt(headers: Headers, now: number, error: ServiceError): number {
			return error.code === 9001 ? 1_900_000_000_000 : super.retryAt(headers, now, error);
		}
	}
	const failWith = (code: number) => new DailyQuotaBackend({
		id: 'test',
		baseUrl: 'https://api.example.test/v1',
		models: () => ['model-a'],
		getApiKey: async () => 'fake-key',
		fetchFn: fakeFetch(() => json(403, { errors: [{ code, message: 'fallo' }] })).fn,
	}).complete(REQUEST, new AbortController().signal);

	const quota = await rejectsWith(failWith(9001), 'rate-limited');
	assert.equal(quota.retryAt, 1_900_000_000_000);
	const other = await rejectsWith(failWith(9002), 'forbidden');
	assert.equal(other.retryAt, undefined);
});

test('informa de cada petición recibida y de sus tokens, también si falla o viene vacía', async () => {
	const measure = async (fetchFn: typeof fetch): Promise<string[]> => {
		const seen: string[] = [];
		const backend = new OpenAICompatibleBackend({
			id: 'test', baseUrl: 'https://api.example.test/v1', models: () => ['model-a'], getApiKey: async () => 'fake-key', timeoutMs: 20, fetchFn,
			meter: { request: () => { seen.push('petición'); }, tokens: (input, output) => { seen.push(`${input}+${output}`); } },
		});
		await backend.complete(REQUEST, new AbortController().signal).catch(() => {});
		return seen;
	};
	const usage = { prompt_tokens: 1200, completion_tokens: 30 };
	assert.deepEqual(await measure(fakeFetch(() => json(200, { ...OK_BODY, usage })).fn), ['petición', '1200+30']);
	assert.deepEqual(await measure(fakeFetch(() => json(200, { choices: [], usage })).fn), ['petición', '1200+30']);
	assert.deepEqual(await measure(fakeFetch(() => json(200, { ...OK_BODY, usage: null })).fn), ['petición']);
	assert.deepEqual(await measure(fakeFetch(() => json(429, {})).fn), ['petición']);
	assert.deepEqual(await measure(hangingFetch().fn), ['petición']);
	// Sin conexión, el servicio no recibió nada.
	assert.deepEqual(await measure(fakeFetch(() => Promise.reject(new TypeError('sin red'))).fn), []);
});
