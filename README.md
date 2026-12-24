# Fictionwick

[![English](https://cdn.jsdelivr.net/gh/liaowu-alex/talewick-community@aaaffae553370d6f031e9f66e384a90165c0519d/lang-en-active.svg)](#fictionwick "English") [![简体中文](https://cdn.jsdelivr.net/gh/liaowu-alex/talewick-community@aaaffae553370d6f031e9f66e384a90165c0519d/lang-zh.svg)](examples/README.zh-CN.md#fictionwick-中文短篇创作 "切换到简体中文") &nbsp; ![Node.js 22.13+ · Python 3.10+ · License AGPL-3.0-only](https://cdn.jsdelivr.net/gh/liaowu-alex/talewick-community@e3f615b2404f3501b3b30c5ed431096abe7729a2/badges.svg)

A local workspace for writing **Chinese short fiction**. Select a passage, ask AI for a different take and decide which lines belong in your story.

**Product website** · [fictionwick.com](https://fictionwick.com)<br>
**[Join the Discord community](https://discord.gg/ce2GZhk2EH)** · Share writing tips and give feedback in `#talewick`.

[Quick start](#quick-start) · [Full guide](README.en.md) · [Report an issue](https://github.com/liaowu-alex/talewick-community/issues)

![Reviewing a line in a Chinese short story. Switch between the original, a comparison and the revision before deciding whether to accept it.](https://cdn.jsdelivr.net/gh/liaowu-alex/talewick-community@e3f615b2404f3501b3b30c5ed431096abe7729a2/demo.gif)

[Demo · 8 s MP4](https://github.com/liaowu-alex/talewick-community/blob/e3f615b2404f3501b3b30c5ed431096abe7729a2/demo.mp4) · [Video and screenshot ZIP](https://github.com/liaowu-alex/talewick-community/archive/e3f615b2404f3501b3b30c5ed431096abe7729a2.zip)

**Original**  “She gripped the key, her knuckles turning white.”<br>
**Suggestion**  “She gripped the key, then slowly relaxed her hand.”

## Manuscript review

![A sample chapter in review mode. The original sentence is crossed out in red and the suggested change appears in green.](https://cdn.jsdelivr.net/gh/liaowu-alex/talewick-community@e3f615b2404f3501b3b30c5ed431096abe7729a2/workspace.jpg)

Loosening her grip changes the mood of the scene. You can keep the original, accept the change or revisit an earlier version. The walkthrough uses screenshots of the built-in review sample. The lines above are translated from Chinese.

**Developer preview.** The interface is in Chinese. [Read six example stories](examples/README.md) or [see the start screen](examples/workspace.png).

## Try a revision

Give the assistant a premise.

> Write a short story in Chinese. On his last day before retirement, a postman finds a letter addressed to him. The postmark is thirty years old. The handwriting is his daughter's.

When the draft is ready, select the paragraph where he opens the envelope. Try a specific request.

> Cut the sentence that explains how he feels. Show me what he does with the letter instead.

Compare the two passages and choose which to keep. If you edit while the model is writing, Fictionwick saves its suggestion separately. You can restore earlier versions and export your story as TXT or Markdown.

## Quick start

You'll need Node.js 22.13 or later with npm, Python 3.10 or later available as `python3`, and a model API that supports tool calling.

Fictionwick still uses the `talewick-community` repository, the `talewick-gui` directory, and the `TALEWICK_` prefix for environment variables.

```sh
git clone https://github.com/liaowu-alex/talewick-community.git
cd talewick-community/modules/product/talewick-gui
npm ci
cp .env.example .env.local
```

In `.env.local`, set `TALEWICK_API_BASE_URL`, `TALEWICK_MODEL`, and `TALEWICK_API_KEY` for your provider. Keep the file private. Then run the following commands in the same directory.

```sh
npm run build
npm start
```

Open [Fictionwick on your machine](http://127.0.0.1:4326). The reference library starts empty. You can write immediately or import your own TXT and Markdown files.

## Where your writing goes

The app runs locally. Drafting and review send prompts, manuscript text, and relevant references to your configured model provider. One story can incur charges for multiple requests.

Fictionwick stores project state in your browser and task files in `.local-runs/`. Back up both before clearing browser storage. See [storage and model calls](README.en.md#data-and-model-calls) for details.

## Contributing

Read the [contribution guide](CONTRIBUTING.en.md) and [development instructions](README.en.md#local-development). Please remove API keys and private writing from bug reports.

Original code is licensed under [AGPL-3.0-only](LICENSE). [Third-party materials](THIRD_PARTY_NOTICES.md) and [example stories](examples/README.md) have separate terms.
