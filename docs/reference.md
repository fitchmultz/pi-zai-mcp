# Tool and configuration reference

[Back to the README](../README.md)

Requires Pi 1.9.0 or later (see [host compatibility](development.md#host-compatibility)).

Apple Silicon macOS, Linux, and Android/Termux are actively tested. Windows (`win32`) is supported on a best-effort basis and is not tested in CI. Please file an issue or open a PR if you hit a Windows bug.

## Other install options

```bash
# One-off session without saving settings:
Z_AI_API_KEY="your_z_ai_api_key" pi -e npm:pi-zai-mcp

# Install from GitHub:
pi install https://github.com/fitchmultz/pi-zai-mcp
```

For local clones, see [development setup](development.md#local-setup). Disable individual tools via `pi config` (each server ships as `extensions/zai-mcp-*.ts`).

## Configure

Use Pi's `/login` command or set one of the API key variables below. For China, use the `zai-coding-cn` login or `ZAI_CODING_CN_API_KEY` to select BigModel services.

| Variable                                                    | Required | Default                     | Purpose                                                                                                                |
| ----------------------------------------------------------- | -------- | --------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `Z_AI_API_KEY` / `ZAI_API_KEY` / `ZAI_CODING_CN_API_KEY`    | Yes*     | —                           | Bearer key for HTTP MCP and vision stdio server (env vars override Pi's stored provider key).                          |
| `Z_AI_MCP_TIMEOUT_MS`                                       | No       | `300000`                    | Per-connection/request timeout in ms (MCP progress notifications reset the timer).                                     |
| `Z_AI_MODE` / `PLATFORM_MODE`                               | No       | credential platform         | Vision platform override (`ZAI` global or `ZHIPU` China/BigModel; `PLATFORM_MODE` wins).                               |
| `Z_AI_VISION_MODEL`                                         | No       | `glm-5.3-flash`             | Bundled vision server model override.                                                                                  |
| `Z_AI_VISION_MODEL_MAX_TOKENS`                              | No       | `131072`                    | Bundled vision server max output tokens.                                                                               |
| `Z_AI_VISION_REASONING_EFFORT`                              | No       | `high` (Flash/FlashX)       | Reasoning effort (`low`, `high`, `max`) injected via isolated `--import` adapter for `glm-5.3-flash`/`flashx`.         |
| `Z_AI_VISION_MODEL_TEMPERATURE` / `Z_AI_VISION_MODEL_TOP_P` | No       | `1` / `0.95` (Flash/FlashX) | Vision sampling and nucleus-sampling overrides (replaces vendor package's older `0.8`/`0.6` defaults on Flash/FlashX). |
| `Z_AI_BASE_URL`                                             | No       | vendor standard API         | Custom-mode vision base URL (ignored when `ZAI`/`ZHIPU` platform mode selects a built-in endpoint).                    |
| `ZAI_MCP_LOG_PATH`                                          | No       | `~/.zai`                    | Destination for the vendor vision child's prompt/path file logs.                                                       |

\* **Credential & endpoint resolution:** If env vars are unset, the extension queries Pi's `ModelRegistry` in order: `zai` (global), `zai-coding-cn` (China), then custom `models.json` providers whose `baseUrl` targets Z.AI or BigModel (header-only auth does not supply an MCP Bearer token). `Z_AI_API_KEY`/`ZAI_API_KEY` and `zai` route HTTP MCP to `https://api.z.ai/api/mcp/{web_search_prime,web_reader,zread}/mcp`; `ZAI_CODING_CN_API_KEY`, `zai-coding-cn`, and BigModel aliases route to `https://open.bigmodel.cn/api/mcp/{web_search_prime,web_reader,zread}/mcp`.

## Tool reference

### `z_ai_search`

- `query` (required) — search query (recommended `< 70` chars).
- `domain_filter` — optional domain allowlist (e.g. `docs.z.ai`).
- `recency_filter` — optional `oneDay`, `oneWeek`, `oneMonth`, `oneYear`, or `noLimit`.
- `content_size` — optional `medium` or `high` (default `high`).
- `location` — optional `cn` or `us`.

### `z_ai_reader`

- `url` (required) — target URL.
- `timeout` (seconds), `no_cache`, `return_format` (`markdown` | `text`), `retain_images`, `no_gfm`, `keep_img_data_url`, `with_images_summary`, `with_links_summary`.

### `z_ai_zread`

- `action` (required) — `search_doc`, `read_file`, or `get_repo_structure`.
- `repo_name` (required) — public GitHub `owner/repo` (unindexed repos may be rejected upstream).
- `query` (required for `search_doc`), `language` (`en` | `zh`), `file_path` (required for `read_file`), `dir_path` (optional for `get_repo_structure`).

### `z_ai_vision`

- `action` (required) — `ui_to_artifact`, `extract_text_from_screenshot`, `diagnose_error_screenshot`, `understand_technical_diagram`, `analyze_data_visualization`, `ui_diff_check`, `analyze_image`, or `analyze_video`.
- `prompt` (required) — analysis instructions.
- Source fields (resolve relative paths against per-call `ctx.cwd`, or pass `http(s)://` URLs; existing literal `@`-prefixed paths are preserved, and a leading `@` is stripped only as a fallback when the stripped path exists or is an `http(s)://` URL):
  - `image_source` — required for single-image actions (local JPG/JPEG/PNG `<= 5 MiB`).
  - `expected_image_source` + `actual_image_source` — required for `ui_diff_check`.
  - `video_source` — required for `analyze_video` (local MP4/MOV/M4V `<= 8 MiB`).
- Action-specific fields: `output_type` (`code` | `prompt` | `spec` | `description`, required for `ui_to_artifact`), optional `programming_language`, `context`, `diagram_type`, `analysis_focus`.

## Runtime lifecycle, security, and boundaries

Keep `extensions/zai-mcp-status.ts` enabled for `/zai-mcp-status`. Before first use, a service has no connection. Status also distinguishes connecting, failed and disconnected services. For failures, check `lastError`, credentials, plan entitlement and network access.

Vision defaults to `glm-5.3-flash` with a 131,072-token output ceiling and `high` reasoning effort (thinking remains enabled). Set `Z_AI_VISION_REASONING_EFFORT` to `low`, `high`, or `max` for Flash/FlashX; higher effort can increase response time and token use. Large outputs can increase cost; set `Z_AI_VISION_MODEL_MAX_TOKENS` to reduce the output ceiling. The effort adapter modifies only the configured Flash/FlashX Chat Completions request in the vision child. Discarding stderr does not disable vendor file logging. Cancellation cannot guarantee that remote work or billing stops.

- **Lazy connections & no auto-replay:** Connections open on first tool call (`/zai-mcp-status` reports `lazy_not_connected_until_first_use`). Calls serialize per server; closed/expired transports reconnect only on the next explicit call and never replay failed requests (note `@z_ai/mcp-server` itself retries internal errors up to twice and ignores MCP cancellation, so vision waits for child exit before releasing the queue).
- **Shutdown & cancellation:** HTTP cancellation aborts local I/O immediately. `session_shutdown` gives HTTP `DELETE` 1 second, terminates transports and vision children once, and blocks late setup from reviving a closed server. Cleanup failures go to stderr without raw provider errors. Cancellation discards undelivered output files and leaves previously delivered files intact.
- **Scoped vision child & private spill files:** Vision spawns `@z_ai/mcp-server` directly through Node (no `npx`), forwarding only the resolved Z.AI key, safe platform env, and allowlisted vendor variables (never `NODE_OPTIONS` or unrelated credentials; stderr is drained and discarded). Outputs exceeding 50 KB or 2,000 lines return a bounded preview and `structuredContent: { server, tool, text, truncated, file? }`. POSIX enforces owner-only `0700` directory and `0600` file modes for the saved full output; on Windows, where Node file modes do not enforce NTFS DACLs, only the bounded preview is returned with no disk spill (`file` omitted).
