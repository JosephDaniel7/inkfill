// Pruebas del backend de Gemini. Usan un fetch falso: ninguna se conecta a la red.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GEMINI_MODEL, GeminiBackend } from '../backends/gemini';
import type { CompletionRequest } from '../backends/types';
import { fakeFetch, json, rejectsWith } from './helpers';

const REQUEST: CompletionRequest = {
	prefix: 'function sumar(a, b) {\n  ',
	suffix: '\n}',
	languageId: 'typescript',
	maxTokens: 64,
	stop: ['\n}'],
};

function run(fetchFn: typeof fetch) {
	const backend = new GeminiBackend({ getApiKey: async () => 'fake-key', fetchFn });
	return backend.complete(REQUEST, new AbortController().signal);
}

/** Error de Google: una lista con un solo elemento. */
function failWith(code: number, message: string): typeof fetch {
	return fakeFetch(() => json(code, [{ error: { code, message } }])).fn;
}

test('envía la petición a Gemini con la key solo en el encabezado', async () => {
	const fake = fakeFetch(() => json(200, { model: GEMINI_MODEL, choices: [{ message: { content: 'return a + b;' } }] }));
	assert.deepEqual(await run(fake.fn), { text: 'return a + b;', model: GEMINI_MODEL });
	const { url, init } = fake.calls[0];
	assert.equal(url, 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions');
	assert.equal((init.headers as Record<string, string>).Authorization, 'Bearer fake-key');
	assert.equal(String(init.body).includes('fake-key'), false);
});

test('no envía temperature ni el nivel de razonamiento', async () => {
	const fake = fakeFetch(() => json(200, { choices: [{ message: { content: 'x' } }] }));
	await run(fake.fn);
	const body = JSON.parse(String(fake.calls[0].init.body));
	assert.deepEqual(Object.keys(body).sort(), ['max_tokens', 'messages', 'model', 'stop']);
	assert.equal(body.model, GEMINI_MODEL);
	assert.equal(body.max_tokens, 64);
	assert.deepEqual(body.stop, ['\n}']);
});

test('una key inválida o bloqueada pide cambiarla', async () => {
	await rejectsWith(run(failWith(400, 'API key not valid. Please pass a valid API key.')), 'unauthorized');
	await rejectsWith(run(failWith(403, 'Your API key was reported as leaked.')), 'unauthorized');
	await rejectsWith(run(failWith(401, 'Unauthenticated')), 'unauthorized');
});

test('otros errores 400 y 403 no culpan a la key', async () => {
	await rejectsWith(run(failWith(400, 'User location is not supported for the API use.')), 'bad-request');
	await rejectsWith(run(failWith(403, 'Your project has been denied access')), 'forbidden');
});

test('si hay que verificar el proyecto, el error no muestra su número', async () => {
	const message = 'Project 123456789012 must be verified before it can use the Gemini API Free tier.';
	const err = await rejectsWith(run(failWith(403, message)), 'forbidden');
	assert.equal(err.message, 'HTTP 403: Project <id> must be verified before it can use the Gemini API Free tier.');
});

test('al llegar al límite, hace una pausa de 60 s si Google no dice cuánto esperar', async () => {
	const before = Date.now();
	const err = await rejectsWith(run(failWith(429, 'You exceeded your current quota')), 'rate-limited');
	assert.ok(err.retryAt !== undefined && err.retryAt >= before + 60_000 && err.retryAt <= Date.now() + 60_000);
});
