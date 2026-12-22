// Página que ve el usuario en el navegador al terminar de iniciar sesión. Hace lo mismo que Inkfill en el editor:
// empieza una frase y la completa. No carga nada de fuera ni ejecuta código. No importa vscode.

/** La gota de Inkfill que se llena de tinta, en un cuadro de 128 por 128: silueta, dos olas y el cursor de texto. */
const DROP = 'M57 7Q64 0 71 7C88 24 116 48 116 76a52 52 0 0 1-104 0C12 48 40 24 57 7Z';
const BACK_WAVE = 'M0 40Q32 24 64 38T128 36V62H0Z';
const FRONT_WAVE = 'M0 44Q30 60 64 48T128 50V128H0Z';
const CURSOR = 'M46 62H82V71H69V103H82V112H46V103H59V71H46Z';

const INK = '#2338d8';
const SKY = '#2fa4e4';
const TURQUOISE = '#5fdccf';

/** La gota, con el color de la tinta y el del cursor. Cada franja acaba bajo la siguiente, para que no asome por el borde. */
function drop(ink: string, cursor: string): string {
	return `<clipPath id="drop"><path d="${DROP}"/></clipPath><g clip-path="url(#drop)"><path d="M0 0h128v46H0Z" fill="${TURQUOISE}"/><path d="${BACK_WAVE}" fill="${SKY}"/><path d="${FRONT_WAVE}" fill="${ink}"/></g><path d="${CURSOR}" fill="${cursor}"/>`;
}

const FAVICON = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">${drop(INK, '#fff')}</svg>`;

const STYLE = `
:root{color-scheme:dark}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;display:grid;align-items:center;overflow-x:hidden;background:${INK};color:#fff;font:18px/1.5 system-ui,sans-serif}
main{position:relative;padding:48px max(8vw,24px)}
.name{display:flex;align-items:center;gap:10px;margin:0 0 40px;font-weight:600}
.name svg{width:28px}
h1{margin:0 0 24px;font:600 clamp(32px,5.4vw,68px)/1.15 ui-monospace,"Cascadia Code",Consolas,Menlo,monospace;letter-spacing:-.03em}
.detail{max-width:34em;margin:0}
.big{position:absolute;top:50%;right:-44vh;height:104vh;overflow:visible;transform:translateY(-50%)}
.wrap{position:absolute;inset:0;overflow:hidden}
.caret{display:inline-block;width:.09em;height:1em;margin-left:.12em;vertical-align:-.14em;background:${TURQUOISE}}
.approved .end{color:transparent;background:linear-gradient(90deg,#fff 50%,#ffffff80 50%) 0 0/200% 100%;-webkit-background-clip:text;background-clip:text;animation:fill 1.1s .9s cubic-bezier(.5,0,.2,1) backwards}
.before{opacity:0}
.approved .before{animation:show .9s steps(1)}
.approved .after{animation:hide 2s steps(1),blink 1.1s 2s steps(1) infinite}
@keyframes fill{from{background-position:100% 0}}
@keyframes show{0%{opacity:1}}
@keyframes hide{0%{opacity:0}}
@keyframes blink{0%{opacity:1}50%{opacity:0}}
@media(max-width:700px){.big{right:-66vh}}
@media(prefers-reduced-motion:reduce){.approved *{animation:none!important}}
`;

export interface LoginPageText {
	/** Lo que ya está escrito cuando se abre la página. */
	start: string;
	/** Lo que se completa solo. */
	end: string;
	/** Qué hacer ahora. */
	detail: string;
}

export function loginPage(result: 'approved' | 'denied', text: LoginPageText): string {
	// Sin permiso no hay tinta: la gota grande queda vacía.
	const big = result === 'approved' ? drop('#3049f0', INK) : `<path d="${DROP}" fill="none" stroke="#4a61ff" stroke-width="1.5"/>`;
	return `<!doctype html>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<title>Inkfill</title>
<link rel="icon" href="data:image/svg+xml,${encodeURIComponent(FAVICON)}">
<style>${STYLE}</style>
<body class="${result}">
<div class="wrap" aria-hidden="true"><svg class="big" viewBox="0 0 128 128">${big}</svg></div>
<main>
<p class="name"><svg viewBox="10 2 108 128" aria-hidden="true">${drop('#fff', INK)}</svg>Inkfill</p>
<h1>${escapeHtml(text.start)}<span class="caret before"></span><br><span class="end">${escapeHtml(text.end)}</span><span class="caret after"></span></h1>
<p class="detail">${escapeHtml(text.detail)}</p>
</main>
`;
}

function escapeHtml(text: string): string {
	return text.replace(/[&<>]/g, (char) => `&#${char.charCodeAt(0)};`);
}
