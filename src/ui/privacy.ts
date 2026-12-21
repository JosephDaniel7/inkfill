// Privacidad: el aviso de cada proveedor de nube y "solo local", que se activa por proyecto.
// Se guardan en el almacenamiento de la extensión, no en los ajustes: así un repositorio clonado
// no puede cambiarlos con su .vscode/settings.json.

import * as vscode from 'vscode';
import { PROVIDERS } from '../backends/providers';
import type { ProviderId } from '../backends/providers';
import { clampSetting, LINES_AFTER, LINES_BEFORE, MAX_PREFIX_CHARS, MAX_SUFFIX_CHARS } from '../completion/context';

/** Aviso de un proveedor: aceptar uno no vale para los demás. */
interface Notice {
	/** Clave con la que se guarda la versión aceptada. */
	key: string;
	/** Si cambia lo que se envía, a quién o qué hace con ello, se sube y el aviso vuelve a aparecer. */
	version: number;
	/** Se acepta en cada proyecto, en lugar de una vez para todos. */
	perProject: boolean;
}

const NOTICES: Readonly<Record<ProviderId, Notice>> = {
	cloudflare: { key: 'cloudConsent.cloudflare', version: 1, perProject: false },
	// Por proyecto, porque Google aprovecha el código que recibe con la cuota gratuita.
	gemini: { key: 'cloudConsent.gemini', version: 1, perProject: true },
	// Sin el nombre del proveedor: así se conserva la aceptación guardada cuando era el único.
	openrouter: { key: 'cloudConsent', version: 1, perProject: false },
};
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

	/** El usuario aceptó la versión vigente del aviso de un proveedor. */
	hasConsent(provider: ProviderId): boolean {
		const { key, version } = NOTICES[provider];
		return this.stateFor(provider).get<number>(key, 0) >= version;
	}

	/** Este proyecto está en "solo local": su código nunca va a la nube. */
	get localOnly(): boolean {
		return this.workspaceState.get<boolean>(LOCAL_ONLY_KEY, false);
	}

	/**
	 * Muestra el aviso de un proveedor si todavía no se aceptó. Devuelve true si el usuario lo acepta
	 * ahora o ya lo había aceptado; false si elige quedarse en Local o cierra el aviso.
	 */
	async ensureConsent(provider: ProviderId): Promise<boolean> {
		if (this.hasConsent(provider)) {
			return true;
		}
		// Las cifras del aviso salen de los ajustes, para que coincidan con lo que se envía.
		const config = vscode.workspace.getConfiguration('inkfill.context');
		const before = clampSetting(config.get('linesBefore'), LINES_BEFORE);
		const after = clampSetting(config.get('linesAfter'), LINES_AFTER);
		const accept: vscode.MessageItem = { title: vscode.l10n.t('I understand, use cloud') };
		// isCloseAffordance: cerrar el aviso o pulsar Escape equivale a "Stay local".
		const stay: vscode.MessageItem = { title: vscode.l10n.t('Stay local'), isCloseAffordance: true };
		const detail = [
			...describeUse(provider, before, after),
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
			this.log.info(`${PROVIDERS[provider].name} privacy notice declined`);
			return false;
		}
		const { key, version, perProject } = NOTICES[provider];
		await this.stateFor(provider).update(key, version);
		const scope = perProject ? 'this project' : 'all projects';
		this.log.info(`${PROVIDERS[provider].name} privacy notice accepted for ${scope} (version ${version})`);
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

	/** Borra la aceptación de todos los avisos para volver a verlos. Solo lo usa un comando de desarrollo. */
	async resetConsent(): Promise<void> {
		for (const provider of Object.keys(NOTICES) as ProviderId[]) {
			await this.stateFor(provider).update(NOTICES[provider].key, undefined);
		}
		this.log.info('Cloud privacy notices reset');
		this.changed.fire();
	}

	/** Dónde se guarda la aceptación: en este proyecto o en todos. */
	private stateFor(provider: ProviderId): vscode.Memento {
		return NOTICES[provider].perProject ? this.workspaceState : this.globalState;
	}

	dispose(): void {
		this.changed.dispose();
	}
}

/** Párrafos propios de cada proveedor: qué recibe y qué hace con ello. */
function describeUse(provider: ProviderId, before: number, after: number): string[] {
	const maxChars = MAX_PREFIX_CHARS + MAX_SUFFIX_CHARS;
	// Un párrafo por llamada: cada texto debe ser un literal para poder traducirlo.
	if (provider === 'openrouter') {
		return [
			vscode.l10n.t(
				'In Cloud mode, each time you ask for a suggestion, Inkfill sends the code around the cursor to OpenRouter, which passes it to the model provider: up to {0} lines before the cursor and {1} after it ({2} characters at most), plus the file language.',
				before,
				after,
				maxChars,
			),
			vscode.l10n.t(
				'Depending on the provider and your OpenRouter privacy settings, that code may be stored or used for training.',
			),
		];
	}
	const sent = vscode.l10n.t(
		'In Cloud mode, each time you ask for a suggestion, Inkfill sends the code around the cursor to {0}: up to {1} lines before the cursor and {2} after it ({3} characters at most), plus the file language.',
		PROVIDERS[provider].name,
		before,
		after,
		maxChars,
	);
	if (provider === 'cloudflare') {
		return [
			sent,
			vscode.l10n.t(
				'Cloudflare says it does not store this code or use it to train models, except for legal or safety reasons.',
			),
		];
	}
	return [
		sent,
		vscode.l10n.t(
			'With the free quota, Google uses this code to improve its products, and human reviewers may read it. Do not use it with confidential or personal code.',
		),
		vscode.l10n.t(
			'In the European Economic Area, Switzerland and the United Kingdom, Google requires a project with billing enabled.',
		),
		vscode.l10n.t('You are accepting this only for the current project.'),
	];
}
