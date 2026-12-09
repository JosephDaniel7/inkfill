// Key de OpenRouter: se pide en un campo de contraseña y se guarda solo en SecretStorage,
// el almacén cifrado de VS Code. Nunca va a los ajustes, los registros ni el código.

import * as vscode from 'vscode';

/** Nombre con el que se guarda la key en SecretStorage; cada extensión tiene su propio espacio. */
const SECRET_ID = 'openrouter.apiKey';

export class ApiKeyStore {
	private readonly secrets: vscode.SecretStorage;
	private readonly log: vscode.LogOutputChannel;

	constructor(secrets: vscode.SecretStorage, log: vscode.LogOutputChannel) {
		this.secrets = secrets;
		this.log = log;
	}

	/** La key guardada; undefined si no hay. */
	async get(): Promise<string | undefined> {
		return this.secrets.get(SECRET_ID);
	}

	/** Avisa cuando la key se guarda o se borra, también desde otra ventana. */
	onDidChange(listener: () => void): vscode.Disposable {
		return this.secrets.onDidChange((event) => {
			if (event.key === SECRET_ID) {
				listener();
			}
		});
	}

	/** Pide la key en un campo de contraseña y la guarda. Devuelve false si el usuario cancela. */
	async prompt(): Promise<boolean> {
		const value = await vscode.window.showInputBox({
			title: vscode.l10n.t('OpenRouter API Key'),
			prompt: vscode.l10n.t('Paste your key. VS Code stores it encrypted, and Inkfill only sends it to OpenRouter.'),
			password: true,
			// No se cierra si el usuario pasa al navegador para copiar la key.
			ignoreFocusOut: true,
			validateInput: validateApiKey,
		});
		if (value === undefined) {
			return false;
		}
		await this.secrets.store(SECRET_ID, value.trim());
		// Se registra el cambio, nunca la key.
		this.log.info('OpenRouter API key saved');
		vscode.window.showInformationMessage(vscode.l10n.t('Inkfill: OpenRouter API key saved.'));
		return true;
	}

	/** Borra la key guardada. */
	async remove(): Promise<void> {
		await this.secrets.delete(SECRET_ID);
		this.log.info('OpenRouter API key removed');
		vscode.window.showInformationMessage(vscode.l10n.t('Inkfill: OpenRouter API key removed.'));
	}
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
