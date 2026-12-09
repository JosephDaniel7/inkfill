// Pruebas del backend de OpenRouter. Usan un fetch falso: ninguna se conecta a la red.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { cleanModelList, DEFAULT_CLOUD_MODELS, OpenRouterBackend } from '../backends/openrouter';
import type { CompletionRequest } from '../backends/types';
import { fakeFetch, json, rejectsWith } from './helpers';

const REQUEST: CompletionRequest = {
	prefix: 'function sumar(a, b) {\n  ',
	suffix: '\n}',
	languageId: 'typescript',
	maxTokens: 64,
	stop: ['\n}'],
};
const MODELS = ['vendor/first:free', 'vendor/second:free'];

function run(fetchFn: typeof fetch) {
	const backend = new OpenRouterBackend({ models: () => MODELS, getApiKey: async () => 'fake-key', fetchFn });
	return backend.complete(REQUEST, new AbortController().signal);
}

/** Respuesta correcta, firmada por el modelo dado. */
function answer(model: string): Promise<Response> {
	return json(200, { model, choices: [{ message: { content: 'return a + b;' } }] });
}

test('envía la lista completa en models, no un solo model', async () => {
	const fake = fakeFetch(() => answer('vendor/first:free'));
	await run(fake.fn);
	assert.equal(fake.calls[0].url, 'https://openrouter.ai/api/v1/chat/completions');
	const body = JSON.parse(String(fake.calls[0].init.body));
	assert.deepEqual(body.models, MODELS);
	assert.equal('model' in body, false);
});

test('desactiva el razonamiento para que el máximo de tokens vaya a la respuesta', async () => {
	const fake = fakeFetch(() => answer('vendor/first:free'));
	await run(fake.fn);
	assert.deepEqual(JSON.parse(String(fake.calls[0].init.body)).reasoning, { effort: 'none' });
});

test('añade los encabezados de atribución además de la key', async () => {
	const fake = fakeFetch(() => answer('vendor/first:free'));
	await run(fake.fn);
	const headers = fake.calls[0].init.headers as Record<string, string>;
	assert.equal(headers['HTTP-Referer'], 'https://github.com/JosephDaniel7/inkfill');
	assert.equal(headers['X-OpenRouter-Title'], 'Inkfill');
	assert.equal(headers.Authorization, 'Bearer fake-key');
});

test('devuelve el modelo que respondió, aunque sea uno de respaldo', async () => {
	const result = await run(fakeFetch(() => answer('vendor/second:free')).fn);
	assert.equal(result.model, 'vendor/second:free');
});

test('reconoce el rechazo por la configuración de privacidad', async () => {
	const message = 'No endpoints found matching your data policy (Free model publication). ' +
		'Configure: https://openrouter.ai/settings/privacy';
	await rejectsWith(run(fakeFetch(() => json(404, { error: { code: 404, message } })).fn), 'data-policy');
});

test('un 404 por otro motivo sigue siendo bad-request', async () => {
	const body = { error: { code: 404, message: 'No endpoints found for vendor/x' } };
	await rejectsWith(run(fakeFetch(() => json(404, body)).fn), 'bad-request');
});

test('los modelos por defecto son todos gratuitos', () => {
	for (const model of DEFAULT_CLOUD_MODELS) {
		assert.ok(model.endsWith(':free'), model);
	}
});

test('la lista de modelos quita espacios, vacíos y repetidos', () => {
	assert.deepEqual(cleanModelList([' a/b:free ', '', 'a/b:free', 42, 'c/d:free']), ['a/b:free', 'c/d:free']);
});

test('sin modelos válidos se usa la lista por defecto', () => {
	for (const value of [undefined, 'a/b:free', [], ['  '], [1, 2]]) {
		assert.deepEqual(cleanModelList(value), DEFAULT_CLOUD_MODELS);
	}
});

test('la lista por defecto coincide con la de package.json', () => {
	// Las pruebas se ejecutan desde out/test, así que package.json está dos carpetas más arriba.
	const pkg = JSON.parse(readFileSync(join(__dirname, '..', '..', 'package.json'), 'utf8'));
	assert.deepEqual(pkg.contributes.configuration.properties['inkfill.cloud.models'].default, DEFAULT_CLOUD_MODELS);
});
