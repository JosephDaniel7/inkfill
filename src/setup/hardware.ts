// Hardware del equipo y modelo local recomendado. Solo lee datos de esta máquina: no usa la red ni vscode.

import { execFile } from 'node:child_process';
import { totalmem } from 'node:os';
import { join } from 'node:path';

/** Un modelo local de los que ofrece Inkfill. Todos son la variante base de Qwen2.5-Coder. */
export interface LocalModel {
	/** Nombre en la biblioteca de Ollama. */
	name: string;
	/** Tamaño del modelo en parámetros, para mostrarlo en pocas letras. */
	label: string;
	/** Lo que ocupa la descarga; vacío en un modelo elegido a mano, que ya está descargado. */
	download: string;
	/** Licencia que limita el uso: hay que avisar antes de usarlo. Los demás son Apache 2.0, sin ese límite. */
	restrictedLicense?: { name: string; url: string };
}

export const MODEL_SMALL: LocalModel = { name: 'qwen2.5-coder:0.5b-base', label: '0.5B', download: '531 MB' };
export const MODEL_CPU: LocalModel = { name: 'qwen2.5-coder:1.5b-base', label: '1.5B', download: '986 MB' };
export const MODEL_GPU: LocalModel = { name: 'qwen2.5-coder:1.5b-base-q8_0', label: '1.5B', download: '1.6 GB' };
/** Solo permite usar el modelo para investigar o evaluar; el uso comercial necesita permiso de Alibaba Cloud. */
const QWEN_RESEARCH = { name: 'Qwen Research License', url: 'https://ollama.com/library/qwen2.5-coder:3b-base' };
export const MODEL_MEDIUM: LocalModel = {
	name: 'qwen2.5-coder:3b-base-q8_0', label: '3B', download: '3.3 GB', restrictedLicense: QWEN_RESEARCH,
};
export const MODEL_LARGE: LocalModel = { name: 'qwen2.5-coder:7b-base-q4_K_M', label: '7B', download: '4.7 GB' };

/**
 * Un modelo elegido a mano. `parameters` es su tamaño según Ollama, si se sabe. Los de 3B de Qwen2.5 llevan el
 * mismo aviso de licencia que el que recomienda Inkfill, sea cual sea la variante.
 */
