// Asistente del modo Local: comprueba Ollama y el modelo, y ofrece instalar o descargar lo que falte.
// Nada se instala ni se descarga sin que el usuario lo confirme: el comando de instalación queda escrito
// en la terminal, y es él quien pulsa Enter.

import * as vscode from 'vscode';
import { OllamaError } from '../backends/ollama';
import type { OllamaBackend } from '../backends/ollama';
import type { LocalModel } from '../setup/hardware';
import type { CustomProblem, LocalModelManager } from '../setup/localModel';
import { describeProgress, installStep, isOllamaInstalled, startCommand } from '../setup/ollamaInstall';
import { describeForLog } from './log';
import {
	getEndpoint, getQuality, isEnabled, selectModel, setEnabled, setLocalModel, setQuality, useDefaultEndpoint, useRecommended,
} from './menu';
import type { Privacy } from './privacy';

/** Clave en globalState: el usuario no quiere ver el aviso al arrancar. */
const DISMISSED_KEY = 'setup.dismissed';
/** Prefijo en globalState: el usuario aceptó la licencia de un modelo. */
const LICENSE_KEY = 'setup.license.';
/** Tiempo máximo para saber si Ollama está en marcha. */
const CHECK_TIMEOUT_MS = 3000;

export interface SetupOptions {
	ollama: Pick<OllamaBackend, 'isAvailable' | 'pull'>;
	localModel: LocalModelManager;
	privacy: Privacy;
	globalState: vscode.Memento;
	/** Las sugerencias de este proyecto salen de Local: por el modo o por "solo local". */
	usesLocal: () => boolean;
	/** Pasa a modo Nube, con su aviso de privacidad. */
	useCloud: () => Promise<void>;
	/** Se aborta cuando la extensión se cierra. */
	lifetime: AbortSignal;
	log: vscode.LogOutputChannel;
}

/** Botón de un mensaje y lo que hace al elegirlo. */
interface Action extends vscode.MessageItem {
	run: () => unknown;
}

export class SetupAssistant {
	private readonly options: SetupOptions;
	/** Descarga en curso: solo hay una a la vez. */
	private downloading: LocalModel | undefined;

	constructor(options: SetupOptions) {
		this.options = options;
	}

	/** Al arrancar: solo avisa si se usa Local y falta algo, y nunca si el usuario pidió no verlo más. */
	async offerAtStartup(): Promise<void> {
		if (isEnabled() && this.options.usesLocal() && !this.options.globalState.get<boolean>(DISMISSED_KEY, false)) {
			await this.check(true);
		}
	}

	/** Desde el menú o la paleta: comprueba todo y dice también si no falta nada. */
	async run(): Promise<void> {
		if (!isEnabled()) {
			// Con Inkfill desactivado no se carga ningún modelo, así que no se podría comprobar.
			await ask(vscode.l10n.t('Inkfill is off. Turn it on to set up Local.'), [{
				title: vscode.l10n.t('Turn On'),
				run: async () => {
					await setEnabled(true, this.options.log);
					await this.check(false);
				},
			}]);
			return;
		}
		await this.check(false);
	}

	/**
	 * Comprueba la dirección de Ollama. Si no es válida, o es la de otro equipo sin confirmar, ofrece arreglarlo y
	 * devuelve false. Hasta entonces no se le envía nada.
	 */
	async checkEndpoint(): Promise<boolean> {
		const endpoint = getEndpoint();
		if (endpoint === undefined) {
			await ask(vscode.l10n.t(
				'Inkfill: the Ollama address in your settings is not valid. It must look like http://192.168.1.20:11434, without a user or password.',
			), [
				{
					title: vscode.l10n.t('Open Settings'),
					run: () => vscode.commands.executeCommand('workbench.action.openSettings', 'inkfill.local.endpoint'),
				},
				this.defaultEndpointAction(),
			]);
			return false;
		}
		if (this.options.privacy.allowsEndpoint(endpoint)) {
			return true;
		}
		await ask(vscode.l10n.t(
			'Inkfill: Ollama is set to {0}, another computer. Nothing is sent there until you review it.', endpoint.url,
		), [
			{ title: vscode.l10n.t('Review'), run: () => this.reviewEndpoint() },
			this.defaultEndpointAction(),
		]);
		return false;
	}

