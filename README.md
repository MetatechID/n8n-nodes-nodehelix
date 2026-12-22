# n8n-nodes-nodehelix

Use DeepSeek, GLM, Seedream and Seedance in [n8n](https://n8n.io/) with one [NodeHelix](https://nodehelix.io/?utm_source=n8n&utm_medium=plugin) API key. NodeHelix is an OpenAI-compatible AI API by Metatech, paid per use with no subscription.

[![Watch: run an n8n AI Agent on DeepSeek in 5 steps](https://nodehelix.io/media/lp/n8n-deepseek.jpg)](https://youtu.be/6DxFltFgtrI)

Watch the 48-second walkthrough, or read the guides: [DeepSeek in n8n](https://nodehelix.io/lp/deepseek-n8n-dify-setup?utm_source=n8n&utm_medium=plugin) and [Seedance video in n8n](https://nodehelix.io/lp/seedance-n8n-automation?utm_source=n8n&utm_medium=plugin).

## Nodes

**NodeHelix**

| Resource | Operation | What it does |
|---|---|---|
| Text | Message a Model | Sends a message to a chat model and returns the answer |
| Image | Generate | Makes images from a prompt, or changes images you already have |
| Video | Generate | Makes a video, waits until it is ready and returns the MP4 |
| Video | Get | Returns the status and file of a video started earlier |

**NodeHelix Chat Model** plugs into the AI Agent and other AI nodes as their language model.

The model lists come from NodeHelix when you open them, so new models appear without an update.

## Installation

In n8n, open **Settings > Community Nodes > Install** and enter `n8n-nodes-nodehelix`. See the [n8n installation guide](https://docs.n8n.io/integrations/community-nodes/installation/).

This package is waiting for n8n's review. Until then, recent n8n versions only install it when the server is started with `N8N_UNVERIFIED_PACKAGES_ENABLED=true`. On n8n Cloud, use the workflow without the plugin below.

## Credentials

1. [Create a NodeHelix account](https://nodehelix.io/register?utm_source=n8n&utm_medium=plugin) and add balance.
2. Open AI Studio in the dashboard and create an API key. It starts with `nh_sk_`.
3. In n8n, create a **NodeHelix API** credential and paste the key. n8n checks it for free.

## Ready-made workflow: product photo to video

Fill in a form with a product name and a photo link, and get back a 5-second video that starts from your photo.

In n8n, open a new workflow, choose **Import from URL** and paste one of these:

**Built-in n8n nodes only.** Works on n8n Cloud and self-hosted. Uses a Bearer Auth credential with your NodeHelix key.

```
https://raw.githubusercontent.com/MetatechID/n8n-nodes-nodehelix/main/workflows/product-photo-to-video-no-plugin.json
```

**With this plugin.** Fewer steps.

```
https://raw.githubusercontent.com/MetatechID/n8n-nodes-nodehelix/main/workflows/product-photo-to-video.json
```

## Good to know

- Videos are charged per second and images per image. [Current prices](https://nodehelix.io/pricing?utm_source=n8n&utm_medium=plugin).
- Making a video usually takes a few minutes. If the step stops waiting, it shows the job ID: use **Video > Get** to fetch the video. Running **Generate** again makes and charges a new one, so leave *Retry On Fail* off for that step.
- A video that could not be made is refunded automatically.
- Keep *Download File* on and save the file in a later step, so you have your own copy.

## Resources

- [NodeHelix documentation](https://nodehelix.io/docs?utm_source=n8n&utm_medium=plugin)
- [Help: support@nodehelix.io](mailto:support@nodehelix.io)

## License

[MIT](LICENSE.md)
