// Pruebas de las ayudas del asistente. No miran el disco ni ejecutan nada. Se ejecutan con: npm test

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { describeProgress, installStep, isOllamaInstalled, startCommand } from '../setup/ollamaInstall';

/** Disco falso donde solo existen las rutas dadas. */
function disk(...paths: string[]): (path: string) => Promise<boolean> {
	return async (path) => paths.includes(path);
}

test('en Linux instala con el comando oficial y en los demás abre la página', () => {
	assert.deepEqual(installStep('linux'), { kind: 'terminal', command: 'curl -fsSL https://ollama.com/install.sh | sh' });
	assert.deepEqual(installStep('win32'), { kind: 'page', url: 'https://ollama.com/download' });
	assert.deepEqual(installStep('darwin'), { kind: 'page', url: 'https://ollama.com/download' });
});

test('arranca el servicio si el instalador lo creó y systemd está en marcha', async () => {
	const service = '/etc/systemd/system/ollama.service';
	assert.equal(await startCommand('linux', disk(service, '/run/systemd/system')), 'sudo systemctl start ollama');
	assert.equal(await startCommand('linux', disk(service)), 'ollama serve');
	assert.equal(await startCommand('linux', disk()), 'ollama serve');
});

test('en Windows y macOS no hay comando para arrancarlo', async () => {
	assert.equal(await startCommand('win32', disk()), undefined);
	assert.equal(await startCommand('darwin', disk()), undefined);
});

test('encuentra Ollama en el PATH', async () => {
	const env = { PATH: '/usr/games:/home/ana/bin' };
	assert.equal(await isOllamaInstalled('linux', env, disk('/home/ana/bin/ollama')), true);
	assert.equal(await isOllamaInstalled('linux', env, disk()), false);
});

test('encuentra Ollama donde lo dejan sus instaladores aunque no esté en el PATH', async () => {
	assert.equal(await isOllamaInstalled('linux', {}, disk('/usr/local/bin/ollama')), true);
	assert.equal(await isOllamaInstalled('darwin', {}, disk('/Applications/Ollama.app')), true);
	const windows = { LOCALAPPDATA: 'C:\\Users\\ana\\AppData\\Local' };
	assert.equal(
		await isOllamaInstalled('win32', windows, disk('C:\\Users\\ana\\AppData\\Local\\Programs\\Ollama\\ollama.exe')), true,
	);
});

test('en Windows lee el PATH con su formato', async () => {
	const env = { Path: 'C:\\Windows;D:\\Ollama' };
	assert.equal(await isOllamaInstalled('win32', env, disk('D:\\Ollama\\ollama.exe')), true);
});

test('ignora las carpetas relativas del PATH, que podrían ser las del proyecto', async () => {
	assert.equal(await isOllamaInstalled('linux', { PATH: '.:bin' }, disk('ollama', 'bin/ollama')), false);
});

test('muestra el avance de la descarga', () => {
	assert.deepEqual(describeProgress({ completed: 1_170_000_000, total: 4_683_000_000 }), { percent: 24, amount: '1.2 GB / 4.7 GB' });
	assert.deepEqual(describeProgress({ completed: 53_100_000, total: 531_000_000 }), { percent: 10, amount: '53 MB / 531 MB' });
	assert.deepEqual(describeProgress({ completed: 0, total: 0 }), { percent: 0, amount: '0 MB / 0 MB' });
});