	/** Muestra el aviso de la dirección que haya ahora en el ajuste, que pudo cambiar, y sigue con la comprobación. */
	private async reviewEndpoint(): Promise<void> {
		const endpoint = getEndpoint();
		if (endpoint !== undefined && await this.options.privacy.ensureEndpoint(endpoint)) {
			await this.check(false);
		}
	}

	private defaultEndpointAction(): Action {
		return { title: vscode.l10n.t('Use Default Address'), run: () => useDefaultEndpoint() };
	}

	/** Ofrece descargar el modelo de Calidad, que se usa en cuanto esté listo. */
	async offerQuality(model: LocalModel): Promise<void> {
		const actions = [this.downloadAction(model)];
		if (getQuality() === 'quality') {
			// El ajuste pide Calidad: volver a Rápido evita que el aviso salga en cada arranque.
			actions.push({ title: vscode.l10n.t('Keep Fast'), run: () => setQuality('fast') });
		}
		await ask(vscode.l10n.t(
			'Inkfill: the Quality model ({0}) is not downloaded. Ollama can download it now: {1}. Your code is not sent.',
			model.label,
			model.download,
		), actions);
	}

	/** El modelo elegido a mano no se puede usar: dice por qué y propone otro. Mientras tanto se usa el recomendado. */
	async offerCustom(model: LocalModel, problem: CustomProblem): Promise<void> {
		const { localModel, log } = this.options;
		const actions: Action[] = [
			{ title: vscode.l10n.t('Choose Another'), run: () => selectModel(localModel, this, log) },
			{ title: vscode.l10n.t('Use Recommended'), run: () => setLocalModel('') },
		];
		switch (problem) {
			case 'missing':
				await ask(vscode.l10n.t(
					'Inkfill: Ollama does not have the model {0}, so the recommended one is used. To download it: ollama pull {0}',
					model.name,
				), actions);
				break;
			case 'cannot-fill':
				await ask(vscode.l10n.t(
					'Inkfill: the model {0} cannot fill in code at the cursor, so the recommended one is used.', model.name,
				), actions);
				break;
			case 'license':
				await ask(vscode.l10n.t(
					'Inkfill: the model {0} has a license you need to review first. Until then, the recommended one is used.',
					model.name,
				), [this.reviewAction(model), ...actions]);
				break;
		}
	}

	/** El modelo no tiene límites de uso o el usuario ya aceptó su licencia. */
	hasLicense({ restrictedLicense, name }: LocalModel): boolean {
		return restrictedLicense === undefined || this.options.globalState.get<boolean>(LICENSE_KEY + name, false);
	}

	/** El ajuste pide un modelo cuya licencia no se ha aceptado: propone leerla o seguir con el rápido. */
	async offerLicense(model: LocalModel): Promise<void> {
		await ask(vscode.l10n.t('Inkfill: the Quality model ({0}) has a license you need to review first.', model.label), [
			this.reviewAction(model),
			{ title: vscode.l10n.t('Keep Fast'), run: () => setQuality('fast') },
		]);
	}

	private reviewAction(model: LocalModel): Action {
		return {
			title: vscode.l10n.t('Review'),
			run: async () => {
				if (await this.acceptLicense(model)) {
					await this.options.localModel.refresh();
				}
			},
		};
	}

	/**
	 * Si la licencia de un modelo limita su uso, lo explica y pide confirmarlo una vez. Devuelve true si se puede
	 * usar. Los modelos sin límite no muestran nada.
	 */
	async acceptLicense(model: LocalModel): Promise<boolean> {
		const { globalState, log } = this.options;
		const { restrictedLicense: license, name, label } = model;
		if (license === undefined || this.hasLicense(model)) {
			return true;
		}
		const accept: vscode.MessageItem = { title: vscode.l10n.t('I understand, use it') };
		const keep: vscode.MessageItem = { title: vscode.l10n.t("Don't Use It"), isCloseAffordance: true };
		const choice = await vscode.window.showWarningMessage(
			vscode.l10n.t('The {0} model is only for research or evaluation', label),
			{
				modal: true,
				detail: [
					vscode.l10n.t(
						'Its license ({0}) does not cover other uses. Commercial use needs a separate license from Alibaba Cloud.',
						license.name,
					),
					vscode.l10n.t('The recommended Fast model does not have this limit (Apache 2.0).'),
					vscode.l10n.t('Read the license at {0}', license.url),
				].join('\n\n'),
			},
			accept,
			keep,
		);
		if (choice !== accept) {
			log.info(`${name}: license notice declined`);
			return false;
		}
		await globalState.update(LICENSE_KEY + name, true);
		log.info(`${name}: license notice accepted`);
		return true;
	}

