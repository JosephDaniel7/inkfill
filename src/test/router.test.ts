// Pruebas del router. Usan backends falsos: ninguna se conecta a la red.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CloudError } from '../backends/openaiCompatible';
import type { ProviderId } from '../backends/providers';
import type { Backend, Completion, CompletionRequest } from '../backends/types';
import { decideRoute, Router } from '../router';
import type { RouteState } from '../router';

const REQUEST: CompletionRequest = { prefix: 'a', suffix: 'b', languageId: 'typescript', maxTokens: 64, stop: [] };

/** Estado con todo listo para la nube; cada prueba cambia lo que necesita. */
const READY: RouteState = {
	mode: 'cloud', provider: 'cloudflare', consent: true, localOnly: false, sensitive: false, hasKey: true,
};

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

/** Un backend falso por proveedor. Los que no se dan responden bien, para detectar si se usan sin deber. */
function clouds(given: Partial<Record<ProviderId, ReturnType<typeof fakeBackend>>>) {
	return {
		cloudflare: fakeBackend('cloud', ok('cloudflare-model')),
		gemini: fakeBackend('cloud', ok('gemini-model')),
		openrouter: fakeBackend('cloud', ok('openrouter-model')),
		...given,
	};
}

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
	const result = await new Router(local, clouds({ cloudflare: cloud })).complete(REQUEST, READY, signal());
	assert.equal(result.backend, 'cloud');
	assert.equal(result.model, 'cloud-model');
	assert.equal(local.calls, 0);
});

test('un archivo sensible nunca llega a la nube', async () => {
	const local = fakeBackend('local', ok('local-model'));
	const cloud = fakeBackend('cloud', ok('cloud-model'));
	const result = await new Router(local, clouds({ cloudflare: cloud })).complete(REQUEST, { ...READY, sensitive: true }, signal());
	assert.equal(result.backend, 'local');
	assert.equal(result.reason, 'sensitive');
	assert.equal(cloud.calls, 0);
});

test('si la nube falla, avisa con el error y responde Local', async () => {
	const local = fakeBackend('local', ok('local-model'));
	const cloud = fakeBackend('cloud', fail(new CloudError('unauthorized', 'HTTP 401', 401)));
	const warnings: CloudError[] = [];
	const result = await new Router(local, clouds({ cloudflare: cloud })).complete(REQUEST, READY, signal(), (err) => warnings.push(err));
	assert.equal(result.backend, 'local');
	assert.equal(result.reason, 'fallback');
	assert.equal(warnings[0].kind, 'unauthorized');
});

test('tras un 429, usa Local hasta la hora de reintento sin llamar a la nube', async () => {
	let now = 1_000_000;
	const local = fakeBackend('local', ok('local-model'));
	const cloud = fakeBackend('cloud', fail(new CloudError('rate-limited', 'HTTP 429', 429, now + 30_000)));
	const router = new Router(local, clouds({ cloudflare: cloud }), () => now);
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
	const router = new Router(local, clouds({ cloudflare: cloud }), () => now);
	await router.complete(REQUEST, READY, signal());
	assert.equal(router.pausedUntil('cloudflare'), now + 60_000);
});

test('un error inesperado de la nube también pasa a Local', async () => {
	const local = fakeBackend('local', ok('local-model'));
	const cloud = fakeBackend('cloud', fail(new TypeError('boom')));
	const warnings: CloudError[] = [];
	const result = await new Router(local, clouds({ cloudflare: cloud })).complete(REQUEST, READY, signal(), (err) => warnings.push(err));
	assert.equal(result.reason, 'fallback');
	assert.equal(warnings[0].kind, 'bad-response');
});

test('en Local, si Local falla, nunca prueba la nube', async () => {
	const local = fakeBackend('local', fail(new Error('Ollama caído')));
	const cloud = fakeBackend('cloud', ok('cloud-model'));
	const router = new Router(local, clouds({ cloudflare: cloud }));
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
	await assert.rejects(new Router(local, clouds({ cloudflare: cloud })).complete(REQUEST, READY, controller.signal), /aborted/);
	assert.equal(local.calls, 0);
});

test('cada petición llega solo al proveedor elegido', async () => {
	for (const provider of ['cloudflare', 'gemini', 'openrouter'] as const) {
		const local = fakeBackend('local', ok('local-model'));
		const all = clouds({});
		const result = await new Router(local, all).complete(REQUEST, { ...READY, provider }, signal());
		assert.equal(result.model, `${provider}-model`);
		assert.equal(all[provider].calls, 1);
		assert.equal(all.cloudflare.calls + all.gemini.calls + all.openrouter.calls, 1);
		assert.equal(local.calls, 0);
	}
});

test('si el proveedor elegido falla, responde Local sin probar otro proveedor', async () => {
	const local = fakeBackend('local', ok('local-model'));
	const all = clouds({ gemini: fakeBackend('cloud', fail(new CloudError('unavailable', 'HTTP 503', 503))) });
	const result = await new Router(local, all).complete(REQUEST, { ...READY, provider: 'gemini' }, signal());
	assert.equal(result.reason, 'fallback');
	assert.equal(result.model, 'local-model');
	assert.equal(all.gemini.calls, 1);
	assert.equal(all.cloudflare.calls + all.openrouter.calls, 0);
});

test('la pausa de un proveedor no afecta a los demás', async () => {
	const now = 1_000_000;
	const local = fakeBackend('local', ok('local-model'));
	const all = clouds({ cloudflare: fakeBackend('cloud', fail(new CloudError('rate-limited', 'HTTP 429', 429))) });
	const router = new Router(local, all, () => now);
	await router.complete(REQUEST, READY, signal());
	assert.equal(router.pausedUntil('cloudflare'), now + 60_000);
	assert.equal(router.pausedUntil('gemini'), 0);
	const other = await router.complete(REQUEST, { ...READY, provider: 'gemini' }, signal());
	assert.equal(other.backend, 'cloud');
	const back = await router.complete(REQUEST, READY, signal());
	assert.equal(back.reason, 'paused');
	assert.equal(all.cloudflare.calls, 1);
});

