// Envoltorio para pruebas manuales: hace que la próxima petición falle con un error dado, sin usar
// la red. La extensión lo usa solo en la ventana de desarrollo (F5), por ejemplo para simular la
// cuota agotada.

import type { Backend, Completion, CompletionRequest } from './types';

export class SimulatedFailureBackend implements Backend {
	readonly id: string;
	readonly kind: 'local' | 'cloud';
	private readonly inner: Backend;
	private pending: Error | undefined;

	constructor(inner: Backend) {
		this.inner = inner;
		this.id = inner.id;
		this.kind = inner.kind;
	}

	/** La próxima petición fallará con este error, sin llegar al backend real. */
	failNext(err: Error): void {
		this.pending = err;
	}

	isAvailable(signal: AbortSignal): Promise<boolean> {
		return this.inner.isAvailable(signal);
	}

	async complete(req: CompletionRequest, signal: AbortSignal): Promise<Completion> {
		const err = this.pending;
		if (err !== undefined) {
			this.pending = undefined;
			throw err;
		}
		return this.inner.complete(req, signal);
	}
}
