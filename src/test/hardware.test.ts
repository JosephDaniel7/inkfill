// Pruebas de la detección del equipo y del modelo recomendado. No ejecutan nvidia-smi. Se ejecutan con: npm test

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { OLLAMA_MODEL } from '../backends/ollama';
import {
	customModel, detectHardware, MODEL_CPU, MODEL_GPU, MODEL_LARGE, MODEL_MEDIUM, MODEL_SMALL, parseNvidiaSmi, recommendModels,
} from '../setup/hardware';
import type { Hardware, SystemInfo } from '../setup/hardware';

const GIB = 1024 ** 3;

/** Equipo sin Apple Silicon con la RAM dada y, si se indica, una tarjeta NVIDIA. */
function pc(ramMiB: number, vramMiB?: number): Hardware {
	const gpu = vramMiB === undefined ? undefined : { name: 'NVIDIA', vramMiB };
	return { ramMiB, gpu, appleSilicon: false };
}

/** Sistema falso: `answers` es lo que responde cada programa; los que no están, no existen. */
function fakeSystem(over: Partial<SystemInfo>, answers: Record<string, string | Error> = {}): {
	system: SystemInfo;
	ran: string[];
} {
	const ran: string[] = [];
	const run = async (file: string): Promise<string> => {
		ran.push(file);
		const answer = answers[file] ?? Object.assign(new Error('no existe'), { code: 'ENOENT' });
		if (answer instanceof Error) {
			throw answer;
		}
		return answer;
	};
	return { system: { platform: 'linux', arch: 'x64', ramBytes: 16 * GIB, run, ...over }, ran };
}

test('sin GPU recomienda según la RAM y no ofrece Calidad', () => {
	assert.deepEqual(recommendModels(pc(4 * 1024)), { fast: MODEL_SMALL });
	assert.deepEqual(recommendModels(pc(16 * 1024)), { fast: MODEL_CPU });
});

test('un equipo de 8 GB que muestra algo menos cuenta como de 8 GB', () => {
	assert.deepEqual(recommendModels(pc(7 * 1024)), { fast: MODEL_CPU });
	assert.deepEqual(recommendModels(pc(7 * 1024 - 1)), { fast: MODEL_SMALL });
});

test('con una NVIDIA de 4 GB no ofrece Calidad, porque no cabría', () => {
	for (const vramMiB of [3.5 * 1024, 4096, 5.5 * 1024 - 1]) {
		assert.deepEqual(recommendModels(pc(16 * 1024, vramMiB)), { fast: MODEL_GPU }, `${vramMiB}`);
	}
});

test('con una NVIDIA de 6 GB, Calidad es el modelo mediano', () => {
	for (const vramMiB of [5.5 * 1024, 6144, 7.5 * 1024 - 1]) {
		assert.deepEqual(recommendModels(pc(16 * 1024, vramMiB)), { fast: MODEL_GPU, quality: MODEL_MEDIUM }, `${vramMiB}`);
	}
});

test('con una NVIDIA de 8 GB o más, Calidad es el modelo grande', () => {
	for (const vramMiB of [7.5 * 1024, 8188, 24576]) {
		assert.deepEqual(recommendModels(pc(16 * 1024, vramMiB)), { fast: MODEL_GPU, quality: MODEL_LARGE }, `${vramMiB}`);
	}
});

test('una NVIDIA con poca memoria cuenta como un equipo sin GPU', () => {
	assert.deepEqual(recommendModels(pc(16 * 1024, 2048)), { fast: MODEL_CPU });
});

test('en Apple Silicon cuenta solo una parte de la memoria', () => {
	assert.deepEqual(recommendModels({ ramMiB: 8 * 1024, appleSilicon: true }), { fast: MODEL_GPU });
	assert.deepEqual(
		recommendModels({ ramMiB: 16 * 1024, appleSilicon: true }), { fast: MODEL_GPU, quality: MODEL_LARGE },
	);
});

test('todos los modelos son variantes base y el de GPU es el que ya se usa', () => {
	for (const { name } of [MODEL_SMALL, MODEL_CPU, MODEL_GPU, MODEL_MEDIUM, MODEL_LARGE]) {
		assert.match(name, /^qwen2\.5-coder:.+-base/);
	}
	assert.equal(MODEL_GPU.name, OLLAMA_MODEL);
});

