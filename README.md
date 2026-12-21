# Inkfill

Extensión de VS Code para autocompletar código con IA (inteligencia artificial): local primero, con Ollama, y nube opcional.

> **Estado:** en desarrollo. Funcionan el modo local y el modo nube, los dos con disparo manual. Todavía no está publicada en el Marketplace.

## Qué hace hoy

- **Sugerencias locales:** pulsas `Alt+\` y aparece una sugerencia en gris; Tab la acepta. La genera un modelo que corre en tu propio equipo con [Ollama](https://ollama.com): tu código no sale de él.
- **Modo nube opcional:** pide las sugerencias a un proveedor gratuito que tú eliges: Cloudflare, Google Gemini u OpenRouter. Viene apagado y solo se usa si lo activas y aceptas su aviso de privacidad.
- **Barra de estado:** indica el modo (local o nube), si el modelo está cargando, listo o con error, y cuánto tardó la última sugerencia. Un clic abre el menú.
- **Precarga:** al abrir VS Code, el modelo se carga en memoria para que la primera sugerencia sea rápida.

Más adelante llegará el disparo automático mientras escribes.

## Requisitos

- [Ollama](https://ollama.com) en marcha en `http://localhost:11434`.
- El modelo `qwen2.5-coder:1.5b-base-q8_0`:

  ```bash
  ollama pull qwen2.5-coder:1.5b-base-q8_0
  ```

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
   - **OpenRouter:** créala en [su página de keys](https://openrouter.ai/settings/keys). Ponle un límite de gasto bajo, por ejemplo USD 1.
2. Haz clic en Inkfill en la barra de estado. Si no vas a usar Cloudflare, elige tu proveedor en "Cloud provider".
3. Elige "Switch to Cloud", lee y acepta el aviso de privacidad, y pega la key. Se guarda en el almacenamiento seguro de VS Code.

Para volver, elige "Switch to Local" en el mismo menú.

### Si la nube falla

Si el proveedor falla o tarda más de 5 segundos, responde el modelo local y la barra muestra un aviso. Inkfill nunca prueba con otro proveedor, y si falla el modelo local, tu código no va a la nube.

Al llegar a un límite, ese proveedor queda en pausa un minuto o hasta la hora que indique. En Cloudflare, la pausa es de 15 segundos si está saturado, o hasta la medianoche UTC (hora universal) si agotaste la cuota del día.

### Privacidad

- **Modo local:** tu código no sale de tu equipo.
- **Qué se envía en modo nube:** al pedir una sugerencia, el lenguaje del archivo y el código alrededor del cursor: por defecto, hasta 150 líneas antes y 50 después, y nunca más de 8.000 caracteres. Un archivo corto puede caber entero.
- **Un aviso por proveedor:** aceptar uno no vale para los otros. Los de Cloudflare y OpenRouter se aceptan una vez para todos tus proyectos; el de Gemini, en cada proyecto.
- **Google Gemini en Europa:** en el Espacio Económico Europeo, Suiza y el Reino Unido, Google exige un proyecto con facturación activa.
- **OpenRouter:** con los modelos por defecto, el código llega a Google AI Studio que, según OpenRouter, guarda los datos 55 días y no entrena con ellos. Google recibe también un identificador de tu cuenta de OpenRouter convertido en un código (*hash*). Si cambias los modelos, revisa las condiciones de su proveedor.
- **Archivos que nunca se envían:** `.env`, `.env.*`, `*.env`, `*.pem`, `*.key` y claves SSH como `id_rsa` o `id_ed25519`. Se reconocen por el nombre: una clave escrita en otro archivo sí se enviaría.
- **Solo local:** la opción "This project: Local only" del menú impide que el código de ese proyecto vaya a la nube.

## Ajustes

| Ajuste | Por defecto | Qué hace |
|---|---|---|
| `inkfill.mode` | `local` | De dónde salen las sugerencias: `local` o `cloud`. |
| `inkfill.cloud.provider` | `cloudflare` | Proveedor que recibe tu código en modo nube: `cloudflare`, `gemini` u `openrouter`. |
| `inkfill.cloud.models` | Gemma 4 26B y 31B gratuitas | Solo para OpenRouter: modelos, en orden de preferencia. Un modelo de pago se cobraría a tu cuenta. |
| `inkfill.context.linesBefore` | 150 | Líneas antes del cursor que se envían al modelo (de 10 a 1000). |
| `inkfill.context.linesAfter` | 50 | Líneas después del cursor que se envían al modelo (de 0 a 500). |

`inkfill.mode`, `inkfill.cloud.provider` e `inkfill.cloud.models` solo se cambian en tus ajustes de usuario: así, un proyecto no puede activar la nube ni cambiar quién recibe tu código.

Si `Alt+\` no te resulta cómodo, cámbialo en los atajos de teclado (Ctrl+K Ctrl+S): busca "Trigger Inline Suggestion".

## Desarrollo

Necesitas Node.js y VS Code.

1. Instala las dependencias de desarrollo con `npm install`.
2. Abre la carpeta en VS Code e instala las extensiones recomendadas. F5 necesita `connor4312.esbuild-problem-matchers`.
3. Pulsa F5: se abre una ventana de desarrollo con la extensión cargada.
4. En esa ventana, abre un archivo `.ts`, escribe el inicio de una función y pulsa `Alt+\`.

Comandos útiles:

- `npm test`: compila y ejecuta las pruebas unitarias.
- `npm run compile`: revisa tipos y estilo, y empaqueta la extensión en `dist/extension.js`.

## Licencia

Por definir.
