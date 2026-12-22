// Credenciales de los proveedores de nube: se piden en un campo, o en OpenRouter iniciando sesión en el navegador,
// y se guardan solo en SecretStorage, el almacén cifrado de VS Code. Nunca van a los ajustes, los registros ni el código.

import * as vscode from 'vscode';
import { isAccountId } from '../backends/cloudflare';
import { LoginError, loginWithOpenRouter, SPENDING_LIMIT_USD } from '../backends/openrouterLogin';
import { PROVIDERS } from '../backends/providers';
import type { ProviderId } from '../backends/providers';
import { describeForLog } from './log';
import { loginPage } from './loginPage';

/** Nombres con los que se guardan en SecretStorage; cada extensión tiene su propio espacio. */
const KEY_IDS: Readonly<Record<ProviderId, string>> = {
	cloudflare: 'cloudflare.apiKey',
	gemini: 'gemini.apiKey',
	openrouter: 'openrouter.apiKey',
};
/** El ID de cuenta de Cloudflare no es secreto, pero identifica la cuenta: tampoco va a los ajustes. */
const ACCOUNT_ID = 'cloudflare.accountId';
const PROVIDER_IDS = Object.keys(KEY_IDS) as ProviderId[];

export class ApiKeyStore {
	private readonly secrets: vscode.SecretStorage;
	private readonly log: vscode.LogOutputChannel;
	/** Se aborta cuando la extensión se cierra. */
	private readonly lifetime: AbortSignal;
	/** Inicio de sesión en curso: uno nuevo lo cancela. */
	private login: AbortController | undefined;
	/** El almacén falló la última vez: así se registra una vez y no en cada sugerencia. */
	private unreadable = false;

	constructor(secrets: vscode.SecretStorage, log: vscode.LogOutputChannel, lifetime: AbortSignal) {
		this.secrets = secrets;
		this.log = log;
		this.lifetime = lifetime;
	}

	/** La key guardada de un proveedor; undefined si no hay. */
	async get(provider: ProviderId): Promise<string | undefined> {
		return this.secrets.get(KEY_IDS[provider]);
	}

	/** El ID de cuenta de Cloudflare; undefined si no hay. */
	async getAccountId(): Promise<string | undefined> {
		return this.secrets.get(ACCOUNT_ID);
	}

	/**
	 * Están todas las credenciales del proveedor. Cloudflare necesita la key y el ID de cuenta. Si el almacén no se
	 * puede leer, es como si no estuvieran: Local no las necesita y sigue funcionando.
	 */
	async has(provider: ProviderId): Promise<boolean> {
		try {
			const saved = await Promise.all([this.get(provider), provider === 'cloudflare' ? this.getAccountId() : '']);
			this.unreadable = false;
			return !saved.includes(undefined);
		} catch (err) {
			if (!this.unreadable) {
				this.unreadable = true;
				this.log.error(`Cannot read the API key: ${describeForLog(err)}`);
			}
			return false;
		}
	}

	/** Avisa cuando una credencial de un proveedor se guarda o se borra, también desde otra ventana. */
	onDidChange(listener: (provider: ProviderId) => void): vscode.Disposable {
		return this.secrets.onDidChange(({ key }) => {
			const provider = key === ACCOUNT_ID ? 'cloudflare' : PROVIDER_IDS.find((id) => KEY_IDS[id] === key);
			if (provider !== undefined) {
				listener(provider);
			}
		});
	}

