# Inkfill

Extensión de VS Code para autocompletar código con IA (inteligencia artificial): local primero, con Ollama, y nube opcional.

> **Estado:** en desarrollo. Funcionan el modo local, con sugerencias automáticas, y el modo nube, solo con atajo. Todavía no está publicada en el Marketplace.

## Qué hace hoy

- **Sugerencias locales automáticas:** al dejar de escribir aparece una sugerencia en gris; Tab la acepta. También puedes pedirla con `Alt+\`. La genera un modelo que corre en tu propio equipo con [Ollama](https://ollama.com): tu código no sale de él.
- **Asistente:** comprueba Ollama y el modelo, y ofrece instalar o descargar lo que falte. No hace nada sin que lo confirmes.
- **Modelo según tu equipo:** Inkfill elige uno por la memoria y la tarjeta gráfica. En algunos equipos puedes cambiar a Calidad, un modelo más grande y más lento, o elegir otro que ya tengas en Ollama.
- **Contexto de otros archivos:** el modelo local también ve fragmentos de tus otras pestañas del mismo proyecto, para usar las funciones que ya tienes en vez de inventarlas.
- **Modo nube opcional:** pide las sugerencias a un proveedor gratuito que tú eliges: Cloudflare, Google Gemini u OpenRouter. Viene apagado y solo se usa si lo activas y aceptas su aviso de privacidad. En este modo no hay sugerencias automáticas: tu código se envía cuando pulsas `Alt+\`. VS Code también puede volver a pedir una sugerencia si pasas el ratón por encima de la que ya se ve o la cambias con `Alt+]`.
- **Barra de estado:** indica el modo (local o nube), si el modelo está cargando, listo o con error, y cuánto tardó la última sugerencia. Un clic abre el menú.
- **Precarga:** al abrir VS Code, el modelo se carga en memoria para que la primera sugerencia sea rápida.

## Requisitos

[Ollama](https://ollama.com) en marcha y un modelo descargado. Si falta algo, Inkfill lo dice al arrancar y ofrece prepararlo:

- **Sin Ollama:** en Linux y WSL (Linux dentro de Windows) abre la terminal con el comando oficial de instalación ya escrito, y tú pulsas Enter. En Windows y macOS abre la página de descarga.
- **Sin el modelo:** lo descarga Ollama, con el avance a la vista y la opción de cancelar.

Si tu Ollama usa otro puerto o corre en otro equipo, escribe su dirección en `inkfill.local.endpoint`.

Puedes repetir la comprobación con "Set up Local" en el menú. Si prefieres hacerlo a mano, usa `ollama pull` con el modelo que te corresponda.

## Modelos locales

| Tu equipo | Rápido (por defecto) | Calidad |
|---|---|---|
| Menos de 8 GB de RAM, sin tarjeta NVIDIA | `qwen2.5-coder:0.5b-base` (531 MB) | — |
| 8 GB de RAM o más, sin tarjeta NVIDIA | `qwen2.5-coder:1.5b-base` (986 MB) | — |
| NVIDIA de 4 GB | `qwen2.5-coder:1.5b-base-q8_0` (1,6 GB) | — |
| NVIDIA de 6 GB | `qwen2.5-coder:1.5b-base-q8_0` (1,6 GB) | `qwen2.5-coder:3b-base-q8_0` (3,3 GB) |
| NVIDIA de 8 GB o más | `qwen2.5-coder:1.5b-base-q8_0` (1,6 GB) | `qwen2.5-coder:7b-base-q4_K_M` (4,7 GB) |
| Mac con Apple Silicon | `qwen2.5-coder:1.5b-base-q8_0` (1,6 GB) | Con 16 GB o más, `qwen2.5-coder:7b-base-q4_K_M` (4,7 GB) |

- **Otro modelo:** en el menú, "Local model" muestra también los que tengas en Ollama y sepan rellenar huecos (FIM, *Fill-In-the-Middle*). Si el que eliges no se puede usar, Inkfill avisa y sigue con el recomendado. Revisa su licencia: Inkfill solo avisa de la del Qwen2.5 de 3B.
- **Licencia del 3B:** la Qwen Research License solo permite usarlo para investigación o evaluación; el uso comercial necesita permiso de Alibaba Cloud. Inkfill lo avisa antes de usarlo. Los demás modelos de la tabla tienen licencia Apache 2.0, sin ese límite.
- **Velocidad:** en una laptop con una RTX 3060 de 6 GB, la mitad de las sugerencias tardó menos de 0,4 s con el Rápido y menos de 0,8 s con el 3B. En una prueba corta escribiendo código, el 3B subió a 1,2 s. A eso se suma la espera de 0,25 s al dejar de escribir.
- **Con otras pestañas como contexto:** en 70 líneas de este proyecto que usan algo definido en otro archivo, el Rápido acertó 39, frente a 31 sin contexto. En líneas cualesquiera no hubo una diferencia clara. A cambio, la primera sugerencia al llegar a otra parte del código tardó unos 0,4 s más; al seguir escribiendo, lo mismo.
- **Sin probar:** solo hemos usado Inkfill en ese equipo, con WSL. Las demás filas salen del tamaño de cada modelo.

## Modo nube (opcional)

Viene apagado. Eliges un proveedor y usas tu propia key; solo ese proveedor recibe tu código.

| Proveedor | Qué hace con tu código | Cuota gratuita (diciembre de 2026) | Velocidad en nuestras pruebas |
|---|---|---|---|
| **Cloudflare** (por defecto) | Según Cloudflare, no lo guarda ni entrena con él, salvo motivos legales o de seguridad | 10.000 "neuronas" al día (su unidad de consumo): calculamos entre 380 y 1.500 sugerencias, según el tamaño del archivo | De 1 a 3 segundos |
| **Google Gemini** | Con la cuota gratuita, Google lo usa para mejorar sus productos, y pueden leerlo personas. **No lo uses con código confidencial** | Depende de tu proyecto: la ves en [AI Studio](https://aistudio.google.com/rate-limit) | De 1 a 4 segundos |
| **OpenRouter** | Lo pasa al proveedor del modelo, que puede guardarlo | 50 solicitudes al día y 20 por minuto, sin créditos comprados | Los modelos gratuitos suelen estar saturados |

### Cómo activarlo

1. Consigue la key de tu proveedor:
   - **Cloudflare:** en [Workers AI](https://dash.cloudflare.com/?to=/:account/ai/workers-ai), elige "Use REST API" y luego "Create a Workers AI API Token". Copia el token y el ID de cuenta (Account ID): necesitas los dos.
   - **Google Gemini:** créala en [AI Studio](https://aistudio.google.com/api-keys).
   - **OpenRouter:** no hace falta copiar nada. En el paso 3, elige "Sign in with your browser" y aprueba el acceso: OpenRouter crea una key para Inkfill y propone un límite de gasto de USD 1, que puedes cambiar. Si prefieres pegarla, créala en [su página de keys](https://openrouter.ai/settings/keys).
2. Haz clic en Inkfill en la barra de estado. Si no vas a usar Cloudflare, elige tu proveedor en "Cloud provider".
3. Elige "Switch to Cloud", lee y acepta el aviso de privacidad, y pega la key o inicia sesión. La key se guarda en el almacenamiento seguro de VS Code.

Para volver, elige "Switch to Local" en el mismo menú.

### Si la nube falla

Si el proveedor falla o tarda más de 5 segundos, responde el modelo local y la barra muestra un aviso. Inkfill nunca prueba con otro proveedor, y si falla el modelo local, tu código no va a la nube.

Si no responde dos veces seguidas, Inkfill deja de intentarlo durante un minuto para no hacerte esperar. Al llegar a un límite, ese proveedor queda en pausa un minuto o hasta la hora que indique. En Cloudflare, la pausa es de 15 segundos si está saturado, o hasta la medianoche UTC (hora universal) si agotaste la cuota del día.

### Cuota

En modo nube, el menú y el texto de la barra al pasar el cursor muestran cómo va la cuota gratuita de hoy:

- **OpenRouter:** las solicitudes que te quedan, según OpenRouter. Inkfill lo pregunta después de cada sugerencia y al abrir el menú, y solo envía tu key.
- **Cloudflare:** un porcentaje aproximado, calculado con los tokens de cada respuesta. No cuenta lo que gastes desde otro equipo ni las peticiones canceladas.
- **Google Gemini:** cuántas peticiones has hecho hoy desde este equipo. Google no publica el límite: lo ves en [AI Studio](https://aistudio.google.com/rate-limit).

### Privacidad

- **Modo local:** tu código no sale de tu equipo. Al descargar un modelo, Inkfill solo le pasa su nombre a Ollama, que lo baja de su registro en internet.
- **Fragmentos de otras pestañas:** solo se usan en local, nunca van a la nube, y no se toman de archivos sensibles ni de otros proyectos. Son 3.000 caracteres como máximo.
- **Ollama en otro equipo:** si cambias `inkfill.local.endpoint` a la dirección de otro equipo, el código alrededor del cursor sale del tuyo, también con las sugerencias automáticas. Inkfill lo explica y no envía nada hasta que aceptes esa dirección. Con `http://` el código viaja sin cifrar: úsalo solo en una red de confianza. Los fragmentos de otras pestañas solo se envían ahí si pones `inkfill.context.otherFiles` en `on`.
- **Qué se envía en modo nube:** al pedir una sugerencia, el lenguaje del archivo y el código alrededor del cursor: por defecto, hasta 150 líneas antes y 50 después, y nunca más de 8.000 caracteres. Un archivo corto puede caber entero.
- **Un aviso por proveedor:** aceptar uno no vale para los otros. Los de Cloudflare y OpenRouter se aceptan una vez para todos tus proyectos; el de Gemini, en cada proyecto.
- **Google Gemini en Europa:** en el Espacio Económico Europeo, Suiza y el Reino Unido, Google exige un proyecto con facturación activa.
- **OpenRouter:** con los modelos por defecto, el código llega a Google AI Studio que, según OpenRouter, guarda los datos 55 días y no entrena con ellos. Google recibe también un identificador de tu cuenta de OpenRouter convertido en un código (*hash*). Si cambias los modelos, revisa las condiciones de su proveedor.
- **Inicio de sesión con OpenRouter:** el navegador vuelve a una dirección temporal que solo escucha en tu equipo y se cierra al terminar, o a los 5 minutos. A OpenRouter solo le llegan códigos temporales, esa dirección y el nombre "Inkfill", nunca tu código.
- **Archivos que nunca se envían:** se reconocen por el nombre, así que una clave escrita en otro archivo sí se enviaría.
  - Variables de entorno: `.env` y sus variantes, como `.env.local`, `prod.env` o `.envrc`.
  - Claves y certificados: `*.pem`, `*.key`, `*.p12`, `*.pfx`, `*.ppk`, `*.jks` y otros parecidos, y claves SSH como `id_rsa` o `id_ed25519`.
  - Contraseñas y tokens: `credentials` y `secrets` (también dentro de nombres como `app.secrets.yml`), `.npmrc`, `.pypirc`, `.netrc`, `.git-credentials`, `kubeconfig`, `service-account.json`, `*.tfvars` y `*.tfstate`, entre otros.
