// Pruebas de la elección del modelo local, con un Ollama falso. Se ejecutan con: npm test

import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { InstalledModel } from '../backends/ollama';
import { MODEL_CPU, MODEL_GPU, MODEL_MEDIUM } from '../setup/hardware';
import type { Hardware } from '../setup/hardware';
import { LocalModelManager } from '../setup/localModel';
import type { LocalModelOptions, Quality } from '../setup/localModel';

const WITH_GPU: Hardware = { ramMiB: 16384, gpu: { name: 'NVIDIA', vramMiB: 6144 }, appleSilicon: false };
const WITHOUT_GPU: Hardware = { ramMiB: 16384, appleSilicon: false };

const INSTALLED: InstalledModel[] = [
	{ name: 'starcoder2:3b', parameters: '3B', bytes: 1.7e9, canFill: true },
	{ name: 'llama3.2:latest', parameters: '3.2B', bytes: 2e9, canFill: false },
	{ name: 'qwen2.5-coder:3b-base-q4_K_M', parameters: '3.1B', bytes: 1.9e9, canFill: true },
];

/** Gestor con un Ollama falso que tiene descargados los modelos rápido y de Calidad. */
function setup(over: {
	hardware?: Hardware;
	quality?: Quality;
	licenseAccepted?: LocalModelOptions['licenseAccepted'];
	onProblem?: (problem: string) => void;
	enabled?: () => boolean;
	custom?: () => string;
	ollama?: Partial<LocalModelOptions['ollama']>;
} = {}): {
	manager: LocalModelManager;
	/** Cambia el ajuste, como haría el usuario. */
	set: (quality: Quality) => Promise<void>;
	/** Eventos y peticiones a Ollama, en orden. */
	seen: string[];
	lifetime: AbortController;
} {
	const seen: string[] = [];
	const lifetime = new AbortController();
	let quality = over.quality ?? 'fast';
	const manager: LocalModelManager = new LocalModelManager({
		ollama: {
			hasModel: async () => true,
			listModels: async () => INSTALLED,
			preload: async () => { seen.push(`preload ${manager.active.label}`); },
			cancelLoad: () => { seen.push('cancel'); },
			unload: async (model) => { seen.push(`unload ${model}`); },
			fitsInGpu: async () => true,
			...over.ollama,
		},
		detect: async () => over.hardware ?? WITH_GPU,
		enabled: over.enabled ?? (() => true),
		quality: () => quality,
		custom: over.custom ?? (() => ''),
		licenseAccepted: over.licenseAccepted ?? (() => true),
		onEvent: (event) => {
			if (event.kind === 'custom-problem') {
				over.onProblem?.(event.problem);
			}
			const extra = event.kind === 'ready' ? ` gpu=${event.fitsInGpu}` : '';
			seen.push(`${event.kind} ${event.model.label}${extra}`);
		},
		lifetime: lifetime.signal,
	});
	return {
		manager,
		set: (value) => {
			quality = value;
			return manager.refresh();
		},
		seen,
		lifetime,
	};
}

/** Deja correr las promesas pendientes. */
function settle(): Promise<void> {
	return new Promise((resolve) => setImmediate(resolve));
}

test('al arrancar elige y carga el modelo rápido del equipo', async () => {
	const { manager, seen } = setup();
	await manager.start();
	assert.equal(manager.active, MODEL_GPU);
	assert.equal(manager.recommendation.quality, MODEL_MEDIUM);
	await manager.refresh();
	assert.deepEqual(seen, ['loading 1.5B', 'preload 1.5B', 'ready 1.5B gpu=true']);
});

test('al arrancar no espera a que termine la carga', async () => {
	const { manager } = setup({ ollama: { preload: () => new Promise(() => {}) } });
	await manager.start();
	assert.equal(manager.active, MODEL_GPU);
});

test('con el ajuste en Calidad arranca con el modelo de Calidad', async () => {
	const { manager } = setup({ quality: 'quality' });
	await manager.start();
	assert.equal(manager.active, MODEL_MEDIUM);
});

test('al cambiar libera el modelo anterior antes de cargar el nuevo', async () => {
	const { manager, set, seen } = setup();
	await manager.start();
	await set('quality');
	assert.equal(manager.active, MODEL_MEDIUM);
	assert.deepEqual(seen.slice(3), [`unload ${MODEL_GPU.name}`, 'loading 3B', 'preload 3B', 'ready 3B gpu=true']);
});

test('dos cambios seguidos terminan en el último', async () => {
	const { manager, set, seen } = setup();
	await manager.start();
	await Promise.all([set('quality'), set('fast')]);
	assert.equal(manager.active, MODEL_GPU);
	assert.equal(seen.filter((line) => line.startsWith('ready')).at(-1), 'ready 1.5B gpu=true');
});

