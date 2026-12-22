# Inkfill

Autocompletado de código con IA (inteligencia artificial) para Visual Studio Code: local primero, con [Ollama](https://ollama.com), y nube solo si tú la eliges.

[Read in English](README.md)

> **Versión preliminar.** Inkfill es nuevo y solo se ha usado en un equipo: una laptop con Windows, WSL (Linux dentro de Windows) y una tarjeta NVIDIA. Si algo falla en el tuyo, [cuéntalo aquí](https://github.com/JosephDaniel7/inkfill/issues).

## Qué hace

- **Sugerencias locales automáticas.** Al dejar de escribir aparece una sugerencia en gris; Tab la acepta. También puedes pedirla con `Alt+\`. La genera un modelo que corre en tu propio equipo, así que tu código no sale de él.
- **Asistente.** Comprueba Ollama y el modelo, y ofrece instalar o descargar lo que falte. No hace nada hasta que lo confirmas.
- **Un modelo para tu equipo.** Inkfill lo elige según la memoria y la tarjeta gráfica. En algunos equipos puedes cambiar a Calidad, un modelo más grande y más lento, o elegir otro que ya tengas en Ollama.
- **Contexto de otros archivos.** El modelo local también ve fragmentos de los otros archivos abiertos del mismo proyecto, para usar las funciones que ya tienes.
- **Modo Nube opcional.** Sugerencias de un proveedor gratuito que tú eliges: Cloudflare, Google Gemini u OpenRouter. Viene apagado hasta que lo activas y aceptas su aviso de privacidad.
- **Barra de estado.** Muestra el modo, si el modelo está cargando, listo o con error, y cuánto tardó la última sugerencia. Un clic abre el menú.

La interfaz está en español y en inglés, según el idioma de VS Code.

## Primeros pasos

1. Instala Inkfill. Si falta Ollama o el modelo, lo dice y ofrece prepararlo:
   - **Sin Ollama:** en Linux y WSL abre la terminal con el comando oficial de instalación ya escrito, y tú pulsas Enter. En Windows y macOS abre la página de descarga.
   - **Sin el modelo:** lo descarga Ollama. Ves el avance y puedes cancelar.
2. Abre un archivo de código y empieza a escribir una función. Al parar, aparece la sugerencia.

Puedes repetir la comprobación con **Preparar Local** en el menú. Si tu Ollama usa otro puerto o corre en otro equipo, escribe su dirección en `inkfill.local.endpoint`.

Si `Alt+\` no te resulta cómodo en tu teclado, cámbialo en los métodos abreviados de teclado: busca "Trigger Inline Suggestion".

## Modelos locales

| Tu equipo | Rápido (por defecto) | Calidad |
|---|---|---|
| Menos de 8 GB de RAM, sin tarjeta NVIDIA | `qwen2.5-coder:0.5b-base` (531 MB) | — |
| 8 GB de RAM o más, sin tarjeta NVIDIA | `qwen2.5-coder:1.5b-base` (986 MB) | — |
| NVIDIA de 4 GB | `qwen2.5-coder:1.5b-base-q8_0` (1,6 GB) | — |
| NVIDIA de 6 GB | `qwen2.5-coder:1.5b-base-q8_0` (1,6 GB) | `qwen2.5-coder:3b-base-q8_0` (3,3 GB) |
| NVIDIA de 8 GB o más | `qwen2.5-coder:1.5b-base-q8_0` (1,6 GB) | `qwen2.5-coder:7b-base-q4_K_M` (4,7 GB) |
| Mac con Apple Silicon | `qwen2.5-coder:1.5b-base-q8_0` (1,6 GB) | Con 16 GB o más, `qwen2.5-coder:7b-base-q4_K_M` (4,7 GB) |

- **Licencia del 3B:** la Qwen Research License solo permite usarlo para investigación o evaluación; el uso comercial necesita permiso de Alibaba Cloud. Inkfill lo avisa antes de usarlo. Los demás modelos de la tabla tienen licencia Apache 2.0, sin ese límite.
- **Otros modelos:** **Modelo local**, en el menú, también muestra los que tengas en Ollama y sepan completar código en el cursor. Si el que eliges no se puede usar, Inkfill avisa y vuelve al recomendado. Revisa tú su licencia: Inkfill solo avisa de la del 3B.
- **Velocidad:** en una laptop con una RTX 3060 de 6 GB, la mitad de las sugerencias tardó menos de 0,4 s con Rápido y menos de 0,8 s con el 3B, más los 0,25 s que Inkfill espera cuando dejas de escribir. En una prueba corta escribiendo código, el 3B subió a 1,2 s.
- **Contexto de otros archivos:** en 70 líneas de este proyecto que usan algo definido en otro archivo, Rápido acertó 39, frente a 31 sin ese contexto. En otras líneas no hubo una diferencia clara. La primera sugerencia en un sitio nuevo tardó unos 0,4 s más.
- **Sin probar:** solo se ha usado la fila de NVIDIA de 6 GB. Las demás salen del tamaño de cada modelo.

## Modo Nube (opcional)

Eliges un proveedor y usas tu propia API key (tu clave de acceso). Solo ese proveedor recibe tu código, y solo cuando pides una sugerencia: en este modo no hay sugerencias automáticas.

| Proveedor | Qué hace con tu código | Cuota gratuita (diciembre de 2026) | Velocidad en nuestras pruebas |
|---|---|---|---|
| **Cloudflare** (por defecto) | Cloudflare dice que no lo guarda ni entrena modelos con él, salvo por motivos legales o de seguridad | 10.000 "neuronas" al día (su unidad de consumo): calculamos entre 380 y 1.500 sugerencias, según el tamaño del archivo | De 1 a 3 segundos |
| **Google Gemini** | Con la cuota gratuita, Google lo usa para mejorar sus productos, y pueden leerlo personas. **No lo uses con código confidencial** | Depende de tu proyecto: la ves en [AI Studio](https://aistudio.google.com/rate-limit) | De 1 a 4 segundos |
| **OpenRouter** | Lo pasa al proveedor del modelo, que puede guardarlo | 50 solicitudes al día y 20 por minuto, sin comprar créditos | Los modelos gratuitos suelen estar saturados |

### Cómo activarlo

1. Consigue la API key de tu proveedor:
   - **Cloudflare:** en [Workers AI](https://dash.cloudflare.com/?to=/:account/ai/workers-ai), elige "Use REST API" y luego "Create a Workers AI API Token". Necesitas el token y el ID de cuenta (Account ID).
   - **Google Gemini:** créala en [AI Studio](https://aistudio.google.com/api-keys).
   - **OpenRouter:** no hace falta copiar nada. En el paso 3, elige **Iniciar sesión en el navegador** y aprueba el acceso: OpenRouter crea una key para Inkfill y propone un límite de gasto de USD 1, que puedes cambiar. También puedes pegar una de [su página de keys](https://openrouter.ai/settings/keys).
2. Haz clic en Inkfill en la barra de estado. Si no vas a usar Cloudflare, elige el tuyo en **Proveedor de nube**.
3. Elige **Cambiar a Nube**, lee y acepta el aviso de privacidad, y pega la key o inicia sesión. VS Code guarda la key cifrada.

Para volver, elige **Cambiar a Local** en el mismo menú.

### Si la nube falla

Si el proveedor falla o tarda más de 5 segundos, responde el modelo local y la barra muestra un aviso. Inkfill nunca prueba con otro proveedor, y si falla el modelo local, tu código no va a la nube.

Tras dos solicitudes seguidas sin respuesta, Inkfill deja de intentarlo durante un minuto. Al llegar a un límite, ese proveedor queda en pausa un minuto o hasta la hora que indique. En Cloudflare, la pausa es de 15 segundos si está saturado, o hasta la medianoche UTC (hora universal) si se agotó la cuota del día.

### Cuota

En modo Nube, el menú y el texto de la barra al pasar el cursor muestran la cuota gratuita de hoy:

- **OpenRouter:** las solicitudes que te quedan, según OpenRouter. Inkfill lo pregunta después de cada sugerencia y al abrir el menú, y solo envía tu key.
- **Cloudflare:** una estimación con los tokens de cada respuesta. No cuenta otros equipos ni las solicitudes canceladas.
- **Google Gemini:** las solicitudes hechas hoy desde este equipo. Google no publica el límite.

## Privacidad

Inkfill no recoge datos de uso ni tiene servidores propios. Solo se conecta a Ollama y, si activas el modo Nube, al proveedor que elijas.

- **Modo Local:** tu código no sale de tu equipo. Para descargar un modelo, Inkfill solo le pasa su nombre a Ollama, que lo baja de su registro en internet.
- **Qué envía el modo Nube:** el lenguaje del archivo y el código alrededor del cursor: por defecto, hasta 150 líneas antes y 50 después, y nunca más de 8.000 caracteres. Un archivo corto puede caber entero.
- **Cuándo lo envía:** cuando pulsas `Alt+\`. VS Code también puede volver a pedir una sugerencia si pasas el ratón por encima de la que ya se ve o la cambias con `Alt+]`.
- **Un aviso por proveedor.** Aceptar uno no vale para los otros. Los de Cloudflare y OpenRouter valen para todos tus proyectos; el de Gemini, para cada proyecto.
- **Google Gemini:** Google solo permite usarlo a mayores de 18 años. En el Espacio Económico Europeo, Suiza y el Reino Unido exige, además, un proyecto con la facturación activada.
- **OpenRouter:** con los modelos por defecto, el código llega a Google AI Studio que, según OpenRouter, guarda los datos 55 días y no entrena con ellos. Google recibe también un identificador de tu cuenta de OpenRouter convertido en un código (*hash*). Si cambias los modelos, revisa las condiciones de su proveedor.
- **Inicio de sesión en OpenRouter:** el navegador vuelve a una dirección temporal que solo escucha en tu equipo y se cierra al terminar, o a los 5 minutos. A OpenRouter solo le llegan códigos temporales, esa dirección y el nombre "Inkfill", nunca tu código.
- **Fragmentos de otros archivos:** solo para el modelo local, nunca para la nube. No se toman de archivos sensibles ni de otros proyectos, y suman 3.000 caracteres como máximo.
- **Ollama en otro equipo:** si `inkfill.local.endpoint` apunta a otro equipo, el código alrededor del cursor sale del tuyo, también con las sugerencias automáticas. Inkfill lo explica y no envía nada hasta que aceptes esa dirección. Con `http://` el código viaja sin cifrar: úsalo solo en una red de confianza. Los fragmentos de otros archivos solo se envían ahí si `inkfill.context.otherFiles` está en `on`.
- **Solo local:** **Este proyecto: solo local**, en el menú, impide que el código de un proyecto vaya a la nube o a un Ollama en otro equipo.
- **Archivos que nunca se envían.** Se reconocen por el nombre, así que una contraseña escrita en otro archivo sí se enviaría.
  - Variables de entorno: `.env` y sus variantes, como `.env.local`, `prod.env` o `.envrc`.
  - Claves y certificados: `*.pem`, `*.key`, `*.p12`, `*.pfx`, `*.ppk`, `*.jks` y otros parecidos, y claves SSH como `id_rsa` o `id_ed25519`.
  - Contraseñas y tokens: `credentials` y `secrets` (también dentro de nombres como `app.secrets.yml`), `.npmrc`, `.pypirc`, `.netrc`, `.git-credentials`, `kubeconfig`, `service-account.json`, `*.tfvars` y `*.tfstate`, entre otros.

## Ajustes

| Ajuste | Por defecto | Qué hace |
|---|---|---|
| `inkfill.mode` | `local` | De dónde salen las sugerencias: `local` o `cloud`. |
| `inkfill.enabled` | `true` | Activa o desactiva Inkfill. Desactivado, no hay sugerencias ni con `Alt+\`, y el modelo local sale de la memoria. Puedes desactivarlo solo en algunos lenguajes. |
| `inkfill.trigger` | `auto` | Cuándo sugiere en modo Local: `auto`, al dejar de escribir, o `manual`, solo con `Alt+\`. En Markdown y texto plano es `manual`; puedes cambiarlo por lenguaje. |
| `inkfill.local.quality` | `fast` | Modelo local: `fast` (Rápido) o `quality` (Calidad), si tu equipo lo tiene. |
| `inkfill.local.model` | vacío | Nombre de un modelo de Ollama para usarlo en lugar de los recomendados. |
| `inkfill.local.endpoint` | `http://localhost:11434` | Dirección de Ollama, si usa otro puerto o corre en otro equipo. |
| `inkfill.cloud.provider` | `cloudflare` | Proveedor que recibe tu código en modo Nube: `cloudflare`, `gemini` u `openrouter`. |
| `inkfill.cloud.models` | Gemma 4 26B y 31B gratuitas | Solo para OpenRouter: modelos, en orden de preferencia. Uno de pago se cobraría a tu cuenta. |
| `inkfill.context.linesBefore` | 150 | Líneas antes del cursor que se envían al modelo (de 10 a 1000). |
| `inkfill.context.linesAfter` | 50 | Líneas después del cursor que se envían al modelo (de 0 a 500). |
| `inkfill.context.otherFiles` | `auto` | Fragmentos de otros archivos abiertos para el modelo local: `auto` (solo con una tarjeta gráfica compatible y Ollama en este equipo), `on` u `off`. |

Un proyecto solo puede cambiar `inkfill.enabled` e `inkfill.trigger`. Los demás solo valen en tus propios ajustes: así, un proyecto no puede activar la nube, cambiar quién recibe tu código ni ampliar lo que se envía.

## Desarrollo

Necesitas Node.js y VS Code.

1. Instala las dependencias de desarrollo con `npm install`.
2. Abre la carpeta en VS Code e instala las extensiones recomendadas. F5 necesita `connor4312.esbuild-problem-matchers`.
3. Pulsa F5 para abrir una ventana de desarrollo con la extensión cargada.

- `npm test` compila y ejecuta las pruebas unitarias.
- `npm run compile` revisa tipos y estilo, y empaqueta la extensión en `dist/extension.js`.

## Licencia

[MIT](LICENSE). Los modelos tienen su propia licencia.