test('Local recibe la marca de que el código no puede salir del equipo en archivos sensibles y en "solo local"', async () => {
	const seen: (boolean | undefined)[] = [];
	const local: Backend = {
		...fakeBackend('local', ok('local-model')),
		complete: async ({ keepHere }) => {
			seen.push(keepHere);
			return { text: 'x', model: 'local-model' };
		},
	};
	const cloud = fakeBackend('cloud', fail(new CloudError('unreachable', 'sin red')));
	const router = new Router(local, clouds({ cloudflare: cloud }));
	for (const mode of ['local', 'cloud'] as const) {
		await router.complete(REQUEST, { ...READY, mode, sensitive: true }, signal());
		await router.complete(REQUEST, { ...READY, mode, localOnly: true }, signal());
	}
	assert.deepEqual(seen, [true, true, true, true]);
	assert.equal(cloud.calls, 0);
	// Un archivo normal, en Local y como respaldo de la nube.
	await router.complete(REQUEST, { ...READY, mode: 'local' }, signal());
	await router.complete(REQUEST, READY, signal());
	assert.deepEqual(seen.slice(4), [false, false]);
});

test('los fragmentos de otros archivos nunca llegan a la nube, pero sí a Local, también como respaldo', async () => {
	const seen: string[] = [];
	const spy = (kind: 'local' | 'cloud', respond: () => Promise<Completion>): Backend => ({
		...fakeBackend(kind, respond),
		complete: async (req) => {
			seen.push(`${kind}: ${JSON.stringify(req).includes('secreto') ? 'con' : 'sin'} fragmentos`);
			return respond();
		},
	});
	const req = { ...REQUEST, otherFiles: '// secreto\n' };
	const local = spy('local', ok('local-model'));
	await new Router(local, clouds({ cloudflare: spy('cloud', ok('m')) as ReturnType<typeof fakeBackend> })).complete(req, READY, signal());
	assert.deepEqual(seen.splice(0), ['cloud: sin fragmentos']);
	const failing = spy('cloud', fail(new CloudError('unreachable', 'sin red'))) as ReturnType<typeof fakeBackend>;
	await new Router(local, clouds({ cloudflare: failing })).complete(req, READY, signal());
	assert.deepEqual(seen, ['cloud: sin fragmentos', 'local: con fragmentos']);
});

test('tras dos fallos seguidos por no responder, el proveedor queda en pausa y Local responde al momento', async () => {
	let now = 1000;
	let answer = fail(new CloudError('timeout', 'sin respuesta'));
	const local = fakeBackend('local', ok('local-model'));
	const cloud = fakeBackend('cloud', () => answer());
	const all = clouds({ gemini: cloud });
	const router = new Router(local, all, () => now);
	const ask = async (): Promise<string | undefined> =>
		(await router.complete(REQUEST, { ...READY, provider: 'gemini' }, signal())).reason;

	assert.equal(await ask(), 'fallback');
	assert.equal(router.pausedUntil('gemini'), 0);
	answer = fail(new CloudError('unavailable', 'HTTP 503'));
	assert.equal(await ask(), 'fallback');
	assert.equal(router.pausedUntil('gemini'), now + 60_000);
	assert.equal(await ask(), 'paused');
	assert.equal(cloud.calls, 2);
	assert.equal(router.pausedUntil('cloudflare'), 0);

	// Tras la pausa, un fallo más la repite; una respuesta borra la cuenta.
	now += 60_001;
	assert.equal(await ask(), 'fallback');
	assert.equal(await ask(), 'paused');
	now += 60_001;
	answer = ok('gemini-model');
	assert.equal(await ask(), undefined);
	answer = fail(new CloudError('timeout', 'sin respuesta'));
	assert.equal(await ask(), 'fallback');
	assert.equal(await ask(), 'fallback');
	assert.equal(await ask(), 'paused');
});

test('al cambiar la key se quita la pausa de ese proveedor, no la de los demás', async () => {
	const now = 1_000_000;
	const limit = new CloudError('rate-limited', 'HTTP 429', 429, now + 8 * 3_600_000);
	const all = clouds({ cloudflare: fakeBackend('cloud', fail(limit)), gemini: fakeBackend('cloud', fail(limit)) });
	const router = new Router(fakeBackend('local', ok('local-model')), all, () => now);
	await router.complete(REQUEST, READY, signal());
	await router.complete(REQUEST, { ...READY, provider: 'gemini' }, signal());
	router.resume('cloudflare');
	assert.equal(router.pausedUntil('cloudflare'), 0);
	assert.equal(router.pausedUntil('gemini'), limit.retryAt);
	assert.equal((await router.complete(REQUEST, READY, signal())).reason, 'fallback');
	assert.equal(all.cloudflare.calls, 2);
});

test('los fallos que no son por no responder no cuentan para la pausa', async () => {
	const errors = [new CloudError('timeout', 'x'), new CloudError('unauthorized', 'x'), new CloudError('timeout', 'x')];
	const cloud = fakeBackend('cloud', async () => { throw errors.shift(); });
	const router = new Router(fakeBackend('local', ok('local-model')), clouds({ cloudflare: cloud }));
	for (let i = 0; i < 3; i++) {
		assert.equal((await router.complete(REQUEST, READY, signal())).reason, 'fallback');
	}
	assert.equal(router.pausedUntil('cloudflare'), 0);
	assert.equal(cloud.calls, 3);
});
