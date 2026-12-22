// Pruebas de la traducción: fallan si queda un texto sin traducir, si sobra uno o si una traducción pierde un dato.

import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import * as ts from 'typescript';

const ROOT = join(__dirname, '..', '..');
const readJson = (path: string): Record<string, unknown> => JSON.parse(readFileSync(join(ROOT, path), 'utf8')) as Record<string, unknown>;
const texts = (path: string): Record<string, string> => readJson(path) as Record<string, string>;

/** Los que se escriben igual en los dos idiomas. */
const SAME = new Set(['Inkfill', 'Local · {0}', 'Inkfill: Local', 'Inkfill: Local (Ollama, {0})']);

/** Textos que el código pasa a vscode.l10n.t(). */
function textsInCode(): string[] {
	const found = new Set<string>();
	const files = readdirSync(join(ROOT, 'src'), { recursive: true, encoding: 'utf8' })
		.filter((name) => name.endsWith('.ts') && !name.startsWith('test'));
	for (const name of files) {
		const source = ts.createSourceFile(name, readFileSync(join(ROOT, 'src', name), 'utf8'), ts.ScriptTarget.ES2022, true);
		const visit = (node: ts.Node): void => {
			if (ts.isCallExpression(node) && node.expression.getText(source).endsWith('l10n.t')) {
				const [text] = node.arguments;
				assert.ok(ts.isStringLiteral(text), `${name}: el texto debe ser literal para poder traducirlo: ${text.getText(source)}`);
				found.add(text.text);
			}
			ts.forEachChild(node, visit);
		};
		visit(source);
	}
	return [...found];
}

/** Lo que una traducción debe conservar: los huecos, los comandos, los ajustes, los atajos y las direcciones. */
function fixedParts(text: string): string[] {
	const parts = text.match(/\{\d\}|ollama (?:pull|serve)|inkfill\.[\w.]*\w|https?:\/\/[\w.:/-]*\w|Alt\+\S|starcoder2:3b|:free/g);
	return [...new Set(parts)].sort();
}

function checkTranslation(source: string, translation: string | undefined): void {
	assert.ok(translation !== undefined && translation.trim() !== '', `sin traducir: ${source}`);
	assert.ok(translation !== source || SAME.has(source), `igual que el original: ${source}`);
	assert.deepEqual(fixedParts(translation), fixedParts(source), `la traducción pierde o añade un dato: ${translation}`);
}

test('todos los textos del código están en español, y no sobra ninguno', () => {
	const spanish = texts('l10n/bundle.l10n.es.json');
	const used = textsInCode();
	assert.ok(used.length > 100);
	for (const text of used) {
		checkTranslation(text, spanish[text]);
	}
	assert.deepEqual(Object.keys(spanish).filter((text) => !used.includes(text)), []);
});

test('un texto que nombra una opción del menú usa su nombre en español', () => {
	const spanish = texts('l10n/bundle.l10n.es.json');
	for (const [text, translation] of Object.entries(spanish)) {
		for (const [, option] of text.matchAll(/"([^"]+)"/g)) {
			assert.ok(translation.includes(`"${spanish[option]}"`), translation);
		}
	}
});

test('todos los textos del manifiesto están en inglés y en español', () => {
	const english = texts('package.nls.json');
	const spanish = texts('package.nls.es.json');
	assert.deepEqual(Object.keys(spanish), Object.keys(english));
	for (const [key, text] of Object.entries(english)) {
		checkTranslation(text, spanish[key]);
	}

	// Los nombres propios no se traducen.
	const names = new Set(['Inkfill', 'Cloudflare', 'Google Gemini', 'OpenRouter']);
	const used: string[] = [];
	const visit = (value: unknown, key: string): void => {
		if (typeof value === 'object' && value !== null) {
			for (const [name, child] of Object.entries(value)) {
				// Los elementos de una lista cuentan con el nombre de la lista.
				visit(child, Array.isArray(value) ? key : name);
			}
		} else if (typeof value === 'string' && /^(title|displayName|description|enumDescriptions|enumItemLabels)$/.test(key) && !names.has(value)) {
			assert.match(value, /^%[\w.-]+%$/, `texto sin traducir en package.json: ${value}`);
			used.push(value.slice(1, -1));
		}
	};
	visit(readJson('package.json'), '');
	assert.deepEqual(used.sort(), Object.keys(english).sort());
});