export function customModel(name: string, parameters?: string): LocalModel {
	const known = [MODEL_SMALL, MODEL_CPU, MODEL_GPU, MODEL_MEDIUM, MODEL_LARGE].find((model) => model.name === name);
	if (known !== undefined) {
		return known;
	}
	const model: LocalModel = { name, label: parameters ?? name.replace(/^.*\//, '').slice(0, 24), download: '' };
	if (/(?:^|\/)qwen2\.5(?:-coder)?:3b/i.test(name)) {
		model.restrictedLicense = QWEN_RESEARCH;
	}
	return model;
}

/** Memoria del equipo, en MiB (1 GiB = 1024 MiB). */
export interface Hardware {
	ramMiB: number;
	/** Tarjeta NVIDIA con más memoria; undefined si no hay o no se pudo consultar. */
	gpu?: { name: string; vramMiB: number };
	/** Mac con Apple Silicon: la gráfica usa la misma memoria que el sistema. */
	appleSilicon: boolean;
}

/** Modelos para un equipo. `quality` solo existe si hay uno más grande que quepa entero en la gráfica. */
export interface Recommendation {
	fast: LocalModel;
	quality?: LocalModel;
}

// Los cortes quedan por debajo de 8 GB de RAM y de 4, 6 y 8 GB de gráfica, porque los equipos muestran algo
// menos de lo que anuncian. Un modelo de Calidad que no cabe entero corre en parte en la CPU y tarda segundos:
// hay que contar lo que ocupa, 1 GB que Ollama deja libre y lo que usa el sistema.
const MIN_RAM_MIB = 7 * 1024;
const MIN_GPU_MIB = 3.5 * 1024;
const MEDIUM_GPU_MIB = 5.5 * 1024;
const LARGE_GPU_MIB = 7.5 * 1024;
/** Parte de la memoria de un Mac que se cuenta para la gráfica: el resto es para el sistema y las aplicaciones. */
const APPLE_GPU_SHARE = 2 / 3;

/** Recomienda los modelos según la memoria de la gráfica o, si no hay una suficiente, según la RAM. */
export function recommendModels({ ramMiB, gpu, appleSilicon }: Hardware): Recommendation {
	const graphicsMiB = appleSilicon ? ramMiB * APPLE_GPU_SHARE : gpu?.vramMiB ?? 0;
	if (graphicsMiB >= LARGE_GPU_MIB) {
		return { fast: MODEL_GPU, quality: MODEL_LARGE };
	}
	if (graphicsMiB >= MEDIUM_GPU_MIB) {
		return { fast: MODEL_GPU, quality: MODEL_MEDIUM };
	}
	if (graphicsMiB >= MIN_GPU_MIB) {
		return { fast: MODEL_GPU };
	}
	return { fast: ramMiB >= MIN_RAM_MIB ? MODEL_CPU : MODEL_SMALL };
}

/** Lo que se consulta al sistema; las pruebas lo reemplazan por datos falsos. */
export interface SystemInfo {
	platform: NodeJS.Platform;
	arch: string;
	ramBytes: number;
	/** Ejecuta un programa y devuelve lo que imprime; falla si no existe, da error o tarda demasiado. */
	run: (file: string, args: string[]) => Promise<string>;
}

/** Tiempo máximo para nvidia-smi: si el controlador no responde, se sigue como si no hubiera GPU. */
const RUN_TIMEOUT_MS = 3000;

/** Lee la RAM y la tarjeta gráfica del equipo. Nunca falla: lo que no se pueda consultar queda sin dato. */
export async function detectHardware(system: SystemInfo = thisSystem()): Promise<Hardware> {
	const { platform, arch } = system;
	const hardware: Hardware = {
		ramMiB: Math.floor(system.ramBytes / 1024 ** 2),
		appleSilicon: platform === 'darwin' && arch === 'arm64',
	};
	// Los Mac no usan tarjetas NVIDIA.
	const gpu = platform === 'darwin' ? undefined : await detectNvidia(system);
	return gpu === undefined ? hardware : { ...hardware, gpu };
}

/** Pregunta a nvidia-smi, la herramienta que instala el controlador de NVIDIA. */
async function detectNvidia({ platform, run }: SystemInfo): Promise<Hardware['gpu']> {
	for (const file of nvidiaSmiPaths(platform)) {
		try {
			return parseNvidiaSmi(await run(file, ['--query-gpu=name,memory.total', '--format=csv,noheader,nounits']));
		} catch (err) {
			// Si no está en esa ruta, se prueba la siguiente. Con otro fallo, la respuesta sería la misma.
			if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
				return undefined;
			}
		}
	}
	return undefined;
}

/** Dónde puede estar nvidia-smi. */
function nvidiaSmiPaths(platform: NodeJS.Platform): string[] {
	if (platform === 'win32') {
		// Ruta completa: con solo el nombre, Windows miraría antes en la carpeta actual.
		return [join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'nvidia-smi.exe')];
	}
	// En WSL, la carpeta donde Windows lo comparte no siempre está en el PATH.
	return ['nvidia-smi', '/usr/lib/wsl/lib/nvidia-smi'];
}

/**
 * Lee líneas como "NVIDIA GeForce RTX 3060 Laptop GPU, 6144" (nombre y MiB) y elige la de más memoria.
 * Ignora las que no traen un número, como "[N/A]".
 */
export function parseNvidiaSmi(output: string): Hardware['gpu'] {
	let best: Hardware['gpu'];
	for (const line of output.split('\n')) {
		const match = /^(.+),\s*(\d+)\s*$/.exec(line);
		if (match === null) {
			continue;
		}
		const vramMiB = Number(match[2]);
		if (vramMiB > (best?.vramMiB ?? 0)) {
			best = { name: match[1].trim(), vramMiB };
		}
	}
	return best;
}

/** El equipo donde corre la extensión: con Remote-WSL, el Linux de WSL. */
function thisSystem(): SystemInfo {
	return {
		platform: process.platform,
		arch: process.arch,
		ramBytes: totalmem(),
		run: (file, args) => new Promise((resolve, reject) => {
			execFile(file, args, { timeout: RUN_TIMEOUT_MS, windowsHide: true }, (err, stdout) => {
				if (err === null) {
					resolve(stdout);
				} else {
					reject(err);
				}
			});
		}),
	};
}
