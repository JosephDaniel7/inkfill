// Modo automático: cuándo sugerir sin que el usuario lo pida y cuánto esperar. Sin vscode y sin red.

import type { RouteState } from '../router';

/** Espera desde la última tecla: evita pedir una sugerencia por cada letra. */
export const AUTO_DELAY_MS = 250;

/** Lo que VS Code inserta solo, o suele quedar, a la derecha del cursor: no cuenta como código ya escrito. */
const ONLY_CLOSERS = /^[\s)\]}'"`;,]*$/;

/** Datos de los que depende que aparezca una sugerencia sin pedirla. */
export interface AutoContext extends Pick<RouteState, 'mode' | 'localOnly'> {
	/** Ajuste inkfill.trigger. */
	trigger: 'auto' | 'manual';
	/** La lista de autocompletado de VS Code está abierta. */
	suggestOpen: boolean;
	/** Texto de la línea a la derecha del cursor. */
	restOfLine: string;
}

/**
 * Decide si se puede sugerir sin que el usuario lo pida.
 * En modo Nube nunca: ahí el código solo se envía con el atajo, salvo en un proyecto "solo local", que no usa la nube.
 */
export function shouldSuggest(context: AutoContext): boolean {
	const usesLocal = context.mode === 'local' || context.localOnly;
	return usesLocal
		&& context.trigger === 'auto'
		&& !context.suggestOpen
		&& ONLY_CLOSERS.test(context.restOfLine);
}

/** Espera `ms` milisegundos. Devuelve false en cuanto se cancela, porque el usuario siguió escribiendo. */
export function waitForPause(ms: number, signal: AbortSignal): Promise<boolean> {
	return new Promise((resolve) => {
		if (signal.aborted) {
			resolve(false);
			return;
		}
		const onAbort = (): void => {
			clearTimeout(timer);
			resolve(false);
		};
		const timer = setTimeout(() => {
			signal.removeEventListener('abort', onAbort);
			resolve(true);
		}, ms);
		signal.addEventListener('abort', onAbort, { once: true });
	});
}
