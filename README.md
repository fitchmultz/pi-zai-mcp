# pi-zai-mcp

pi-zai-mcp gives Pi four Z.AI tools: web search, page reader, public repository reader, and image/video analysis. Mitch Fultz maintains this unofficial Z.AI integration.

![Pi sends research requests to Z.AI HTTP MCP services and visual requests through a bundled local vision server, then receives text results.](https://raw.githubusercontent.com/fitchmultz/pi-zai-mcp/main/.github/readme/tool-flow.png)

## Install and start

Apple Silicon macOS, Linux, and Android/Termux are actively tested. Windows (`win32`) is supported on a best-effort basis and is not tested in CI. Please file an issue or open a PR if you hit a Windows bug.

Use [Pi](https://pi.dev) and Node.js; see the [compatibility requirements](https://github.com/fitchmultz/pi-zai-mcp/blob/main/docs/development.md#host-compatibility). You also need a Z.AI API key with a compatible GLM Coding Plan.

```bash
pi install npm:pi-zai-mcp
export Z_AI_API_KEY="your_z_ai_api_key"
pi
```

The upstream npm dependency has outstanding advisories. See [dependency security](https://github.com/fitchmultz/pi-zai-mcp/blob/main/docs/development.md#dependency-security) for affected installs and root overrides.

You can also use a key stored through Pi's `/login` command. The extension accepts `ZAI_API_KEY` and `ZAI_CODING_CN_API_KEY`. Environment variables take precedence over stored keys. Global keys use Z.AI; the China alias, `zai-coding-cn` login and BigModel provider aliases use the separate BigModel services.

In Pi, enter:

> Use z_ai_search to find the latest Node.js release notes.

Run `/zai-mcp-status` to check each service. Before first use, status is `lazy_not_connected_until_first_use`; it also distinguishes connecting, failed and disconnected services. Dropped or expired connections reconnect on the next explicit call, never by replaying the failed request. Each service connects lazily. Pi startup makes no paid tool calls.

See [other install options](https://github.com/fitchmultz/pi-zai-mcp/blob/main/docs/reference.md#other-install-options) for a temporary session or a GitHub install.

## Tools

| Tool          | Use                                                                             |
| ------------- | ------------------------------------------------------------------------------- |
| `z_ai_search` | Search the web with domain and recency filters.                                 |
| `z_ai_reader` | Read a URL as Markdown or text.                                                 |
| `z_ai_zread`  | Search public GitHub repositories, read files, or list directories.             |
| `z_ai_vision` | Analyze screenshots, text, diagrams, charts, UI comparisons, images, or videos. |

See [GLM model setup](https://github.com/fitchmultz/pi-zai-mcp/blob/main/docs/glm-setup.md) to configure the coding model.

Run `pi config` to enable or disable each tool. Keep `extensions/zai-mcp-status.ts` enabled for `/zai-mcp-status`.

Pi shows progress and compact results. Use the shortcut shown on the result to expand it. Large results and failure messages stop at 50 KB or 2,000 lines, plus a notice pointing to the full text in a local spill file (`0700` temporary directory on POSIX, user-profile `AppData\Local\pi-zai-mcp\spills` directory on Windows). Remove saved files when you no longer need them.

## Limits and cost

Vision needs a local file path or HTTP/HTTPS URL. Relative paths resolve against the current Pi session directory, including in SDK sessions. Local images must be JPG, JPEG or PNG and at most 5 MiB. UI comparisons need both reference and actual screenshots. Local videos must use MP4, MOV or M4V format and be at most 8 MiB.

Zread can reject repositories that Z.AI has not indexed. Real tool calls require network access and consume your plan allowance. Check [Z.AI's usage policy](https://docs.z.ai/devpack/usage-policy) for current pricing.

Vision defaults to `glm-5.3-flash` with a 131,072-token output ceiling and `high` reasoning effort (thinking remains enabled). Set `Z_AI_VISION_REASONING_EFFORT` to `low`, `high`, or `max` for Flash/FlashX; higher effort can increase response time and token use. Large outputs can increase cost; set `Z_AI_VISION_MODEL_MAX_TOKENS` to reduce the output ceiling.

If a call fails, run `/zai-mcp-status`. Check `lastError`, your API key, plan entitlement, and network connection. See the [configuration reference](https://github.com/fitchmultz/pi-zai-mcp/blob/main/docs/reference.md#configure) for timeouts and vision settings.

## Privacy

Pi extensions run with your user permissions. Review the code before installation. These tools send requests and visual input to Z.AI.

The extension stores no credentials. It passes only the selected Z.AI key, safe platform variables, and allowed settings to the vision server. The effort adapter runs only in that isolated child and only changes the configured Flash/FlashX Chat Completions request.

The vision server logs prompts and image paths under `~/.zai` by default. Its stderr is discarded to prevent undrained logging from blocking or filling memory; this does not disable vendor file logging. Set `ZAI_MCP_LOG_PATH` to a private or non-persisting destination when needed. Cancellation closes the local vision process, but cannot guarantee stopped remote computation or billing. Treat retrieved pages and repository text as untrusted content.

## Reference

- [Tool and configuration reference](https://github.com/fitchmultz/pi-zai-mcp/blob/main/docs/reference.md): arguments, settings, data flow, and service limits.
- [Development and maintenance](https://github.com/fitchmultz/pi-zai-mcp/blob/main/docs/development.md): local setup, tests, code-quality policy, and releases.
- [Changelog](CHANGELOG.md).
- [Report a problem](https://github.com/fitchmultz/pi-zai-mcp/issues).

## License

[MIT](LICENSE) — Mitch Fultz.
