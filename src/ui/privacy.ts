// Privacidad: el aviso de la nube, que se acepta una vez para todos los proyectos, y "solo local",
// que se activa por proyecto. Se guardan en el almacenamiento de la extensión, no en los ajustes:
// así un repositorio clonado no puede cambiarlos con su .vscode/settings.json.

import * as vscode from 'vscode';
import { clampSetting, LINES_AFTER, LINES_BEFORE, MAX_PREFIX_CHARS, MAX_SUFFIX_CHARS } from '../completion/context';

/** Clave en globalState con la versión del aviso que el usuario aceptó. */
const CONSENT_KEY = 'cloudConsent';
/**
 * Versión del aviso. Si cambia lo que se envía o a quién (por ejemplo, otro proveedor),
 * se sube y el aviso vuelve a aparecer.
 */
const CONSENT_VERSION = 1;
/** Clave en workspaceState: este proyecto está en "solo local". */
const LOCAL_ONLY_KEY = 'localOnly';

export class Privacy implements vscode.Disposable {
	private readonly globalState: vscode.Memento;
	private readonly workspaceState: vscode.Memento;
	private readonly log: vscode.LogOutputChannel;
	private readonly changed = new vscode.EventEmitter<void>();
	/** Se dispara al aceptar el aviso o al cambiar "solo local". */
	readonly onDidChange = this.changed.event;

	constructor(globalState: vscode.Memento, workspaceState: vscode.Memento, log: vscode.LogOutputChannel) {
		this.globalState = globalState;
		this.workspaceState = workspaceState;
		this.log = log;
	}

	/** El usuario aceptó la versión vigente del aviso. */
	get hasConsent(): boolean {
		return this.globalState.get<number>(CONSENT_KEY, 0) >= CONSENT_VERSION;
	}

	/** Este proyecto está en "solo local": su código nunca va a la nube. */
	get localOnly(): boolean {
		return this.workspaceState.get<boolean>(LOCAL_ONLY_KEY, false);
	}

	/**
	 * Muestra el aviso de privacidad si todavía no se aceptó. Devuelve true si el usuario lo acepta
	 * ahora o ya lo había aceptado; false si elige quedarse en Local o cierra el aviso.
	 */
	async ensureConsent(): Promise<boolean> {
		if (this.hasConsent) {
			return true;
		}
		// Las cifras del aviso salen de los ajustes, para que coincidan con lo que se envía.
		const config = vscode.workspace.getConfiguration('inkfill.context');
		const before = clampSetting(config.get('linesBefore'), LINES_BEFORE);
		const after = clampSetting(config.get('linesAfter'), LINES_AFTER);
		const accept: vscode.MessageItem = { title: vscode.l10n.t('I understand, use cloud') };
		// isCloseAffordance: cerrar el aviso o pulsar Escape equivale a "Stay local".
		const stay: vscode.MessageItem = { title: vscode.l10n.t('Stay local'), isCloseAffordance: true };
		// Un párrafo por llamada: cada texto debe ser un literal para poder traducirlo.
		const detail = [
			vscode.l10n.t(
				'In Cloud mode, each time you ask for a suggestion, Inkfill sends the code around the cursor to OpenRouter, which passes it to the model provider: up to {0} lines before the cursor and {1} after it ({2} characters at most), plus the file language.',
				before,
				after,
				MAX_PREFIX_CHARS + MAX_SUFFIX_CHARS,
			),
			vscode.l10n.t(
				'Depending on the provider and your OpenRouter privacy settings, that code may be stored or used for training.',
			),
			vscode.l10n.t(
				'Sensitive files (such as .env or private keys) and projects set to Local only are never sent. You can switch back to Local at any time.',
			),
		].join('\n\n');
		const choice = await vscode.window.showWarningMessage(
			vscode.l10n.t('Send code to the cloud?'),
			{ modal: true, detail },
			accept,
			stay,
		);
		if (choice !== accept) {
			this.log.info('Cloud privacy notice declined');
			return false;
		}
		await this.globalState.update(CONSENT_KEY, CONSENT_VERSION);
		this.log.info(`Cloud privacy notice accepted (version ${CONSENT_VERSION})`);
		this.changed.fire();
		return true;
	}

	/** Activa o desactiva "solo local" en este proyecto y devuelve el nuevo estado. */
	async toggleLocalOnly(): Promise<boolean> {
		const localOnly = !this.localOnly;
		await this.workspaceState.update(LOCAL_ONLY_KEY, localOnly);
		this.log.info(`Local only for this project: ${localOnly ? 'on' : 'off'}`);
		this.changed.fire();
		vscode.window.showInformationMessage(
			localOnly
				? vscode.l10n.t('Inkfill: this project now uses Local only. Its code is never sent to the cloud.')
				: vscode.l10n.t('Inkfill: Local only is off for this project. It uses the cloud when Cloud mode is on.'),
		);
		return localOnly;
	}

	/** Borra la aceptación del aviso para volver a verlo. Solo lo usa un comando de desarrollo. */
	async resetConsent(): Promise<void> {
		await this.globalState.update(CONSENT_KEY, undefined);
		this.log.info('Cloud privacy notice reset');
		this.changed.fire();
	}

	dispose(): void {
		this.changed.dispose();
	}
}
