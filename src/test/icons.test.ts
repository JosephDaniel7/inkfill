// Pruebas de los íconos propios: si falta uno en package.json o en la fuente, la barra mostraría un hueco.

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { inflateSync } from 'node:zlib';
import { CLOUD_ALERT_ICON, CLOUD_ICON, LOADING_STEPS, loadingIcon, LOCAL_ALERT_ICON, LOCAL_ICON } from '../ui/icons';

const ROOT = join(__dirname, '..', '..');

interface Manifest {
	contributes: { icons: Record<string, { default: { fontPath: string; fontCharacter: string } }> };
}

const { icons } = (JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as Manifest).contributes;

/** Primer y último carácter de la fuente, según su tabla OS/2. */
function fontRange(path: string): [number, number] {
	const font = readFileSync(path);
	for (let i = 0; i < font.readUInt16BE(12); i++) {
		const entry = 44 + i * 20;
		if (font.toString('latin1', entry, entry + 4) === 'OS/2') {
			const [offset, packed, size] = [4, 8, 12].map((at) => font.readUInt32BE(entry + at));
			const body = font.subarray(offset, offset + packed);
			const table = packed < size ? inflateSync(body) : body;
			return [table.readUInt16BE(64), table.readUInt16BE(66)];
		}
	}
	throw new Error('sin tabla OS/2');
}

test('cada ícono que usa Inkfill está declarado, y no sobra ninguno', () => {
	const steps = Array.from({ length: LOADING_STEPS }, (_, step) => step);
	const used = [
		LOCAL_ICON, CLOUD_ICON, LOCAL_ALERT_ICON, CLOUD_ALERT_ICON,
		...steps.map((step) => loadingIcon(false, step)), ...steps.map((step) => loadingIcon(true, step)),
	];
	assert.deepEqual(Object.keys(icons).map((id) => `$(${id})`).sort(), used.sort());
	assert.equal(loadingIcon(false, LOADING_STEPS), loadingIcon(false, 0));
});

test('cada ícono declarado tiene su propio dibujo en la fuente', () => {
	const codes = Object.values(icons).map(({ default: { fontCharacter } }) => parseInt(fontCharacter.slice(1), 16));
	const paths = new Set(Object.values(icons).map(({ default: { fontPath } }) => fontPath));
	assert.equal(paths.size, 1);
	const [first, last] = fontRange(join(ROOT, ...paths));
	assert.deepEqual([...codes].sort((a, b) => a - b), Array.from({ length: last - first + 1 }, (_, i) => first + i));
});