	private async check(startup: boolean): Promise<void> {
		const { ollama, localModel, lifetime } = this.options;
		if (!(await this.checkEndpoint())) {
			return;
		}
		if (!(await ollama.isAvailable(AbortSignal.any([lifetime, AbortSignal.timeout(CHECK_TIMEOUT_MS)])))) {
			await this.offerOllama(startup);
			return;
		}
		const custom = await localModel.checkCustom();
		if (custom !== undefined && custom.problem === undefined) {
			// Con un modelo elegido a mano que sirve, no hace falta descargar los recomendados.
			if (!startup) {
				await localModel.refresh(true);
				this.reportReady();
			}
			return;
		}
		const { fast, quality } = localModel.recommendation;
		const wantsQuality = quality !== undefined && getQuality() === 'quality';
		const qualityMissing = wantsQuality && await localModel.isMissing(quality);
		// El rápido hace falta salvo que se use el de Calidad y ya esté descargado.
		if ((!wantsQuality || qualityMissing) && await localModel.isMissing(fast)) {
			await ask(vscode.l10n.t(
				'Inkfill: local suggestions need the model {0}. Ollama can download it now: {1}. Your code is not sent.',
				fast.name,
				fast.download,
			), [this.downloadAction(fast), ...this.otherActions(startup)]);
			return;
		}
		if (startup) {
			return;
		}
		// Carga el modelo antes de decir que está listo, por si Ollama se reinició. Si el elegido no se puede
		// usar (falta descargarlo o aceptar su licencia), el aviso sale de aquí.
		await localModel.refresh(true);
		if (custom !== undefined || qualityMissing || (wantsQuality && !this.hasLicense(quality))) {
			return;
		}
		this.reportReady();
	}

	private reportReady(): void {
		const { localModel } = this.options;
		const { name } = localModel.active;
		vscode.window.showInformationMessage(localModel.isReady
			? vscode.l10n.t('Inkfill: Local is ready. Ollama is running and has the model {0}.', name)
			: vscode.l10n.t('Inkfill: Ollama has the model {0} but cannot load it. Details in the Output panel (Inkfill).', name));
	}

	/** Ollama no responde: ofrece instalarlo o, si ya está instalado, arrancarlo. */
	private async offerOllama(startup: boolean): Promise<void> {
		const endpoint = getEndpoint();
		if (endpoint !== undefined && (endpoint.remote || !endpoint.url.endsWith(':11434'))) {
			// En otro equipo o en otro puerto, instalar o arrancar Ollama aquí no lo arreglaría.
			await ask(
				endpoint.remote
					? vscode.l10n.t(
						'Inkfill: Ollama at {0} is not responding. Check that it is running there and accepts connections from other computers.',
						endpoint.url,
					)
					: vscode.l10n.t('Inkfill: Ollama at {0} is not responding.', endpoint.url),
				[
					{ title: vscode.l10n.t('Try Again'), run: () => this.run() },
					this.defaultEndpointAction(),
					...this.otherActions(startup),
				],
			);
			return;
		}
		const { platform, env } = process;
		if (!(await isOllamaInstalled(platform, env))) {
			await ask(
				vscode.l10n.t('Inkfill: local suggestions need Ollama, a free program that runs the model on this computer.'),
				[{ title: vscode.l10n.t('Install Ollama'), run: () => this.install() }, ...this.otherActions(startup)],
			);
			return;
		}
		const command = await startCommand(platform);
		await ask(
			command === undefined
				? vscode.l10n.t('Inkfill: Ollama is installed but not running. Open the Ollama app and choose Try Again.')
				: vscode.l10n.t('Inkfill: Ollama is installed but not running.'),
			[
				command === undefined
					? { title: vscode.l10n.t('Try Again'), run: () => this.run() }
					: { title: vscode.l10n.t('Start Ollama'), run: () => this.runInTerminal(command) },
				...this.otherActions(startup),
			],
		);
	}

	private async install(): Promise<void> {
		const step = installStep(process.platform);
		if (step.kind === 'terminal') {
			await this.runInTerminal(step.command);
			return;
		}
		await vscode.env.openExternal(vscode.Uri.parse(step.url));
		await this.waitForUser(vscode.l10n.t('Inkfill: install Ollama from the page that just opened, then choose Continue.'));
	}