- **Solo local:** la opción "This project: Local only" del menú impide que el código de ese proyecto vaya a la nube o a un Ollama en otro equipo.

## Ajustes

| Ajuste | Por defecto | Qué hace |
|---|---|---|
| `inkfill.mode` | `local` | De dónde salen las sugerencias: `local` o `cloud`. |
| `inkfill.enabled` | `true` | Activa o desactiva Inkfill. Desactivado, no hay sugerencias ni con `Alt+\`, y el modelo local sale de la memoria. Puedes desactivarlo solo en algunos lenguajes. |
| `inkfill.trigger` | `auto` | Cuándo sugiere en modo local: `auto`, al dejar de escribir, o `manual`, solo con `Alt+\`. En Markdown y texto plano es `manual`; puedes cambiarlo por lenguaje. |
| `inkfill.local.quality` | `fast` | Modelo local: `fast` (Rápido) o `quality` (Calidad), si tu equipo lo tiene. |
| `inkfill.local.model` | vacío | Nombre de un modelo de Ollama para usarlo en lugar de los recomendados. Vacío: lo elige Inkfill. |
| `inkfill.local.endpoint` | `http://localhost:11434` | Dirección de Ollama, si usa otro puerto o corre en otro equipo. |
| `inkfill.cloud.provider` | `cloudflare` | Proveedor que recibe tu código en modo nube: `cloudflare`, `gemini` u `openrouter`. |
| `inkfill.cloud.models` | Gemma 4 26B y 31B gratuitas | Solo para OpenRouter: modelos, en orden de preferencia. Un modelo de pago se cobraría a tu cuenta. |
| `inkfill.context.linesBefore` | 150 | Líneas antes del cursor que se envían al modelo (de 10 a 1000). |
| `inkfill.context.linesAfter` | 50 | Líneas después del cursor que se envían al modelo (de 0 a 500). |
| `inkfill.context.otherFiles` | `auto` | Fragmentos de otras pestañas para el modelo local: `auto` (solo con una tarjeta gráfica compatible y Ollama en este equipo), `on` u `off`. |

Un proyecto solo puede cambiar `inkfill.enabled` e `inkfill.trigger`. Los demás solo valen en tus propios ajustes: así, un proyecto no puede activar la nube, cambiar quién recibe tu código ni ampliar lo que se envía.

Si `Alt+\` no te resulta cómodo, cámbialo en los atajos de teclado (Ctrl+K Ctrl+S): busca "Trigger Inline Suggestion".

## Desarrollo

Necesitas Node.js y VS Code.

1. Instala las dependencias de desarrollo con `npm install`.
2. Abre la carpeta en VS Code e instala las extensiones recomendadas. F5 necesita `connor4312.esbuild-problem-matchers`.
3. Pulsa F5: se abre una ventana de desarrollo con la extensión cargada.
4. En esa ventana, abre un archivo `.ts`, escribe el inicio de una función y espera un momento, o pulsa `Alt+\`.

Comandos útiles:

- `npm test`: compila y ejecuta las pruebas unitarias.
- `npm run compile`: revisa tipos y estilo, y empaqueta la extensión en `dist/extension.js`.

## Licencia

Por definir.