test('todo modelo de 3B lleva el aviso de licencia y ningún modelo rápido lo necesita', () => {
	for (const model of [MODEL_SMALL, MODEL_CPU, MODEL_GPU, MODEL_MEDIUM, MODEL_LARGE]) {
		assert.equal(model.restrictedLicense !== undefined, model.name.includes(':3b'), model.name);
	}
	for (const vramMiB of [undefined, 4096, 6144, 8192]) {
		assert.equal(recommendModels(pc(16 * 1024, vramMiB)).fast.restrictedLicense, undefined);
	}
});

test('un modelo elegido a mano se reconoce si es de los recomendados', () => {
	assert.equal(customModel('qwen2.5-coder:7b-base-q4_K_M'), MODEL_LARGE);
	assert.equal(customModel(MODEL_MEDIUM.name, '3.1B'), MODEL_MEDIUM);
});

test('un modelo elegido a mano muestra su tamaño o, si no se sabe, su nombre', () => {
	assert.equal(customModel('starcoder2:3b', '3B').label, '3B');
	assert.equal(customModel('hf.co/alguien/modelo:Q4').label, 'modelo:Q4');
});

test('cualquier Qwen2.5 de 3B lleva el aviso de licencia', () => {
	for (const name of ['qwen2.5-coder:3b', 'qwen2.5-coder:3b-instruct-q8_0', 'qwen2.5:3b', 'alguien/qwen2.5-coder:3b-base']) {
		assert.notEqual(customModel(name).restrictedLicense, undefined, name);
	}
	for (const name of ['qwen2.5-coder:1.5b', 'qwen2.5-coder:32b', 'qwen3-coder:30b', 'starcoder2:3b']) {
		assert.equal(customModel(name).restrictedLicense, undefined, name);
	}
});

test('lee el nombre y la memoria de la tarjeta', () => {
	assert.deepEqual(
		parseNvidiaSmi('NVIDIA GeForce RTX 3060 Laptop GPU, 6144\n'),
		{ name: 'NVIDIA GeForce RTX 3060 Laptop GPU', vramMiB: 6144 },
	);
});

test('con varias tarjetas elige la de más memoria', () => {
	assert.deepEqual(parseNvidiaSmi('NVIDIA A, 4096\r\nNVIDIA B, 12288\r\nNVIDIA C, 8192\r\n'), { name: 'NVIDIA B', vramMiB: 12288 });
});

test('ignora las respuestas sin un número de memoria', () => {
	for (const output of ['', '\n', 'NVIDIA X, [N/A]\n', 'No devices were found\n', 'NVIDIA X, 0\n']) {
		assert.equal(parseNvidiaSmi(output), undefined, JSON.stringify(output));
	}
});

test('detecta la RAM y la tarjeta', async () => {
	const { system, ran } = fakeSystem({}, { 'nvidia-smi': 'NVIDIA A, 6144\n' });
	assert.deepEqual(await detectHardware(system), {
		ramMiB: 16384, appleSilicon: false, gpu: { name: 'NVIDIA A', vramMiB: 6144 },
	});
	assert.deepEqual(ran, ['nvidia-smi']);
});

test('si nvidia-smi no está en el PATH, prueba la carpeta de WSL', async () => {
	const { system } = fakeSystem({}, { '/usr/lib/wsl/lib/nvidia-smi': 'NVIDIA A, 6144\n' });
	assert.equal((await detectHardware(system)).gpu?.vramMiB, 6144);
});

test('sin nvidia-smi no hay tarjeta', async () => {
	const { system, ran } = fakeSystem({});
	assert.deepEqual(await detectHardware(system), { ramMiB: 16384, appleSilicon: false });
	assert.equal(ran.length, 2);
});

test('si nvidia-smi falla o tarda demasiado, sigue sin tarjeta y no lo repite', async () => {
	const { system, ran } = fakeSystem({}, { 'nvidia-smi': new Error('tiempo agotado') });
	assert.equal((await detectHardware(system)).gpu, undefined);
	assert.deepEqual(ran, ['nvidia-smi']);
});

test('en Windows usa la ruta completa', async () => {
	const { system, ran } = fakeSystem({ platform: 'win32' });
	await detectHardware(system);
	assert.equal(ran.length, 1);
	assert.match(ran[0], /System32.nvidia-smi\.exe$/);
});

test('en un Mac no ejecuta nada', async () => {
	const { system, ran } = fakeSystem({ platform: 'darwin', arch: 'arm64', ramBytes: 8 * GIB });
	assert.deepEqual(await detectHardware(system), { ramMiB: 8192, appleSilicon: true });
	assert.deepEqual(ran, []);
});