test('si el modelo de Calidad no está descargado, avisa y sigue con el rápido', async () => {
	const { manager, set, seen } = setup({ ollama: { hasModel: async () => false } });
	await manager.start();
	await set('quality');
	assert.equal(manager.active, MODEL_GPU);
	assert.deepEqual(seen.slice(3), ['missing 3B']);
	assert.equal(await manager.isMissing(MODEL_MEDIUM), true);
});

test('sin aceptar la licencia no usa el modelo de Calidad, aunque el ajuste lo pida', async () => {
	let accepted = false;
	const { manager, seen } = setup({ quality: 'quality', licenseAccepted: () => accepted });
	await manager.start();
	await settle();
	assert.equal(manager.active, MODEL_GPU);
	assert.equal(seen[0], 'license 3B');
	accepted = true;
	await manager.refresh();
	assert.equal(manager.active, MODEL_MEDIUM);
});

test('si Ollama no responde, respeta el ajuste y avisa del fallo', async () => {
	const down = async (): Promise<never> => { throw new Error('sin conexión'); };
	const { manager, seen } = setup({
		quality: 'quality', ollama: { hasModel: down, preload: down, unload: down, fitsInGpu: down },
	});
	await manager.start();
	await settle();
	assert.equal(manager.active, MODEL_MEDIUM);
	assert.equal(manager.isReady, false);
	assert.deepEqual(seen, ['loading 3B', 'failed 3B']);
	assert.equal(await manager.isMissing(MODEL_MEDIUM), false);
});

test('si la carga falló, al actualizar lo intenta de nuevo; si fue bien, no', async () => {
	let missing = true;
	const { manager, seen } = setup({
		ollama: {
			preload: async () => {
				if (missing) {
					throw new Error('falta el modelo');
				}
			},
		},
	});
	await manager.start();
	await settle();
	missing = false;
	await manager.refresh();
	await manager.refresh();
	assert.equal(manager.isReady, true);
	assert.deepEqual(seen, ['loading 1.5B', 'failed 1.5B', 'loading 1.5B', 'ready 1.5B gpu=true']);
});

test('si se pide, carga de nuevo el modelo en uso, por si Ollama se reinició', async () => {
	const { manager, seen } = setup();
	await manager.start();
	await manager.refresh();
	assert.equal(seen.filter((line) => line.startsWith('preload')).length, 1);
	await manager.refresh(true);
	assert.deepEqual(seen.slice(3), ['loading 1.5B', 'preload 1.5B', 'ready 1.5B gpu=true']);
});

test('al desactivar Inkfill libera el modelo y al activarlo lo carga de nuevo', async () => {
	let enabled = true;
	const { manager, seen } = setup({ enabled: () => enabled });
	await manager.start();
	await settle();
	enabled = false;
	await manager.refresh();
	assert.deepEqual(seen.slice(3), [`unload ${MODEL_GPU.name}`]);
	assert.equal(manager.isReady, false);
	enabled = true;
	await manager.refresh();
	assert.deepEqual(seen.slice(4), ['loading 1.5B', 'preload 1.5B', 'ready 1.5B gpu=true']);
});

test('desactivado, no carga nada al arrancar ni avisa de lo que falta para Calidad', async () => {
	let enabled = false;
	const { manager, seen } = setup({
		enabled: () => enabled, quality: 'quality', ollama: { hasModel: async (name) => name === MODEL_GPU.name },
	});
	await manager.start();
	await settle();
	assert.deepEqual(seen, []);
	assert.equal(manager.recommendation.quality, MODEL_MEDIUM);
	enabled = true;
	await manager.refresh();
	assert.deepEqual(seen, ['missing 3B', 'loading 1.5B', 'preload 1.5B', 'ready 1.5B gpu=true']);
});

/** Ollama falso cuya carga del primer modelo no termina hasta que se corta. */
function slowFirstLoad(): { ollama: Partial<LocalModelOptions['ollama']>; cancelled: () => number } {
	let first = true;
	let cancelled = 0;
	let cut = (): void => {};
	return {
		ollama: {
			preload: () => {
				if (!first) {
					return Promise.resolve();
				}
				first = false;
				return new Promise((_resolve, reject) => { cut = () => reject(new DOMException('cortada', 'AbortError')); });
			},
			cancelLoad: () => { cancelled++; cut(); },
		},
		cancelled: () => cancelled,
	};
}

test('cambiar de modelo mientras se carga otro corta esa carga, sin contarlo como un fallo', async () => {
	const { ollama, cancelled } = slowFirstLoad();
	const { manager, set, seen } = setup({ quality: 'quality', ollama });
	await manager.start();
	await set('fast');
	assert.equal(cancelled(), 1);
	assert.equal(manager.active, MODEL_GPU);
	assert.deepEqual(seen, ['loading 3B', `unload ${MODEL_MEDIUM.name}`, 'loading 1.5B', 'ready 1.5B gpu=true']);
});

