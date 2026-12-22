# Inkfill

AI code completion for Visual Studio Code: local first, with [Ollama](https://ollama.com), and the cloud only if you choose it.

[Leer en español](README.es.md)

> **Preview.** Inkfill is new and has only been used on one computer: a Windows laptop with WSL and an NVIDIA card. If something fails on yours, please [open an issue](https://github.com/JosephDaniel7/inkfill/issues).

## What it does

- **Automatic local suggestions.** Stop typing and a suggestion appears in gray; Tab accepts it. You can also ask for one with `Alt+\`. It comes from a model that runs on your own computer, so your code does not leave it.
- **Setup assistant.** It checks Ollama and the model, and offers to install or download what is missing. Nothing happens until you confirm it.
- **A model for your computer.** Inkfill chooses it from your memory and graphics card. On some computers you can switch to Quality, a larger and slower model, or pick another one you already have in Ollama.
- **Context from other files.** The local model also sees fragments of the other files open in the same project, so it can use the functions you already have.
- **Optional Cloud mode.** Suggestions from a free provider you choose: Cloudflare, Google Gemini or OpenRouter. It is off until you turn it on and accept its privacy notice.
- **Status bar.** It shows the mode, whether the model is loading, ready or failing, and how long the last suggestion took. Click it to open the menu.

The interface is in English and Spanish, following the language of VS Code.

## Get started

1. Install Inkfill. If Ollama or the model is missing, it tells you and offers to set it up:
   - **Without Ollama:** on Linux and WSL it opens the terminal with the official install command already written, and you press Enter. On Windows and macOS it opens the download page.
   - **Without the model:** Ollama downloads it. You see the progress and can cancel.
2. Open a code file and start writing a function. When you stop, the suggestion appears.

You can run the check again with **Set up Local** in the menu. If your Ollama uses another port or runs on another computer, write its address in `inkfill.local.endpoint`.

If `Alt+\` is not comfortable on your keyboard, change it in Keyboard Shortcuts: search for "Trigger Inline Suggestion".

## Local models

| Your computer | Fast (default) | Quality |
|---|---|---|
| Less than 8 GB of RAM, no NVIDIA card | `qwen2.5-coder:0.5b-base` (531 MB) | — |
| 8 GB of RAM or more, no NVIDIA card | `qwen2.5-coder:1.5b-base` (986 MB) | — |
| NVIDIA with 4 GB | `qwen2.5-coder:1.5b-base-q8_0` (1.6 GB) | — |
| NVIDIA with 6 GB | `qwen2.5-coder:1.5b-base-q8_0` (1.6 GB) | `qwen2.5-coder:3b-base-q8_0` (3.3 GB) |
| NVIDIA with 8 GB or more | `qwen2.5-coder:1.5b-base-q8_0` (1.6 GB) | `qwen2.5-coder:7b-base-q4_K_M` (4.7 GB) |
| Mac with Apple Silicon | `qwen2.5-coder:1.5b-base-q8_0` (1.6 GB) | With 16 GB or more, `qwen2.5-coder:7b-base-q4_K_M` (4.7 GB) |

- **License of the 3B model:** the Qwen Research License only allows research or evaluation; commercial use needs permission from Alibaba Cloud. Inkfill tells you before using it. The other models in the table use Apache 2.0, without that limit.
- **Other models:** **Local model** in the menu also lists the ones you have in Ollama that can fill in code at the cursor. If the one you choose cannot be used, Inkfill tells you and goes back to the recommended one. Check their licenses yourself: Inkfill only warns about the 3B one.
- **Speed:** on a laptop with a 6 GB RTX 3060, half of the suggestions took less than 0.4 s with Fast and less than 0.8 s with the 3B model, plus the 0.25 s that Inkfill waits after you stop typing. In a short test writing code, the 3B model went up to 1.2 s.
- **Context from other files:** in 70 lines of this project that use something defined in another file, Fast got 39 right, compared with 31 without that context. In other lines there was no clear difference. The first suggestion in a new place took about 0.4 s longer.
- **Not tested:** only the 6 GB NVIDIA row has been tried. The others come from the size of each model.

## Cloud mode (optional)

You choose one provider and use your own API key. Only that provider receives your code, and only when you ask for a suggestion: there are no automatic suggestions in this mode.

| Provider | What it does with your code | Free quota (December 2026) | Speed in our tests |
|---|---|---|---|
| **Cloudflare** (default) | Cloudflare says it does not store it or train models with it, except for legal or safety reasons | 10,000 "neurons" a day (its unit of use): between 380 and 1,500 suggestions by our estimate, depending on the size of the file | 1 to 3 seconds |
| **Google Gemini** | With the free quota, Google uses it to improve its products, and people may read it. **Do not use it with confidential code** | Depends on your project: see it in [AI Studio](https://aistudio.google.com/rate-limit) | 1 to 4 seconds |
| **OpenRouter** | Passes it to the model provider, which may store it | 50 requests a day and 20 a minute, without buying credits | Free models are often busy |

### Turn it on

1. Get the API key of your provider:
   - **Cloudflare:** in [Workers AI](https://dash.cloudflare.com/?to=/:account/ai/workers-ai), choose "Use REST API" and then "Create a Workers AI API Token". You need the token and the account ID.
   - **Google Gemini:** create it in [AI Studio](https://aistudio.google.com/api-keys).
   - **OpenRouter:** nothing to copy. In step 3 choose **Sign in with your browser** and approve the access: OpenRouter creates a key for Inkfill and suggests a spending limit of USD 1, which you can change. You can also paste a key from [its keys page](https://openrouter.ai/settings/keys).
2. Click Inkfill in the status bar. If you are not using Cloudflare, choose yours in **Cloud provider**.
3. Choose **Switch to Cloud**, read and accept the privacy notice, and paste the key or sign in. VS Code stores the key encrypted.

To go back, choose **Switch to Local** in the same menu.

### If the cloud fails

If the provider fails or takes more than 5 seconds, the local model answers and the status bar shows a warning. Inkfill never tries another provider, and if the local model fails, your code does not go to the cloud.

After two requests in a row without an answer, Inkfill stops trying for one minute. When a limit is reached, that provider is paused for one minute or until the time it gives. Cloudflare is paused for 15 seconds if it is busy, or until midnight UTC if the daily quota is used up.

### Quota

In Cloud mode, the menu and the status bar tooltip show today's free quota:

- **OpenRouter:** the requests you have left, as reported by OpenRouter. Inkfill asks after each suggestion and when you open the menu, and only sends your key.
- **Cloudflare:** an estimate from the tokens of each response. It does not count other computers or cancelled requests.
- **Google Gemini:** the requests made today from this computer. Google does not publish the limit.

## Privacy

Inkfill has no telemetry and no servers of its own. It only connects to Ollama and, if you turn on Cloud mode, to the provider you choose.

- **Local mode:** your code stays on your computer. To download a model, Inkfill only gives its name to Ollama, which gets it from its registry on the internet.
- **What Cloud mode sends:** the language of the file and the code around the cursor: by default up to 150 lines before and 50 after, and never more than 8,000 characters. A short file may fit whole.
- **When it sends it:** when you press `Alt+\`. VS Code may also ask again if you move the mouse over a visible suggestion or switch to another one with `Alt+]`.
- **One notice for each provider.** Accepting one does not cover the others. The Cloudflare and OpenRouter notices apply to all your projects; the Gemini one, to each project.
- **Google Gemini:** Google only allows people aged 18 or over to use it. In the European Economic Area, Switzerland and the United Kingdom, it also requires a project with billing enabled.
- **OpenRouter:** with the default models, the code reaches Google AI Studio which, according to OpenRouter, keeps the data for 55 days and does not train with it. Google also receives an identifier of your OpenRouter account as a hash. If you change the models, check the terms of their provider.
- **Signing in to OpenRouter:** the browser returns to a temporary address that only listens on your computer and closes when it finishes, or after 5 minutes. OpenRouter receives temporary codes, that address and the name "Inkfill", never your code.
- **Fragments of other files:** only for the local model, never for the cloud. They are not taken from sensitive files or other projects, and add up to 3,000 characters at most.
- **Ollama on another computer:** if `inkfill.local.endpoint` points to another computer, the code around the cursor leaves yours, also with automatic suggestions. Inkfill explains it and sends nothing until you accept that address. With `http://` the code travels unencrypted, so use it only on a network you trust. Fragments of other files are only sent there if `inkfill.context.otherFiles` is `on`.
- **Local only:** **This project: Local only** in the menu keeps the code of a project from going to the cloud or to Ollama on another computer.
- **Files that are never sent.** They are recognized by name, so a password written in another file would be sent.
  - Environment variables: `.env` and variants such as `.env.local`, `prod.env` or `.envrc`.
  - Keys and certificates: `*.pem`, `*.key`, `*.p12`, `*.pfx`, `*.ppk`, `*.jks` and similar, and SSH keys such as `id_rsa` or `id_ed25519`.
  - Passwords and tokens: `credentials` and `secrets` (also inside names such as `app.secrets.yml`), `.npmrc`, `.pypirc`, `.netrc`, `.git-credentials`, `kubeconfig`, `service-account.json`, `*.tfvars` and `*.tfstate`, among others.

## Settings

| Setting | Default | What it does |
|---|---|---|
| `inkfill.mode` | `local` | Where suggestions come from: `local` or `cloud`. |
| `inkfill.enabled` | `true` | Turns Inkfill on or off. When off, there are no suggestions, not even with `Alt+\`, and the local model leaves memory. You can turn it off only for some languages. |
| `inkfill.trigger` | `auto` | When it suggests in Local mode: `auto`, when you stop typing, or `manual`, only with `Alt+\`. It is `manual` in Markdown and plain text; you can change it for each language. |
| `inkfill.local.quality` | `fast` | Local model: `fast` or `quality`, if your computer has it. |
| `inkfill.local.model` | empty | Name of an Ollama model to use instead of the recommended ones. |
| `inkfill.local.endpoint` | `http://localhost:11434` | Address of Ollama, if it uses another port or runs on another computer. |
| `inkfill.cloud.provider` | `cloudflare` | Provider that receives your code in Cloud mode: `cloudflare`, `gemini` or `openrouter`. |
| `inkfill.cloud.models` | Free Gemma 4 26B and 31B | Only for OpenRouter: models in order of preference. A paid model would be charged to your account. |
| `inkfill.context.linesBefore` | 150 | Lines before the cursor sent to the model (10 to 1000). |
| `inkfill.context.linesAfter` | 50 | Lines after the cursor sent to the model (0 to 500). |
| `inkfill.context.otherFiles` | `auto` | Fragments of other open files for the local model: `auto` (only with a supported graphics card and Ollama on this computer), `on` or `off`. |

A project can only change `inkfill.enabled` and `inkfill.trigger`. The rest only count in your own settings, so a project cannot turn on the cloud, change who receives your code or increase what is sent.

## Development

You need Node.js and VS Code.

1. Install the development dependencies with `npm install`.
2. Open the folder in VS Code and install the recommended extensions. F5 needs `connor4312.esbuild-problem-matchers`.
3. Press F5 to open a development window with the extension loaded.

- `npm test` compiles and runs the unit tests.
- `npm run compile` checks types and style, and bundles the extension into `dist/extension.js`.

The code comments are in Spanish.

## License

[MIT](LICENSE). The models have their own licenses.
