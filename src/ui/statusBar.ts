// Ítem mínimo de la barra de estado: cargando, listo (con el tiempo de la última
// sugerencia en el tooltip) y error. El cambio Local/Nube y el menú llegarán más adelante.

import * as vscode from 'vscode';
import { OLLAMA_ENDPOINT, OLLAMA_MODEL, OllamaError } from '../backends/ollama';

export class InkfillStatusBar implements vscode.Disposable {
	private readonly item: vscode.StatusBarItem;
	private lastMs: number | undefined;

	constructor() {
		this.item = vscode.window.createStatusBarItem('inkfill.status', vscode.StatusBarAlignment.Right, 100);
		this.item.name = vscode.l10n.t('Inkfill');
		this.setReady();
		this.item.show();
	}

	/** Cargando el modelo o generando una sugerencia. */
	setBusy(reason: 'loading' | 'generating'): void {
		this.item.text = `$(loading~spin) ${label()}`;
		this.item.tooltip = reason === 'loading'
			? vscode.l10n.t('Inkfill: loading {0}…', OLLAMA_MODEL)
			: vscode.l10n.t('Inkfill: generating a suggestion…');
		this.item.backgroundColor = undefined;
	}

	/** Listo. Si se pasa un tiempo, es el de la última sugerencia y se muestra en el tooltip. */
	setReady(lastMs?: number): void {
		if (lastMs !== undefined) {
			this.lastMs = lastMs;
		}
		this.item.text = `$(vm) ${label()}`;
		this.item.tooltip = this.lastMs === undefined
			? vscode.l10n.t('Inkfill: ready')
			: vscode.l10n.t('Inkfill: last suggestion in {0} ms', this.lastMs);
		this.item.backgroundColor = undefined;
	}

	/** Error: el tooltip explica la causa. */
	setError(err: unknown): void {
		this.item.text = `$(error) ${label()}`;
		this.item.tooltip = describeError(err);
		this.item.backgroundColor = new vscode.ThemeColor('statusBarItem.errorBackground');
	}

	dispose(): void {
		this.item.dispose();
	}
}

/** Texto del ítem: modo y tamaño del modelo (por ahora, fijo). */
function label(): string {
	return vscode.l10n.t('Local · {0}', '1.5B');
}

/** Mensaje para cada tipo de error. Nunca incluye código del usuario. */
function describeError(err: unknown): string {
	if (err instanceof OllamaError) {
		switch (err.kind) {
			case 'unreachable':
				return vscode.l10n.t("Can't reach Ollama at {0}. Is it running? Try: ollama serve", OLLAMA_ENDPOINT);
			case 'model-not-found':
				return vscode.l10n.t('Ollama does not have the model {0}. Download it with: ollama pull {0}', OLLAMA_MODEL);
			case 'http':
			case 'bad-response':
				return vscode.l10n.t('Ollama returned an unexpected response ({0}).', err.message);
		}
	}
	return vscode.l10n.t('Inkfill: unexpected error. See the Extension Host log.');
}
