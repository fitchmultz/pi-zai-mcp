# pi-zai-mcp

Search the web, read pages and public GitHub repositories, or ask [Pi](https://pi.dev) to explain a screenshot or video. This unofficial integration uses your Z.AI account. You can enable each tool separately.

![Pi sends research requests to Z.AI HTTP MCP services and visual requests through a bundled local vision server, then receives text results.](https://raw.githubusercontent.com/fitchmultz/pi-zai-mcp/main/.github/readme/tool-flow.png)

## Install and start

Use Pi 1.9.0+, Node.js 26.13.1+, and a Z.AI API key with a compatible GLM Coding Plan. Node.js 26.13.1+ is supported and qualified in CI, while Node.js 24.22.3 or later in the 24.x series is best-effort only with no support guarantee and is not qualified in CI.

```bash
pi install npm:pi-zai-mcp
export Z_AI_API_KEY="your_z_ai_api_key"
pi
```

If you already signed in to Z.AI through Pi's `/login`, you can skip the export. Environment variables take precedence over saved keys. See [configuration](https://github.com/fitchmultz/pi-zai-mcp/blob/main/docs/reference.md#configure) for China (BigModel) accounts.

**Installing from npm?** The vision server depends on packages with known security advisories. Git installs apply fixes from this repository. When Pi installs the npm package as a dependency, you need to [apply the fixes in Pi's npm folder](https://github.com/fitchmultz/pi-zai-mcp/blob/main/docs/development.md#dependency-security).

Try asking Pi:

> Find the latest Node.js release notes, read the official page and summarize what changed.

## Tools and controls

| Tool          | Use                                                                             |
| ------------- | ------------------------------------------------------------------------------- |
| `z_ai_search` | Search the web with domain and recency filters.                                 |
| `z_ai_reader` | Read a URL as Markdown or text.                                                 |
| `z_ai_zread`  | Search public GitHub repositories, read files, or list directories.             |
| `z_ai_vision` | Analyze screenshots, text, diagrams, charts, UI comparisons, images, or videos. |

Run `pi config` to turn tools on or off. Use `/zai-mcp-status` to check connections and recent errors. Services connect on first use, so starting Pi doesn't consume your plan allowance.

## Limits and privacy

- Requests and visual inputs go to Z.AI or BigModel and count toward your [plan allowance](https://docs.z.ai/devpack/usage-policy). Cancelling a request may not stop remote processing or billing.
- Vision accepts a local path or an HTTP/HTTPS URL. Local JPG, JPEG and PNG images can be up to 5 MiB; MP4, MOV and M4V videos up to 8 MiB. Comparing a UI requires both screenshots.
- The vision server logs prompts and image paths under `~/.zai` by default. Set `ZAI_MCP_LOG_PATH` to change where it writes logs. Large results may also be saved locally; remove files you no longer need.
- Repository search depends on Z.AI's index. Some public repositories may be unavailable.

Tested on Apple Silicon macOS, Linux and Android/Termux. Windows support is best-effort; large results there show a preview only.

## More docs

- [Tool reference and other install options](https://github.com/fitchmultz/pi-zai-mcp/blob/main/docs/reference.md) · [GLM model setup](https://github.com/fitchmultz/pi-zai-mcp/blob/main/docs/glm-setup.md)
- [Development and maintenance](https://github.com/fitchmultz/pi-zai-mcp/blob/main/docs/development.md) · [Changelog](https://github.com/fitchmultz/pi-zai-mcp/blob/main/CHANGELOG.md) · [MIT license](https://github.com/fitchmultz/pi-zai-mcp/blob/main/LICENSE)
- **For AI agents:** see [AGENTS.md](https://github.com/fitchmultz/pi-zai-mcp/blob/main/AGENTS.md) for the architecture map, invariants, and verification commands.
