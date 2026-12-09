// Pruebas de la ventana de contexto. Se ejecutan con: npm test

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { clampPrefix, clampSetting, clampSuffix, lineWindow, LINES_BEFORE } from '../completion/context';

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
