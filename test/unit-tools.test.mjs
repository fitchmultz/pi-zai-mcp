import assert from "node:assert/strict";
import { chmod, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test as nodeTest } from "node:test";
import { renderCuratedResult, searchArgs, visionArgs, zreadArgs } from "../src/tools.ts";

nodeTest(
  "argument builders shape search, zread, and vision inputs and reject unknown actions",
  async (t) => {
    assert.deepEqual(searchArgs({ query: "current pi docs", content_size: "medium" }), {
      search_query: "current pi docs",
      search_domain_filter: undefined,
      search_recency_filter: undefined,
      content_size: "medium",
      location: undefined,
    });
    assert.equal(searchArgs({ query: "defaults" })["content_size"], "high");

    assert.deepEqual(
      zreadArgs({ action: "read_file", repo_name: "owner/repo", file_path: "a.ts" }),
      {
        repo_name: "owner/repo",
        file_path: "a.ts",
      },
    );
    assert.throws(
      () => zreadArgs({ action: "unknown", repo_name: "owner/repo" }),
      /Unsupported Zread action 'unknown'\./,
    );

    const cwd = await mkdtemp(join(tmpdir(), "zai-mcp-vision-paths-"));
    t.after(() => rm(cwd, { recursive: true, force: true }));
    await Promise.all([
      mkdir(join(cwd, "@captures"), { recursive: true }),
      mkdir(join(cwd, "captures"), { recursive: true }),
      mkdir(join(cwd, "screenshots"), { recursive: true }),
    ]);
    await Promise.all([
      writeFile(join(cwd, "@captures/error.png"), "literal"),
      writeFile(join(cwd, "captures/error.png"), "stripped"),
      writeFile(join(cwd, "screenshots/app.png"), "legacy"),
      writeFile(join(cwd, "expected.png"), "expected"),
      writeFile(join(cwd, "actual.png"), "actual"),
      writeFile(join(cwd, "demo.mp4"), "video"),
    ]);

    for (const [imageSource, expected] of /** @type {const} */ ([
      ["@captures/error.png", join(cwd, "@captures/error.png")],
      ["@screenshots/app.png", join(cwd, "screenshots/app.png")],
      ["@missing/error.png", join(cwd, "@missing/error.png")],
      ["@", join(cwd, "@")],
      ["HTTPS://public.example.invalid/fixture.png", "HTTPS://public.example.invalid/fixture.png"],
      ["@HTTPS://public.example.invalid/fixture.png", "HTTPS://public.example.invalid/fixture.png"],
    ])) {
      assert.deepEqual(
        visionArgs({ action: "analyze_image", image_source: imageSource, prompt: "p" }, cwd),
        { image_source: expected, prompt: "p" },
        imageSource,
      );
    }

    if (process.platform !== "win32" && process.getuid?.() !== 0) {
      const lockedDir = join(cwd, "@locked");
      await mkdir(lockedDir, { recursive: true });
      await mkdir(join(cwd, "locked"), { recursive: true });
      await writeFile(join(cwd, "locked/error.png"), "unrelated");
      await chmod(lockedDir, 0o000);
      try {
        assert.throws(
          () =>
            visionArgs(
              { action: "analyze_image", image_source: "@locked/error.png", prompt: "p" },
              cwd,
            ),
          /EACCES/,
        );
      } finally {
        await chmod(lockedDir, 0o700);
      }
    }

    assert.deepEqual(
      visionArgs(
        {
          action: "ui_diff_check",
          expected_image_source: "@expected.png",
          actual_image_source: "@actual.png",
          prompt: "compare",
        },
        cwd,
      ),
      {
        expected_image_source: join(cwd, "expected.png"),
        actual_image_source: join(cwd, "actual.png"),
        prompt: "compare",
      },
    );
    assert.deepEqual(
      visionArgs({ action: "analyze_video", video_source: "@demo.mp4", prompt: "summarize" }, cwd),
      { video_source: join(cwd, "demo.mp4"), prompt: "summarize" },
    );
    assert.throws(
      () => visionArgs({ action: "bogus_action", prompt: "no image_source needed to fail" }, cwd),
      /Unsupported vision action 'bogus_action'\./,
    );
  },
);

nodeTest("partial results show the running tool and its progress before content arrives", () => {
  const rendered = renderCuratedResult(
    {
      content: [],
      details: { server: "vision", tool: "analyze_video", progress: "Analyzing frame 2" },
    },
    { isPartial: true },
    { fg: (_color, text) => text },
    { isError: false, keyHint: (_key, desc) => desc },
  )
    .render(80)
    .join("\n");
  assert.match(rendered, /vision\/analyze_video/);
  assert.match(rendered, /Analyzing frame 2/);
});

nodeTest("deep JSON renders a bounded TUI preview when pretty-printing overflows", () => {
  const input = `${"[".repeat(15_000)}0${"]".repeat(15_000)}`;
  const rendered = renderCuratedResult(
    { content: [{ type: "text", text: input }] },
    {},
    { fg: (_color, text) => text },
    { isError: false, keyHint: (_key, desc) => desc },
  )
    .render(120)
    .join("\n");
  assert.equal(rendered.match(/\[/gu)?.length, 4_000);
  assert.match(rendered, /26001 more characters/);
});
