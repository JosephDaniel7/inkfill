// Pruebas de la cuota de la nube, con un almacenamiento y un fetch falsos: no se conectan a la red.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { QuotaTracker } from '../backends/quota';
import type { QuotaOptions } from '../backends/quota';
import { fakeFetch, hangingFetch, json } from './helpers';

const NOON = Date.UTC(2026, 11, 22, 12);
const HOUR = 3_600_000;

function setup(over: Partial<QuotaOptions> & { saved?: Map<string, unknown> } = {}) {
	const saved = over.saved ?? new Map<string, unknown>();
	let now = NOON;
	let changes = 0;
	const quota = new QuotaTracker({
		storage: { get: (key) => saved.get(key), update: async (key, value) => { saved.set(key, value); } },
		getOpenRouterKey: async () => 'fake-key',
		onChange: () => { changes++; },
		lifetime: new AbortController().signal,
		fetchFn: fakeFetch(() => json(500, {})).fn,
		now: () => now,
		...over,
	});
	return { quota, saved, changes: () => changes, setNow: (value: number) => { now = value; } };
}

const keyInfo = (free_model_daily_requests: unknown): Record<string, unknown> => ({ data: { label: 'x', free_model_daily_requests } });

test('Cloudflare: calcula la parte gastada con los tokens y la guarda', () => {
	const { quota, saved, changes } = setup();
	assert.deepEqual(quota.get('cloudflare'), { kind: 'percent', percent: 0 });
	// Un millón de tokens leídos y medio millón generados pasan de la cuota; la mitad de eso, no.
	quota.meter('cloudflare').tokens(500_000, 0);
	const first = quota.get('cloudflare');
	assert.ok(first?.kind === 'percent' && Math.abs(first.percent - 45.455) < 0.001);
	assert.equal(changes(), 1);
	// Otra ventana u otro arranque leen lo mismo.
	assert.deepEqual(setup({ saved }).quota.get('cloudflare'), first);
	quota.meter('cloudflare').tokens(0, 500_000);
	assert.deepEqual(quota.get('cloudflare'), { kind: 'percent', percent: 100 });
});

test('Gemini: cuenta las peticiones, no los tokens', () => {
	const { quota } = setup();
	const meter = quota.meter('gemini');
	meter.request();
	meter.request();
	meter.tokens(1000, 1000);
	assert.deepEqual(quota.get('gemini'), { kind: 'requests', count: 2 });
	assert.deepEqual(quota.get('cloudflare'), { kind: 'percent', percent: 0 });
});

test('cada cuenta vuelve a cero cuando el proveedor empieza un día nuevo', () => {
	const { quota, setNow } = setup();
	quota.meter('cloudflare').tokens(500_000, 0);
	quota.meter('gemini').request();
	// 00:30 en hora universal: Cloudflare ya cambió de día; Google sigue la hora del Pacífico, donde son las 16:30.
	setNow(NOON + 12.5 * HOUR);
	assert.deepEqual(quota.get('cloudflare'), { kind: 'percent', percent: 0 });
	assert.deepEqual(quota.get('gemini'), { kind: 'requests', count: 1 });
	setNow(NOON + 20.5 * HOUR);
	assert.deepEqual(quota.get('gemini'), { kind: 'requests', count: 0 });
});

test('ignora lo guardado si no se entiende', () => {
	for (const value of [null, 'x', 7, { day: '2026-12-22' }, { day: '2026-12-22', amount: -1 }, { day: '2026-12-22', amount: 'x' }]) {
		const { quota } = setup({ saved: new Map([['usage.gemini', value]]) });
		assert.deepEqual(quota.get('gemini'), { kind: 'requests', count: 0 });
	}
});

test('OpenRouter: pregunta la cuota enviando solo la key', async () => {
	const { fn, calls } = fakeFetch(() => json(200, keyInfo({ used: 13, limit: 50, remaining: 37 })));
	const { quota, changes } = setup({ fetchFn: fn });
	assert.equal(quota.get('openrouter'), undefined);
	await quota.refresh('openrouter');
	assert.deepEqual(quota.get('openrouter'), { kind: 'remaining', remaining: 37, limit: 50 });
	assert.equal(changes(), 1);
	const { url, init } = calls[0];
	assert.equal(url, 'https://openrouter.ai/api/v1/key');
	assert.equal(init.method ?? 'GET', 'GET');
	assert.equal(init.body, undefined);
	assert.deepEqual(init.headers, { Authorization: 'Bearer fake-key' });
});

test('OpenRouter: si no se puede saber, no muestra nada ni falla', async () => {
	const answers = [
		() => json(401, {}), () => json(200, null), () => json(200, {}), () => json(200, keyInfo(null)),
		() => json(200, keyInfo({ remaining: '37', limit: 50 })), () => Promise.resolve(new Response('no es JSON')),
		() => Promise.reject(new TypeError('sin red')),
	];
	for (const answer of answers) {
		const { quota } = setup({ fetchFn: fakeFetch(answer).fn });
		await quota.refresh('openrouter');
		assert.equal(quota.get('openrouter'), undefined);
	}
});

test('OpenRouter: sin key no se conecta, y lo de ayer no vale para hoy', async () => {
	const { fn, calls } = fakeFetch(() => json(200, keyInfo({ remaining: 37, limit: 50 })));
	await setup({ fetchFn: fn, getOpenRouterKey: async () => undefined }).quota.refresh('openrouter');
	assert.equal(calls.length, 0);
	const { quota, setNow } = setup({ fetchFn: fn });
	await quota.refresh('openrouter');
	setNow(NOON + 13 * HOUR);
	assert.equal(quota.get('openrouter'), undefined);
});

test('OpenRouter: si una consulta falla queda lo último que dijo, salvo que cambie la key', async () => {
	const answers = [() => json(200, keyInfo({ remaining: 37, limit: 50 })), () => Promise.reject(new TypeError('sin red'))];
	const { fn, calls } = fakeFetch(() => (answers.shift() ?? (() => json(307, {})))());
	const { quota } = setup({ fetchFn: fn });
	for (let i = 0; i < 3; i++) {
		await quota.refresh('openrouter');
		assert.deepEqual(quota.get('openrouter'), { kind: 'remaining', remaining: 37, limit: 50 });
	}
	// Tampoco sigue redirecciones: llevarían la petición a otra dirección.
	assert.deepEqual(calls.map(({ init }) => init.redirect), ['manual', 'manual', 'manual']);
	quota.forget('openrouter');
	assert.equal(quota.get('openrouter'), undefined);
});

test('OpenRouter: al cerrar la extensión se corta la consulta', async () => {
	const lifetime = new AbortController();
	const { quota } = setup({ fetchFn: hangingFetch().fn, lifetime: lifetime.signal });
	const done = quota.refresh('openrouter');
	lifetime.abort();
	await done;
	assert.equal(quota.get('openrouter'), undefined);
});

test('los demás proveedores no usan la red', async () => {
	const { fn, calls } = fakeFetch(() => json(200, {}));
	const { quota } = setup({ fetchFn: fn });
	await quota.refresh('cloudflare');
	await quota.refresh('gemini');
	quota.meter('cloudflare').request();
	quota.meter('gemini').request();
	assert.equal(calls.length, 0);
});
