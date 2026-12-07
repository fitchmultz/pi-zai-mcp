# Using GLM models with Pi

[Back to the README](../README.md)

Pi owns coding-model selection, reasoning, streaming, and history; `pi-zai-mcp` adds Z.AI research and vision tools alongside it. Check [Z.AI's Pi guide](https://docs.z.ai/devpack/tool/pi) and [Coding Plan overview](https://docs.z.ai/devpack/overview) for current model availability and pricing.

## Recommended Pi setup

Authenticate via `/login` → ZAI or `ZAI_API_KEY`, then select `zai/glm-5.3` (text coding) or `zai/glm-5.3-flash` (multimodal image input + lower-latency coding):

```bash
pi --model zai/glm-5.3 --thinking max
pi --model zai/glm-5.3-flash --thinking max
```

- **Reasoning:** Z.AI recommends `max` for coding (`high`/`low` trade depth for latency). GLM-5.3 requires thinking enabled; do not send `thinking.type: "disabled"` or `"none"`.
- **Sampling & continuity:** Keep vendor defaults (`temperature: 1`, `top_p: 0.95`) and preserve native reasoning blocks across tool turns so Z.AI reasoning continuity and prefix caching work.
- **Endpoints:** Built-in `zai` targets the Coding Plan endpoint (`https://api.z.ai/api/coding/paas/v4`); pay-as-you-go uses `https://api.z.ai/api/paas/v4`. Model endpoint overrides do not affect MCP service URLs, and `z_ai_vision` calls the vendor's standard endpoint with MCP headers separately from native Flash image input.

To set per-model default thinking in `settings.json`:

```json
{
  "modelThinkingLevels": {
    "zai/glm-5.3": "max",
    "zai/glm-5.3-flash": "max",
    "zai/glm-5.3-highspeed": "max"
  }
}
```
