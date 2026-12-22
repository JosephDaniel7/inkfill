// Pruebas de la página que se ve en el navegador al terminar de iniciar sesión.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loginPage } from '../ui/loginPage';

const TEXT = { start: 'Uno <b>', end: 'Dos & dos', detail: 'Tres' };

test('la página muestra los tres textos sin interpretarlos como HTML', () => {
	const html = loginPage('approved', TEXT);
	assert.ok(html.includes('Uno &#60;b&#62;'));
	assert.ok(html.includes('Dos &#38; dos'));
	assert.ok(html.includes('Tres'));
	assert.equal(html.includes('<b>'), false);
});

test('la página no ejecuta código ni carga nada de fuera', () => {
	for (const result of ['approved', 'denied'] as const) {
		const html = loginPage(result, TEXT);
		assert.ok(html.includes(`<body class="${result}">`));
		assert.doesNotMatch(html, /<script|\son\w+=|@import|url\((?!#|%23)|https?:\/\//i);
	}
});
