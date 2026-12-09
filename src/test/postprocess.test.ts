// Pruebas del post-procesado. Se ejecutan con: npm test

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { postprocess } from '../completion/postprocess';

test('deja intacta una sugerencia limpia', () => {
	assert.equal(postprocess('return a + b;', '\n}', 'typescript'), 'return a + b;');
});

test('se queda con el contenido de un bloque de código', () => {
	assert.equal(postprocess('Aquí va:\n```ts\nreturn a + b;\n```\nListo.', '\n}', 'typescript'), 'return a + b;');
});

test('en Markdown los bloques de código no se tocan', () => {
	assert.equal(postprocess('```js\nx();\n```', '', 'markdown'), '```js\nx();\n```');
});

test('corta en la primera doble línea vacía', () => {
	assert.equal(postprocess('a();\n\n\nfunction b() {}', '', 'typescript'), 'a();');
});

test('una sola línea vacía no corta', () => {
	assert.equal(postprocess('a();\n\nb();', '', 'typescript'), 'a();\n\nb();');
});

test('quita el resto de la línea que el modelo repite (ejemplo de PLAN.md)', () => {
	assert.equal(postprocess('a, b);', ');', 'typescript'), 'a, b');
});

test('quita la línea siguiente que el modelo repite', () => {
	assert.equal(postprocess('return a + b;\n}', '\n}', 'typescript'), 'return a + b;');
});

test('no quita una llave con otra sangría', () => {
	const ifBlock = 'if (x) {\n    y();\n  }';
	assert.equal(postprocess(ifBlock, '\n}', 'typescript'), ifBlock);
});

test('no recorta identificadores que coinciden por casualidad', () => {
	assert.equal(postprocess('const total', 'total = 0;', 'typescript'), 'const total');
});

test('quita espacios y saltos de línea del final', () => {
	assert.equal(postprocess('return a + b;  \n\n', '\n}', 'typescript'), 'return a + b;');
});

test('devuelve vacío si no queda nada útil', () => {
	assert.equal(postprocess('   \n  ', '\n}', 'typescript'), '');
	assert.equal(postprocess('\n}', '\n}', 'typescript'), '');
});
