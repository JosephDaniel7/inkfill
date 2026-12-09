// Canal de salida "Inkfill" (panel Output): registra el modelo, el tiempo y los errores.
// Nunca registra código ni claves: solo datos de diagnóstico, en inglés como los registros de VS Code.

import * as vscode from 'vscode';
import { CloudError } from '../backends/openaiCompatible';
import { OllamaError } from '../backends/ollama';

/** Crea el canal "Inkfill". Tiene niveles (info, warn, error) que el usuario puede filtrar. */
export function createLog(): vscode.LogOutputChannel {
	return vscode.window.createOutputChannel('Inkfill', { log: true });
}

/** Descripción breve de un error para el registro: tipo y mensaje, nunca código del usuario. */
export function describeForLog(err: unknown): string {
	if (err instanceof OllamaError || err instanceof CloudError) {
		return `${err.kind}: ${err.message}`;
	}
	return err instanceof Error ? `${err.name}: ${err.message}` : 'Unknown error';
}
