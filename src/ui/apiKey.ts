// Credenciales de los proveedores de nube: se piden en un campo y se guardan solo en SecretStorage,
// el almacén cifrado de VS Code. Nunca van a los ajustes, los registros ni el código.

import * as vscode from 'vscode';
import { isAccountId } from '../backends/cloudflare';
import { PROVIDERS } from '../backends/providers';
import type { ProviderId } from '../backends/providers';

/** Nombres con los que se guardan en SecretStorage; cada extensión tiene su propio espacio. */
const KEY_IDS: Readonly<Record<ProviderId, string>> = {
	cloudflare: 'cloudflare.apiKey',
	gemini: 'gemini.apiKey',
	openrouter: 'openrouter.apiKey',
};
/** El ID de cuenta de Cloudflare no es secreto, pero identifica la cuenta: tampoco va a los ajustes. */
const ACCOUNT_ID = 'cloudflare.accountId';
const SECRET_IDS = new Set([...Object.values(KEY_IDS), ACCOUNT_ID]);

export class ApiKeyStore {
	private readonly secrets: vscode.SecretStorage;
	private readonly log: vscode.LogOutputChannel;

	constructor(secrets: vscode.SecretStorage, log: vscode.LogOutputChannel) {
		this.secrets = secrets;
		this.log = log;
	}

	/** La key guardada de un proveedor; undefined si no hay. */
	async get(provider: ProviderId): Promise<string | undefined> {
		return this.secrets.get(KEY_IDS[provider]);
	}

	/** El ID de cuenta de Cloudflare; undefined si no hay. */
	async getAccountId(): Promise<string | undefined> {
		return this.secrets.get(ACCOUNT_ID);
	}

	/** Están todas las credenciales del proveedor. Cloudflare necesita la key y el ID de cuenta. */
	async has(provider: ProviderId): Promise<boolean> {
		if ((await this.get(provider)) === undefined) {
			return false;
		}
		return provider !== 'cloudflare' || (await this.getAccountId()) !== undefined;
	}

	/** Avisa cuando una credencial se guarda o se borra, también desde otra ventana. */
	onDidChange(listener: () => void): vscode.Disposable {
		return this.secrets.onDidChange((event) => {
			if (SECRET_IDS.has(event.key)) {
				listener();
			}
		});
	}

	/** Pide las credenciales de un proveedor y las guarda. Devuelve false si el usuario cancela. */
	async prompt(provider: ProviderId): Promise<boolean> {
		const { name, keyUrl } = PROVIDERS[provider];
		let accountId: string | undefined;
		if (provider === 'cloudflare') {
			accountId = await promptAccountId(await this.getAccountId());
			if (accountId === undefined) {
				return false;
			}
		}
		const key = await vscode.window.showInputBox({
			title: provider === 'cloudflare'
				? vscode.l10n.t('Cloudflare (2/2): Workers AI API Token')
				: vscode.l10n.t('{0} API Key', name),
			prompt: vscode.l10n.t(
				'Paste your key. Create one at {1} VS Code stores it encrypted, and Inkfill only sends it to {0}.',
				name,
				keyUrl,
			),
			password: true,
			// No se cierra si el usuario pasa al navegador para copiar la key.
			ignoreFocusOut: true,
			validateInput: validateApiKey,
		});
		if (key === undefined) {
			return false;
		}
		// Se guarda al final: si el usuario cancela a la mitad, lo anterior queda como estaba.
		if (accountId !== undefined) {
			await this.secrets.store(ACCOUNT_ID, accountId);
		}
		await this.secrets.store(KEY_IDS[provider], key.trim());
		// Se registra el cambio, nunca la key ni el ID de cuenta.
		this.log.info(`${name} API key saved`);
		vscode.window.showInformationMessage(vscode.l10n.t('Inkfill: {0} API key saved.', name));
		return true;
	}

	/** Borra las credenciales de un proveedor. */
	async remove(provider: ProviderId): Promise<void> {
		const { name } = PROVIDERS[provider];
		await this.secrets.delete(KEY_IDS[provider]);
		if (provider === 'cloudflare') {
			await this.secrets.delete(ACCOUNT_ID);
		}
		this.log.info(`${name} API key removed`);
		vscode.window.showInformationMessage(vscode.l10n.t('Inkfill: {0} API key removed.', name));
	}
}

/** Pide el ID de cuenta de Cloudflare, con el guardado ya escrito; undefined si el usuario cancela. */
async function promptAccountId(current: string | undefined): Promise<string | undefined> {
	const value = await vscode.window.showInputBox({
		title: vscode.l10n.t('Cloudflare (1/2): Account ID'),
		prompt: vscode.l10n.t('Copy it from Workers AI > Use REST API in the Cloudflare dashboard.'),
		value: current,
		ignoreFocusOut: true,
		validateInput: (text) => isAccountId(text.trim())
			? undefined
			: vscode.l10n.t('The account ID has 32 characters: digits and letters from a to f.'),
	});
	return value?.trim();
}

/** Rechaza lo que no puede ser una key. Devolver un texto muestra el error e impide aceptar. */
function validateApiKey(value: string): string | undefined {
	const key = value.trim();
	if (key === '') {
		return vscode.l10n.t('Paste the key, or press Escape to cancel.');
	}
	// Solo caracteres visibles de ASCII, sin espacios: la key viaja en un encabezado HTTP.
	if (!/^[\x21-\x7e]+$/.test(key)) {
		return vscode.l10n.t('Invalid key: it contains spaces or unexpected characters.');
	}
	return undefined;
}
