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

test('quita el resto de la línea que el modelo repite', () => {
	assert.equal(postprocess('a, b);', ');', 'typescript'), 'a, b');
});

test('no quita un cierre que le hace falta a la sugerencia', () => {
	const cases: [completion: string, suffix: string][] = [
		['calc.esPar(2)', ') {\n}'],
		['calc.sumar(5, 3)', ');'],
		['items[0]', '];'],
		['{ b: 1 }', ' })'],
		['calc.esPar(4));\nconsole.log(leer("hola")', ');'],
		['string, Array<number>', '>();'],
		["'a'", "'b'];"],
		['text.split("(")', ');'],
	];
	for (const [completion, suffix] of cases) {
		assert.equal(postprocess(completion, suffix, 'typescript'), completion);
	}
});

test('quita el cierre que sobra y deja el que hace falta', () => {
	assert.equal(postprocess('f(x));', ');', 'typescript'), 'f(x)');
	assert.equal(postprocess('f(x))', '));', 'typescript'), 'f(x)');
	assert.equal(postprocess('isValid(user)) {', ') {', 'typescript'), 'isValid(user)');
	assert.equal(postprocess('a);\nf(b);', ');', 'typescript'), 'a);\nf(b');
	assert.equal(postprocess("./modulo';", "';", 'typescript'), './modulo');
	assert.equal(postprocess('text.split("("));', ');', 'typescript'), 'text.split("(")');
	assert.equal(postprocess(' class="a"><p>x</p></div>', '></div>', 'html'), ' class="a"><p>x</p');
	assert.equal(postprocess("s: &'a str)", ') {', 'rust'), "s: &'a str");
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

test('si se acabó el máximo de tokens, quita la última línea, que quedó a medias', () => {
	const cut = 'for (let j = 2; j < i; j++) {\n    if (i % j ===';
	assert.equal(postprocess(cut, '', 'typescript', true), 'for (let j = 2; j < i; j++) {');
});

test('el corte por el máximo se trata igual dentro o después de un bloque de código', () => {
	assert.equal(postprocess('```ts\nreturn a;\nconst b =', '', 'typescript', true), 'return a;');
	assert.equal(postprocess('```ts\nreturn a + b;\n```\nThis adds', '\n}', 'typescript', true), 'return a + b;');
});

test('una sola línea cortada por el máximo se deja: es mejor que no sugerir nada', () => {
	assert.equal(postprocess('const total = price *', '', 'typescript', true), 'const total = price *');
});
