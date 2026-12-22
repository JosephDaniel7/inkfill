// Íconos propios para la barra de estado y el menú: una gota para Local y una nube para Nube. Mientras se espera, se
// llenan de tinta: VS Code no hace girar los íconos de una extensión, así que la animación cambia de dibujo.
// Los dibujos están en media/inkfill-icons.woff y se declaran en package.json. No importa vscode.

/** Pasos de la animación, de vacío a lleno. */
export const LOADING_STEPS = 6;

export const LOCAL_ICON = '$(inkfill-local)';
export const CLOUD_ICON = '$(inkfill-cloud)';
/** Avisos y errores. */
export const LOCAL_ALERT_ICON = '$(inkfill-local-alert)';
export const CLOUD_ALERT_ICON = '$(inkfill-cloud-alert)';

/** Ícono de un paso de la animación. */
export function loadingIcon(cloud: boolean, step: number): string {
	return `$(inkfill-${cloud ? 'cloud' : 'local'}-${step % LOADING_STEPS})`;
}
