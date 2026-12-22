// Catálogo de proveedores de nube: los nombres que ve el usuario y dónde se crea la key de cada uno.
// Cada petición va a un solo proveedor. No importa vscode.

export type ProviderId = 'cloudflare' | 'gemini' | 'openrouter';

export interface Provider {
	/** Nombre visible; es una marca, así que no se traduce. */
	name: string;
	/** Página donde el usuario crea su key. */
	keyUrl: string;
	/** Página donde ve lo que ha gastado o su límite. */
	usageUrl: string;
}

export const PROVIDERS: Readonly<Record<ProviderId, Provider>> = {
	cloudflare: {
		name: 'Cloudflare',
		keyUrl: 'https://dash.cloudflare.com/?to=/:account/ai/workers-ai',
		usageUrl: 'https://dash.cloudflare.com/?to=/:account/ai/workers-ai',
	},
	gemini: {
		name: 'Google Gemini',
		keyUrl: 'https://aistudio.google.com/api-keys',
		usageUrl: 'https://aistudio.google.com/rate-limit',
	},
	openrouter: {
		name: 'OpenRouter',
		keyUrl: 'https://openrouter.ai/settings/keys',
		usageUrl: 'https://openrouter.ai/activity',
	},
};

/** El que no guarda el código ni entrena con él. */
export const DEFAULT_PROVIDER: ProviderId = 'cloudflare';

/** Proveedor a partir de un ajuste, que puede traer cualquier valor; si no es válido, el de por defecto. */
export function cleanProvider(value: unknown): ProviderId {
	return typeof value === 'string' && Object.hasOwn(PROVIDERS, value) ? (value as ProviderId) : DEFAULT_PROVIDER;
}
