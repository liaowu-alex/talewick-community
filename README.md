# Fictionwick

A local AI writing workspace for **Chinese short fiction**. Try a different ending, compare it with your draft, and decide which version to keep.

[fictionwick.com](https://fictionwick.com) · [Quick start](#quick-start) · [Full guide](README.en.md) · [Chinese guide](examples/README.zh-CN.md) · [Join Discord](https://discord.gg/ce2GZhk2EH) · [Report an issue](https://github.com/liaowu-alex/talewick-community/issues)

[![Fictionwick illustrates how a draft changes as the writer reviews a suggested revision.](https://cdn.jsdelivr.net/gh/liaowu-alex/talewick-community@66b89030a56a1691e322948fd7e8e190318ff4cb/examples/overview.svg)](./examples/overview.svg)

**Developer preview.** The interface is in Chinese. [See the workspace](examples/workspace.png) or [read six stories](examples/README.md) created with Fictionwick.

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
