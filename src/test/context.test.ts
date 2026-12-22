// Pruebas de la ventana de contexto. Se ejecutan con: npm test

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clampPrefix, clampSetting, clampSuffix, fitContext, lineWindow, LINES_BEFORE } from '../completion/context';

test('la ventana de líneas no se sale del documento', () => {
	assert.deepEqual(lineWindow(5, 20, 150, 50), { startLine: 0, endLine: 19 });
	assert.deepEqual(lineWindow(500, 1000, 150, 50), { startLine: 350, endLine: 550 });
});

test('los ajustes fuera de rango se ajustan al rango', () => {
	assert.equal(clampSetting(5, LINES_BEFORE), 10);
	assert.equal(clampSetting(5000, LINES_BEFORE), 1000);
	assert.equal(clampSetting(200.7, LINES_BEFORE), 200);
	assert.equal(clampSetting('mucho', LINES_BEFORE), 150);
});

test('el prefijo corto no cambia', () => {
	assert.equal(clampPrefix('abc\ndef', 100), 'abc\ndef');
});

test('el prefijo largo se recorta por el principio y empieza en una línea completa', () => {
	assert.equal(clampPrefix('linea1\nlinea2\nfin', 12), 'linea2\nfin');
});

test('una línea larga sin saltos se recorta sin perder el final', () => {
	assert.equal(clampPrefix('x'.repeat(20), 8), 'x'.repeat(8));
});

test('el sufijo largo se recorta por el final y termina en una línea completa', () => {
	assert.equal(clampSuffix('\n}\nfunction b() {}\n', 10), '\n}');
});

test('si recortar por líneas dejara todo vacío, se conserva el trozo', () => {
	assert.equal(clampPrefix('y'.repeat(20) + '\n', 8), 'y'.repeat(7) + '\n');
	assert.equal(clampSuffix('\n' + 'z'.repeat(20), 8), '\n' + 'z'.repeat(7));
});

/** Texto de un tamaño dado hecho de líneas iguales. */
const lines = (line: string, chars: number): string => (line + '\n').repeat(Math.ceil(chars / (line.length + 1))).slice(0, chars);

test('el código normal cabe entero en el modelo local, también con otros archivos', () => {
	const code = '		return this.options.globalState.get<boolean>(LICENSE_KEY + name, false);';
	const context = { otherFiles: lines(`// ${code}`, 3000), prefix: lines(code, 6000), suffix: lines(code, 2000) };
	assert.deepEqual(fitContext(context, 3400), context);
});

test('si no cabe, primero quita los otros archivos y luego lo más lejano al cursor', () => {
	const numbers = '[4821, 90317, 5566],';
	const less = `// File: a.ts\n${'// const a = 1;\n'.repeat(8)}\n`;
	const most = `// File: b.ts\n${'// const b = 2;\n'.repeat(8)}\n`;
	const other = { otherFiles: less + most, prefix: lines(numbers, 3000), suffix: lines(numbers, 500) };
	const kept = [2900, 2790, 2720].map((max) => fitContext(other, max));
	assert.deepEqual(kept.map(({ otherFiles }) => otherFiles), [less + most, most, '']);
	assert.ok(kept.every(({ prefix, suffix }) => prefix === other.prefix && suffix === other.suffix));

	const prefix = lines(numbers, 6000) + 'fin';
	const { otherFiles, prefix: before, suffix: after } = fitContext({ otherFiles: '// x\n', prefix, suffix: '\n' + lines(numbers, 1999) }, 3400);
	assert.equal(otherFiles, '');
	assert.ok(before.length < 6000 && before.length > 3000);
	assert.ok(before.startsWith('[4821') && prefix.endsWith(before));
	assert.ok(after.startsWith('\n[4821') && after.endsWith('],'));
});

test('los textos que gastan más tokens se recortan más', () => {
	const kept = (line: string): number => fitContext({ otherFiles: '', prefix: lines(line, 6000), suffix: '' }, 3400).prefix.length;
	assert.equal(kept('const nombre = leer(ruta);'), 6000);
	assert.equal(kept('función que suma el precio de cada artículo'), 6000);
	assert.ok(kept('这是一个用于计算总价的函数') < 5200);
	assert.ok(kept('aGVsbG8gd29ybGQgdGhpcyBpcyBhIHRlc3Q'.repeat(4)) < 5500);
	assert.ok(kept('48219031755662207418') < 3600);
});