test('desactivar Inkfill mientras se carga el modelo corta la carga', async () => {
	let enabled = true;
	const { ollama, cancelled } = slowFirstLoad();
	const { manager, seen } = setup({ enabled: () => enabled, ollama });
	await manager.start();
	enabled = false;
	await manager.refresh();
	assert.equal(cancelled(), 1);
	assert.deepEqual(seen, ['loading 1.5B', `unload ${MODEL_GPU.name}`]);
});

test('si Ollama cambia de dirección, corta la carga en curso y carga el modelo en la nueva', async () => {
	const { ollama, cancelled } = slowFirstLoad();
	const { manager, seen } = setup({ ollama });
	await manager.start();
	await manager.move();
	assert.equal(cancelled(), 1);
	assert.deepEqual(seen, ['loading 1.5B', 'loading 1.5B', 'ready 1.5B gpu=true']);
	await manager.move();
	assert.equal(cancelled(), 1);
	assert.deepEqual(seen.slice(3), ['loading 1.5B', 'ready 1.5B gpu=true']);
});

test('un cambio que pide el mismo modelo no corta su carga', async () => {
	let finish = (): void => {};
	const { manager, seen } = setup({ ollama: { preload: () => new Promise((resolve) => { finish = resolve; }) } });
	await manager.start();
	const changed = manager.refresh();
	await settle();
	finish();
	await changed;
	assert.deepEqual(seen, ['loading 1.5B', 'ready 1.5B gpu=true']);
});

test('un fallo al liberar el modelo anterior no impide el cambio', async () => {
	const { manager, set, seen } = setup({ ollama: { unload: async () => { throw new Error('fallo'); } } });
	await manager.start();
	await set('quality');
	assert.equal(seen.at(-1), 'ready 3B gpu=true');
});

test('un equipo sin modelo de Calidad ignora el ajuste y no pregunta por la gráfica', async () => {
	const { manager, set, seen } = setup({ hardware: WITHOUT_GPU });
	await manager.start();
	await set('quality');
	assert.equal(manager.active, MODEL_CPU);
	assert.deepEqual(seen, ['loading 1.5B', 'preload 1.5B', 'ready 1.5B gpu=undefined']);
});

test('al cerrar la extensión, una carga cortada no es un fallo', async () => {
	const { manager, seen, lifetime } = setup({
		ollama: {
			preload: (signal) => new Promise((_resolve, reject) => {
				signal.addEventListener('abort', () => reject(signal.reason));
			}),
		},
	});
	await manager.start();
	const settled = manager.refresh();
	setImmediate(() => lifetime.abort());
	await settled;
	assert.deepEqual(seen, ['loading 1.5B']);
});

test('un modelo elegido a mano sustituye a los recomendados, y al quitarlo vuelven', async () => {
	let custom = 'starcoder2:3b';
	const { manager, seen } = setup({ custom: () => custom, quality: 'quality' });
	await manager.start();
	await settle();
	assert.equal(manager.active.name, 'starcoder2:3b');
	assert.deepEqual(seen, ['loading 3B', 'preload 3B', 'ready 3B gpu=true']);
	custom = '';
	await manager.refresh();
	assert.equal(manager.active, MODEL_MEDIUM);
	assert.equal(seen[3], 'unload starcoder2:3b');
});

test('si el modelo elegido a mano no se puede usar, dice por qué y usa el recomendado', async () => {
	for (const [custom, problem] of [['no-existe', 'missing'], ['llama3.2', 'cannot-fill']]) {
		const problems: string[] = [];
		const { manager } = setup({ custom: () => custom, onProblem: (text) => problems.push(text) });
		await manager.start();
		assert.equal(manager.active, MODEL_GPU);
		assert.deepEqual(problems, [problem]);
	}
});

test('la licencia también se comprueba en un modelo elegido a mano', async () => {
	let accepted = false;
	const problems: string[] = [];
	const { manager } = setup({
		custom: () => 'qwen2.5-coder:3b-base-q4_K_M',
		licenseAccepted: (model) => accepted || model.restrictedLicense === undefined,
		onProblem: (text) => problems.push(text),
	});
	await manager.start();
	assert.equal(manager.active, MODEL_GPU);
	assert.deepEqual(problems, ['license']);
	accepted = true;
	await manager.refresh();
	assert.equal(manager.active.name, 'qwen2.5-coder:3b-base-q4_K_M');
});

test('si Ollama no responde, da por bueno el modelo elegido a mano', async () => {
	const { manager } = setup({
		custom: () => 'starcoder2:3b', ollama: { listModels: async () => { throw new Error('sin conexión'); } },
	});
	await manager.start();
	assert.equal(manager.active.name, 'starcoder2:3b');
	assert.equal(await manager.installed(), undefined);
});