	/** Pide las credenciales de un proveedor y las guarda. Devuelve false si el usuario cancela o si no se consiguen. */
	async prompt(provider: ProviderId): Promise<boolean> {
		if (provider !== 'openrouter') {
			return this.paste(provider);
		}
		const signIn: vscode.QuickPickItem = {
			label: `$(sign-in) ${vscode.l10n.t('Sign in with your browser')}`,
			detail: vscode.l10n.t(
				'OpenRouter creates a key for Inkfill. It suggests a spending limit of USD {0}, which you can change there.',
				SPENDING_LIMIT_USD,
			),
		};
		const paste: vscode.QuickPickItem = {
			label: `$(key) ${vscode.l10n.t('Paste an API key')}`,
			detail: vscode.l10n.t('If you already have one.'),
		};
		const picked = await vscode.window.showQuickPick([signIn, paste], {
			title: vscode.l10n.t('Inkfill: Connect to OpenRouter'),
			ignoreFocusOut: true,
		});
		if (picked === undefined) {
			return false;
		}
		return picked === signIn ? this.signIn() : this.paste(provider);
	}

	/** Consigue una key de OpenRouter con el navegador. Si falla, ofrece repetirlo o pegarla. */
	private async signIn(): Promise<boolean> {
		this.login?.abort();
		const login = new AbortController();
		this.login = login;
		const signal = AbortSignal.any([this.lifetime, login.signal]);
		try {
			const key = await vscode.window.withProgress({
				location: vscode.ProgressLocation.Notification,
				title: vscode.l10n.t('Inkfill: approve the access to OpenRouter in your browser…'),
				cancellable: true,
			}, async (_progress, token) => {
				const subscription = token.onCancellationRequested(() => login.abort());
				try {
					return await loginWithOpenRouter({
						openBrowser: (url) => vscode.env.openExternal(vscode.Uri.parse(url)),
						externalUrl: async (url) => (await vscode.env.asExternalUri(vscode.Uri.parse(url))).toString(true),
						pages: {
							approved: loginPage('approved', {
								start: vscode.l10n.t('Approved.'),
								end: vscode.l10n.t('Back to your code.'),
								detail: vscode.l10n.t('VS Code is finishing the connection. You can close this tab.'),
							}),
							denied: loginPage('denied', {
								start: vscode.l10n.t('Not approved.'),
								end: vscode.l10n.t('Nothing has changed.'),
								detail: vscode.l10n.t('To try again or paste an API key, go back to VS Code. You can close this tab.'),
							}),
						},
						signal,
					});
				} finally {
					subscription.dispose();
				}
			});
			await this.secrets.store(KEY_IDS.openrouter, key);
		} catch (err) {
			if (signal.aborted) {
				this.log.info('OpenRouter sign-in cancelled');
				return false;
			}
			this.log.error(`OpenRouter sign-in failed: ${describeForLog(err)}`);
			const again = vscode.l10n.t('Try Again');
			const paste = vscode.l10n.t('Paste an API Key');
			const choice = await vscode.window.showWarningMessage(describeLoginError(err), again, paste);
			if (choice === undefined) {
				return false;
			}
			return choice === again ? this.signIn() : this.paste('openrouter');
		}
		this.log.info('OpenRouter sign-in completed: API key saved');
		vscode.window.showInformationMessage(vscode.l10n.t('Inkfill: connected to OpenRouter.'));
		return true;
	}

	/** Pide las credenciales en un campo de texto y las guarda. Devuelve false si el usuario cancela. */
	private async paste(provider: ProviderId): Promise<boolean> {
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

/** Por qué no se pudo iniciar sesión. */
function describeLoginError(err: unknown): string {
	switch (err instanceof LoginError ? err.kind : undefined) {
		case 'browser':
			return vscode.l10n.t('Inkfill: the browser was not opened, so you are not signed in to OpenRouter.');
		case 'timeout':
			return vscode.l10n.t('Inkfill: the OpenRouter sign-in expired because it was not approved in time.');
		case 'denied':
			return vscode.l10n.t('Inkfill: the access to OpenRouter was not approved.');
		case 'unreachable':
			return vscode.l10n.t("Inkfill: can't reach OpenRouter to finish signing in. Check your internet connection.");
		default:
			return vscode.l10n.t('Inkfill: could not sign in to OpenRouter. Details in the Output panel (Inkfill).');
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
