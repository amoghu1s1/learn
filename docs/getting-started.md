# Getting started

Run **Learn** locally from source with Node 26+ (see [Development](development.md) for commands).

## Connect models

Open **Settings → Providers** and configure a connection:

- **Provider API keys:** bring your own keys (stored in `auth.json` at mode `0600`, or via environment variables).
- **[Antigravity ACP](antigravity-acp.md):** connect via the Antigravity ACP runtime.
- **[Custom endpoint](custom-providers.md):** connect an OpenAI-compatible server, including a local model server. Learn does not install or download models.

Choose **Strong**, **Cheap**, and **Vision** models in Settings. There are no factory model selections. New sessions start with Strong; background roles use their assigned slots or role overrides. A model selected inside an existing session belongs to that session and does not change background-role choices.

If a model search has no matches, use **Refresh** under the no-match message (or **Settings → Agent → Model catalog**) to check Pi for new models from your configured API-key providers.

For optional web search, add a key in **Settings → Providers → Search**. Under **Settings → Agent → Search engine**, Automatic uses the first configured service in this order: Tavily → Brave → Exa → Firecrawl → hosted Ollama → DeepSeek Search. Research can still fetch known URLs without a search key.

## Start a session

Choose **Teach** and describe what you want to understand. The agent probes your starting point, presents a plan, and teaches through explanations, checks, and coding exercises. Reply naturally to accept or revise the plan.

Use the thinking fields to explain your reasoning, uncertainty, or reaction—not only your selected answer. You can type or dictate.

Choose **Practice** for problems rather than a lesson. Start from selected graph material or describe material directly. Submit your thinking (or code) as you work; the model's committed solution is revealed when the problem concludes.

Sessions, notes, and graph data are saved locally in SQLite (`data/learnharness.db`). Use **Notes** (`Mod+Shift+N`) in the right panel to take per-session Markdown notes, or highlight tutor text and click **Add to Notes**. See the [keyboard guide](keyboard.md) for shortcuts.

To export a readable transcript, right-click a session in the sidebar and choose **Export as Markdown**.

## Dictation

Choose an engine under **Settings → Providers → Dictation**:

| Engine | Setup and audio processing |
| --- | --- |
| Deepgram | Add a [Deepgram API key](https://console.deepgram.com/) with the **Member role or higher** and choose a language. Audio streams directly from the browser to Deepgram using a short-lived token. |
| Custom transcription server | Enter an OpenAI-compatible API base URL (e.g., `http://localhost:8000/v1`), model name, and optional API key. Learn sends audio to `<base URL>/audio/transcriptions`. |
| OpenAI | Add an OpenAI API key or reuse your existing OpenAI model key. |
| Groq | Add a Groq API key or reuse your existing Groq model key and choose a Whisper model. |

Use the microphone button or **Mod+D** to start and stop. **Esc discards the pending transcript**; stop normally to keep it.

## Use local files in a session

Learn supports a hybrid local-file workflow in the browser:

- **Drag & drop or paperclip picker:** uploads files locally to `<DATA_DIR>/attachments/<id>/<filename>` via `POST /api/attachments` and inserts the real local path chip into the composer.
- **Paste path in-place:** paste any absolute local file or folder path directly into the composer without copying the file.

The agent can read supported text/image files, dispatch the PDF reader worker, show local raster images inline (`show_image`), and annotate images or cropped PDF figures (`visual`). Displayed/annotated pictures are saved as session-owned snapshots in SQLite.

File tools are read-only and guarded by the file-access policy (with `data/attachments/` always permitted). Review what you make available: file content read by an agent is sent to its configured model provider.

## Extract into the graph

Use the graph's **Extract files… → Files** or **Folder** picker for Markdown, plain text, or PDFs (`.txt`, `.md`, `.markdown`, `.rst`, `.org`, `.adoc`, `.tex`, `.pdf`, up to 25 MiB each). Imported text runs through model-based proposition and reasoning-chain extraction.

The graph stores objective propositions and reasoning chains with source provenance, **not mastery scores**. Automatic session extraction can be toggled independently of graph rendering.

## Data, privacy, and usage

All sessions, messages, session notes, jobs, graph ledgers, settings, themes, and prompt overrides live in `<DATA_DIR>/learnharness.db` (default `./data/learnharness.db`). API keys live separately in `auth.json` (mode `0600`, gitignored).

**Local storage does not mean local-only processing.** Configured models, web research, and dictation contact external services unless you explicitly point them at a local server. Click the context/cost row beneath the composer for session stats; see [context, caching, and costs](compaction-accounting.md) for details.