	/** Abre la terminal con el comando escrito, sin ejecutarlo: lo revisa y lo lanza el usuario. */
	private async runInTerminal(command: string): Promise<void> {
		const terminal = vscode.window.createTerminal({ name: 'Ollama' });
		terminal.show();
		terminal.sendText(command, false);
		await this.waitForUser(
			vscode.l10n.t('Inkfill: press Enter in the terminal to run the command. When it finishes, choose Continue.'),
		);
	}

	/** Cuando el usuario termina su parte, vuelve a comprobar todo. */
	private async waitForUser(message: string): Promise<void> {
		await ask(message, [{ title: vscode.l10n.t('Continue'), run: () => this.run() }]);
	}

	private downloadAction(model: LocalModel): Action {
		return { title: vscode.l10n.t('Download ({0})', model.download), run: () => this.download(model) };
	}

	/** Salidas para quien no quiere preparar Local ahora. */
	private otherActions(startup: boolean): Action[] {
		const actions: Action[] = [];
		if (this.options.usesLocal()) {
			actions.push({ title: vscode.l10n.t('Use Cloud'), run: () => this.options.useCloud() });
		}
		if (startup) {
			actions.push({
				title: vscode.l10n.t("Don't Show Again"),
				run: () => this.options.globalState.update(DISMISSED_KEY, true),
			});
		}
		return actions;
	}

	/** Descarga un modelo con progreso y opción de cancelar, y empieza a usarlo. */
	private async download(model: LocalModel): Promise<void> {
		const { localModel, log } = this.options;
		if (this.downloading !== undefined) {
			vscode.window.showInformationMessage(
				vscode.l10n.t('Inkfill: {0} is still downloading. Wait for it to finish.', this.downloading.name),
			);
			return;
		}
		if (!(await this.acceptLicense(model))) {
			return;
		}
		this.downloading = model;
		log.info(`Downloading ${model.name} (${model.download})`);
		try {
			if (!(await this.pullWithProgress(model))) {
				log.info('Download cancelled');
				vscode.window.showInformationMessage(
					vscode.l10n.t('Inkfill: download cancelled. Next time, it continues from where it stopped.'),
				);
				return;
			}
		} catch (err) {
			if (this.options.lifetime.aborted) {
				return;
			}
			log.error(`Download failed: ${describeForLog(err)}`);
			const reason = err instanceof OllamaError ? err.message : vscode.l10n.t('unexpected error');
			void ask(
				vscode.l10n.t('Inkfill: the download failed ({0}).', reason),
				[{ title: vscode.l10n.t('Try Again'), run: () => this.download(model) }],
			);
			return;
		} finally {
			this.downloading = undefined;
		}
		log.info(`Downloaded ${model.name}`);
		if (model.name === localModel.recommendation.quality?.name) {
			await useRecommended('quality');
		}
		await localModel.refresh();
	}

	/** Pide la descarga a Ollama y muestra el avance. Devuelve false si el usuario la cancela. */
	private async pullWithProgress(model: LocalModel): Promise<boolean> {
		const { ollama, lifetime } = this.options;
		return vscode.window.withProgress({
			location: vscode.ProgressLocation.Notification,
			title: vscode.l10n.t('Inkfill: downloading {0}', model.name),
			cancellable: true,
		}, async (progress, token) => {
			const controller = new AbortController();
			const subscription = token.onCancellationRequested(() => controller.abort());
			let shown = -1;
			try {
				await ollama.pull(model.name, (step) => {
					const { percent, amount } = describeProgress(step);
					// Ollama informa muchas veces por segundo: solo se muestra cuando sube el porcentaje.
					if (percent <= shown) {
						return;
					}
					progress.report({
						increment: percent - Math.max(shown, 0),
						message: percent === 100 ? vscode.l10n.t('checking the files…') : `${percent}% (${amount})`,
					});
					shown = percent;
				}, AbortSignal.any([lifetime, controller.signal]));
				return true;
			} catch (err) {
				if (controller.signal.aborted) {
					return false;
				}
				throw err;
			} finally {
				subscription.dispose();
			}
		});
	}
}

/** Muestra un mensaje con botones y ejecuta el elegido. Cerrarlo no hace nada. */
async function ask(message: string, actions: Action[]): Promise<void> {
	const picked = await vscode.window.showInformationMessage(message, ...actions);
	await picked?.run();
}
