// Pruebas del router. Usan backends falsos: ninguna se conecta a la red.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CloudError } from '../backends/openaiCompatible';
import type { Backend, Completion, CompletionRequest } from '../backends/types';
import { decideRoute, Router } from '../router';
import type { RouteState } from '../router';

const REQUEST: CompletionRequest = { prefix: 'a', suffix: 'b', languageId: 'typescript', maxTokens: 64, stop: [] };

/** Estado con todo listo para la nube; cada prueba cambia lo que necesita. */
const READY: RouteState = { mode: 'cloud', consent: true, localOnly: false, sensitive: false, hasKey: true };

/** Backend falso: cuenta las llamadas y responde con la función dada. */
function fakeBackend(kind: 'local' | 'cloud', respond: () => Promise<Completion>): Backend & { calls: number } {
	const backend = {
		id: kind,
		kind,
		calls: 0,
		isAvailable: async () => true,
		complete: async (): Promise<Completion> => {
			backend.calls++;
			return respond();
		},
	};
	return backend;
}

const ok = (model: string) => async (): Promise<Completion> => ({ text: 'x', model });
const fail = (err: unknown) => async (): Promise<Completion> => {
	throw err;
};
const signal = (): AbortSignal => new AbortController().signal;

test('decide Local o Nube según el modo y las reglas', () => {
	const now = 1000;
	assert.deepEqual(decideRoute(READY, now, 0), { target: 'cloud' });
	assert.deepEqual(decideRoute({ ...READY, mode: 'local' }, now, 0), { target: 'local', reason: 'mode' });
	assert.deepEqual(decideRoute({ ...READY, localOnly: true }, now, 0), { target: 'local', reason: 'local-only' });
	assert.deepEqual(decideRoute({ ...READY, sensitive: true }, now, 0), { target: 'local', reason: 'sensitive' });
	assert.deepEqual(decideRoute({ ...READY, consent: false }, now, 0), { target: 'local', reason: 'no-consent' });
	assert.deepEqual(decideRoute({ ...READY, hasKey: false }, now, 0), { target: 'local', reason: 'no-key' });
	assert.deepEqual(decideRoute(READY, now, now + 1), { target: 'local', reason: 'paused' });
});

test('en Nube responde la nube', async () => {
	const local = fakeBackend('local', ok('local-model'));
	const cloud = fakeBackend('cloud', ok('cloud-model'));
	const result = await new Router(local, cloud).complete(REQUEST, READY, signal());
	assert.equal(result.backend, 'cloud');
	assert.equal(result.model, 'cloud-model');
	assert.equal(local.calls, 0);
});

test('un archivo sensible nunca llega a la nube', async () => {
	const local = fakeBackend('local', ok('local-model'));
	const cloud = fakeBackend('cloud', ok('cloud-model'));
	const result = await new Router(local, cloud).complete(REQUEST, { ...READY, sensitive: true }, signal());
	assert.equal(result.backend, 'local');
	assert.equal(result.reason, 'sensitive');
	assert.equal(cloud.calls, 0);
});

test('si la nube falla, avisa con el error y responde Local', async () => {
	const local = fakeBackend('local', ok('local-model'));
	const cloud = fakeBackend('cloud', fail(new CloudError('unauthorized', 'HTTP 401', 401)));
	const warnings: CloudError[] = [];
	const result = await new Router(local, cloud).complete(REQUEST, READY, signal(), (err) => warnings.push(err));
	assert.equal(result.backend, 'local');
	assert.equal(result.reason, 'fallback');
	assert.equal(warnings[0].kind, 'unauthorized');
});

test('tras un 429, usa Local hasta la hora de reintento sin llamar a la nube', async () => {
	let now = 1_000_000;
	const local = fakeBackend('local', ok('local-model'));
	const cloud = fakeBackend('cloud', fail(new CloudError('rate-limited', 'HTTP 429', 429, now + 30_000)));
	const router = new Router(local, cloud, () => now);
	await router.complete(REQUEST, READY, signal());
	const second = await router.complete(REQUEST, READY, signal());
	assert.equal(second.reason, 'paused');
	assert.equal(cloud.calls, 1);
	now += 30_000;
	await router.complete(REQUEST, READY, signal());
	assert.equal(cloud.calls, 2);
});

test('un 429 sin hora de reintento pausa la nube 60 s', async () => {
	const now = 1_000_000;
	const local = fakeBackend('local', ok('local-model'));
	const cloud = fakeBackend('cloud', fail(new CloudError('rate-limited', 'HTTP 429', 429)));
	const router = new Router(local, cloud, () => now);
	await router.complete(REQUEST, READY, signal());
	assert.equal(router.pausedUntil, now + 60_000);
});

test('un error inesperado de la nube también pasa a Local', async () => {
	const local = fakeBackend('local', ok('local-model'));
	const cloud = fakeBackend('cloud', fail(new TypeError('boom')));
	const warnings: CloudError[] = [];
	const result = await new Router(local, cloud).complete(REQUEST, READY, signal(), (err) => warnings.push(err));
	assert.equal(result.reason, 'fallback');
	assert.equal(warnings[0].kind, 'bad-response');
});

test('en Local, si Local falla, nunca prueba la nube', async () => {
	const local = fakeBackend('local', fail(new Error('Ollama caído')));
	const cloud = fakeBackend('cloud', ok('cloud-model'));
	const router = new Router(local, cloud);
	await assert.rejects(router.complete(REQUEST, { ...READY, mode: 'local' }, signal()), /Ollama caído/);
	assert.equal(cloud.calls, 0);
});

test('la cancelación de VS Code no activa el respaldo', async () => {
	const controller = new AbortController();
	const local = fakeBackend('local', ok('local-model'));
	const cloud = fakeBackend('cloud', async () => {
		controller.abort();
		throw new Error('aborted');
	});
	await assert.rejects(new Router(local, cloud).complete(REQUEST, READY, controller.signal), /aborted/);
	assert.equal(local.calls, 0);
});
