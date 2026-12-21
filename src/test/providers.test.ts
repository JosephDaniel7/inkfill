// Pruebas del catálogo de proveedores de nube.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { CloudflareBackend } from '../backends/cloudflare';
import { GeminiBackend } from '../backends/gemini';
import { OpenRouterBackend } from '../backends/openrouter';
import { cleanProvider, DEFAULT_PROVIDER, PROVIDERS } from '../backends/providers';

test('un proveedor desconocido se cambia por el de por defecto', () => {
	assert.equal(cleanProvider('gemini'), 'gemini');
	for (const value of [undefined, null, 42, '', 'Gemini', 'otro', 'toString', '__proto__']) {
		assert.equal(cleanProvider(value), DEFAULT_PROVIDER, String(value));
	}
});

test('cada backend tiene el identificador de su proveedor', () => {
	const none = async (): Promise<undefined> => undefined;
	const ids = [
		new CloudflareBackend({ getApiKey: none, getAccountId: none }).id,
		new GeminiBackend({ getApiKey: none }).id,
		new OpenRouterBackend({ getApiKey: none, models: () => [] }).id,
	];
	assert.deepEqual(ids, Object.keys(PROVIDERS));
});

test('las páginas para crear la key son seguras', () => {
	for (const { name, keyUrl } of Object.values(PROVIDERS)) {
		assert.equal(new URL(keyUrl).protocol, 'https:', name);
	}
});

test('el ajuste de package.json ofrece los mismos proveedores y nadie lo cambia desde un proyecto', () => {
	// Las pruebas se ejecutan desde out/test, así que package.json está dos carpetas más arriba.
	const pkg = JSON.parse(readFileSync(join(__dirname, '..', '..', 'package.json'), 'utf8'));
	const setting = pkg.contributes.configuration.properties['inkfill.cloud.provider'];
	assert.deepEqual(setting.enum, Object.keys(PROVIDERS));
	assert.deepEqual(setting.enumItemLabels, Object.values(PROVIDERS).map((provider) => provider.name));
	assert.equal(setting.default, DEFAULT_PROVIDER);
	assert.equal(setting.scope, 'application');
});
