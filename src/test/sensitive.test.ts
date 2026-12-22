// Pruebas de los archivos sensibles. Se ejecutan con: npm test

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isSensitiveFile } from '../completion/sensitive';

test('los archivos .env y sus variantes son sensibles', () => {
	for (const name of ['.env', '.env.local', '.env.production', 'prod.env', '.envrc', '.env-local', '.env_prod']) {
		assert.equal(isSensitiveFile(name), true, name);
	}
});

test('los certificados y las claves son sensibles', () => {
	for (const name of ['server.pem', 'private.key', 'id_rsa', 'id_rsa.pub', 'id_ed25519', 'id_ecdsa_sk', 'server.key.bak', 'cert.p12', 'cert.pfx', 'putty.ppk', 'store.jks']) {
		assert.equal(isSensitiveFile(name), true, name);
	}
});

test('los archivos que guardan contraseñas o tokens son sensibles', () => {
	for (const name of [
		'.npmrc', '.pypirc', '.netrc', '_netrc', '.git-credentials', '.htpasswd', '.pgpass', 'kubeconfig', 'credentials', 'credentials.json',
		'secrets.yaml', 'secrets.json', 'secrets.dev.yml', '.secrets', 'client_secret_123.json', 'app.secrets.yml', 'db-credentials.toml',
		'service-account.json', 'serviceAccountKey.json', 'terraform.tfvars', 'prod.tfvars.json', 'terraform.tfstate',
	]) {
		assert.equal(isSensitiveFile(name), true, name);
	}
});

test('compara solo el nombre, con rutas de Linux o de Windows', () => {
	assert.equal(isSensitiveFile('/home/user/app/.env'), true);
	assert.equal(isSensitiveFile('C:\\proyecto\\secrets\\server.pem'), true);
	// Una carpeta con nombre sensible no marca los archivos que contiene.
	assert.equal(isSensitiveFile('/home/user/.env.d/app.ts'), false);
});

test('no distingue mayúsculas', () => {
	assert.equal(isSensitiveFile('.ENV'), true);
	assert.equal(isSensitiveFile('Server.PEM'), true);
});

test('el código normal no es sensible', () => {
	for (const name of ['extension.ts', 'environment.ts', 'env.ts', 'keyboard.ts', 'monkey.js', 'Untitled-1', 'config.json', 'package.json', 'secretary.ts',
		'useCredentials.ts', 'credentials-form.tsx', 'token.ts', '.npmignore', 'service.json', 'main.tf', 'environment.yml']) {
		assert.equal(isSensitiveFile(name), false, name);
	}
});
