// Ayudas del asistente que no dependen de vscode: si Ollama está instalado, cómo instalarlo o arrancarlo
// en cada sistema y cómo contar el avance de una descarga. No ejecuta nada ni usa la red.

import { access } from 'node:fs/promises';
import { posix, win32 } from 'node:path';
import type { PullProgress } from '../backends/ollama';

/** Dice si existe un archivo o una carpeta; las pruebas usan uno falso. */
type Exists = (path: string) => Promise<boolean>;

const existsOnDisk: Exists = (path) => access(path).then(() => true, () => false);

/** Cómo se instala: un comando que el usuario ejecuta en la terminal, o una página de descarga. */
export type InstallStep = { kind: 'terminal'; command: string } | { kind: 'page'; url: string };

/** Forma oficial de instalar Ollama en cada sistema. */
export function installStep(platform: NodeJS.Platform): InstallStep {
	return platform === 'linux'
		? { kind: 'terminal', command: 'curl -fsSL https://ollama.com/install.sh | sh' }
		: { kind: 'page', url: 'https://ollama.com/download' };
}

/**
 * Comando para arrancar Ollama si está instalado y parado. En Windows y macOS es una aplicación: undefined.
 * Si el instalador creó un servicio, hay que usarlo: `ollama serve` guarda los modelos en otra carpeta.
 */
export async function startCommand(
	platform: NodeJS.Platform,
	exists: Exists = existsOnDisk,
): Promise<string | undefined> {
	if (platform !== 'linux') {
		return undefined;
	}
	const [hasService, usesSystemd] = await Promise.all([
		exists('/etc/systemd/system/ollama.service'),
		exists('/run/systemd/system'),
	]);
	return hasService && usesSystemd ? 'sudo systemctl start ollama' : 'ollama serve';
}

/** Busca Ollama en el PATH y en las carpetas donde lo dejan sus instaladores. */
export async function isOllamaInstalled(
	platform: NodeJS.Platform,
	env: NodeJS.ProcessEnv,
	exists: Exists = existsOnDisk,
): Promise<boolean> {
	const found = await Promise.all(ollamaPaths(platform, env).map((path) => exists(path)));
	return found.includes(true);
}

function ollamaPaths(platform: NodeJS.Platform, env: NodeJS.ProcessEnv): string[] {
	const windows = platform === 'win32';
	const { delimiter, isAbsolute, join } = windows ? win32 : posix;
	const file = windows ? 'ollama.exe' : 'ollama';
	const paths = (env.PATH ?? env.Path ?? '').split(delimiter).filter((dir) => isAbsolute(dir)).map((dir) => join(dir, file));
	if (windows) {
		if (env.LOCALAPPDATA !== undefined) {
			paths.push(join(env.LOCALAPPDATA, 'Programs', 'Ollama', file));
		}
	} else {
		paths.push('/usr/local/bin/ollama', '/usr/bin/ollama');
	}
	if (platform === 'darwin') {
		paths.push('/Applications/Ollama.app', '/opt/homebrew/bin/ollama');
	}
	return paths;
}

/** Avance de una descarga listo para mostrar, por ejemplo 25 y "1.2 GB / 4.7 GB". */
export function describeProgress({ completed, total }: PullProgress): { percent: number; amount: string } {
	const percent = total > 0 ? Math.min(100, Math.floor((completed / total) * 100)) : 0;
	return { percent, amount: `${formatBytes(completed)} / ${formatBytes(total)}` };
}

/** Bytes en MB o GB decimales, como los muestra Ollama. */
export function formatBytes(bytes: number): string {
	return bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.round(bytes / 1e6)} MB`;
}
