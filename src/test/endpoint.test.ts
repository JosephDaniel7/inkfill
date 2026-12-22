// Pruebas de la dirección de Ollama. Se ejecutan con: npm test

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_ENDPOINT, parseEndpoint } from '../backends/endpoint';

test('sin dirección usa la de este equipo', () => {
	for (const value of [undefined, null, '', '  ', 'http://localhost:11434', 'http://localhost:11434/', 'localhost', 'http://localhost']) {
		assert.deepEqual(parseEndpoint(value), DEFAULT_ENDPOINT, String(value));
	}
});

test('reconoce este equipo, también en otro puerto', () => {
	for (const value of ['http://127.0.0.1:11434', '127.1:8080', 'http://[::1]:11434', 'LOCALHOST:9999', 'https://localhost']) {
		assert.equal(parseEndpoint(value)?.remote, false, value);
	}
});

test('cualquier otra dirección es otro equipo, aunque se parezca a una local', () => {
	for (const value of [
		'http://192.168.1.20:11434', 'https://ollama.example.com', 'http://127.0.0.1.example.com', 'http://localhost.example.com',
		'http://0.0.0.0:11434', 'http://[::2]:11434',
	]) {
		assert.equal(parseEndpoint(value)?.remote, true, value);
	}
});

test('sin "http://" ni puerto, los completa', () => {
	assert.equal(parseEndpoint('192.168.1.20')?.url, 'http://192.168.1.20:11434');
	assert.equal(parseEndpoint('gpu-box:8080')?.url, 'http://gpu-box:8080');
	assert.equal(parseEndpoint('gpu-box:8080/ollama/')?.url, 'http://gpu-box:8080/ollama');
	assert.equal(parseEndpoint('[::1]')?.url, 'http://[::1]:11434');
	assert.equal(parseEndpoint('http://192.168.1.20')?.url, 'http://192.168.1.20:11434');
	assert.equal(parseEndpoint('http://[::1]/')?.url, 'http://[::1]:11434');
	// El puerto escrito se respeta, y con https vale el habitual de la web.
	assert.equal(parseEndpoint('http://gpu-box:80')?.url, 'http://gpu-box');
	assert.equal(parseEndpoint('gpu-box:80')?.url, 'http://gpu-box');
	assert.equal(parseEndpoint('https://ollama.example.com')?.url, 'https://ollama.example.com');
});

test('separa el nombre del equipo y dice si va cifrado', () => {
	assert.deepEqual(parseEndpoint('https://ollama.example.com:8443/'), {
		url: 'https://ollama.example.com:8443', host: 'ollama.example.com', remote: true, encrypted: true,
	});
	assert.equal(parseEndpoint('http://192.168.1.20:11434')?.encrypted, false);
});

test('rechaza lo que no es una dirección y las que llevan usuario o contraseña', () => {
	for (const value of [
		42, {}, 'http://', 'ftp://192.168.1.20', 'file:///etc/passwd', 'no es una dirección', '::1', 'http://host:99999',
		'http://user:pass@192.168.1.20:11434', 'user@192.168.1.20', 'http://host/?a=1', 'http://host/#a',
	]) {
		assert.equal(parseEndpoint(value), undefined, String(value));
	}
});
