// Pruebas de los fragmentos de otros archivos, con código inventado. Se ejecutan con: npm test

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { describeOtherFiles, MAX_OTHER_CHARS, sameFamily, StableText, supportsLanguage } from '../completion/neighbors';

const SHIPPING = {
	path: 'src/shipping.ts',
	text: `import { Parcel } from './parcel';

/** Precio de un envío. */
export function quoteParcel(parcel: Parcel, express: boolean): number {
	const base = parcel.weight * 2;
	return express ? base * 1.5 : base;
}
`,
};
const COLORS = {
	path: 'src/colors.ts',
	text: `export function mixColors(first: string, second: string): string {
	return first + second;
}
`,
};

test('elige el fragmento que define lo que se usa junto al cursor y lo escribe como comentario', () => {
	const text = describeOtherFiles('const price = quoteParcel(', ');\n', 'typescript', [COLORS, SHIPPING]);
	assert.match(text, /^\/\/ File: src\/shipping\.ts\n/);
	assert.match(text, /\/\/ export function quoteParcel\(parcel: Parcel, express: boolean\): number \{\n/);
	assert.doesNotMatch(text, /mixColors|import/);
	assert.ok(text.endsWith('\n\n'));
	assert.ok(text.split('\n').every((line) => line === '' || line.startsWith('//')));
});

test('el fragmento más relacionado queda al final, junto al código', () => {
	const uses = { path: 'src/uses.ts', text: 'run(quoteParcel);\n' };
	const text = describeOtherFiles('quoteParcel(', '', 'typescript', [SHIPPING, uses, COLORS]);
	assert.ok(text.indexOf('src/uses.ts') < text.indexOf('src/shipping.ts'));
	assert.notEqual(text.indexOf('src/uses.ts'), -1);
});

test('si nada tiene que ver, no añade nada', () => {
	assert.equal(describeOtherFiles('const total = 1;', '', 'typescript', [SHIPPING, COLORS]), '');
	assert.equal(describeOtherFiles('quoteParcel(', '', 'typescript', []), '');
});

test('nunca pasa del tope de caracteres', () => {
	const files = Array.from({ length: 40 }, (_x, i) => ({
		path: `src/file${i}.ts`, text: `export function helper${i}(value: string): string {\n\treturn '${'x'.repeat(300)}';\n}\n`,
	}));
	const code = files.map((_file, i) => `helper${i}();`).join('\n');
	const text = describeOtherFiles(code, '', 'typescript', files);
	assert.ok(text.length > MAX_OTHER_CHARS / 2 && text.length <= MAX_OTHER_CHARS, String(text.length));
	const minified = { path: 'a.ts', text: `export function quoteParcel() { return '${'x'.repeat(5000)}'; }` };
	assert.equal(describeOtherFiles('quoteParcel(', '', 'typescript', [minified, COLORS]), '');
});

test('usa los comentarios de cada lenguaje y no añade nada en los que no conoce', () => {
	const file = { path: 'shipping.py', text: 'def quote_parcel(parcel):\n\treturn parcel.weight\n' };
	const other = { path: 'colors.py', text: 'def mix_colors(first):\n\treturn first\n' };
	assert.match(describeOtherFiles('quote_parcel(', '', 'python', [file, other]), /^# File: shipping\.py\n# def quote_parcel/);
	assert.equal(describeOtherFiles('quote_parcel(', '', 'markdown', [file, other]), '');
	assert.equal(supportsLanguage('markdown'), false);
	assert.equal(supportsLanguage('typescriptreact'), true);
});

test('solo mezcla lenguajes que comparten código', () => {
	assert.equal(sameFamily('typescript', 'javascriptreact'), true);
	assert.equal(sameFamily('python', 'python'), true);
	assert.equal(sameFamily('typescript', 'python'), false);
});

test('los fragmentos no cambian mientras se escribe en el mismo sitio', () => {
	const stable = new StableText();
	let chosen = 0;
	const choose = (): string => `texto ${++chosen}`;
	assert.equal(stable.get('a', 10, choose), 'texto 1');
	assert.equal(stable.get('a', 14, choose), 'texto 1');
	assert.equal(stable.get('a', 30, choose), 'texto 2');
	assert.equal(stable.get('b', 30, choose), 'texto 3');
});
