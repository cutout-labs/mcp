# @cutoutlabs/mcp

[![cutout-labs/mcp MCP server](https://glama.ai/mcp/servers/cutout-labs/mcp/badges/score.svg)](https://glama.ai/mcp/servers/cutout-labs/mcp)

MCP server for [Cutout Labs](https://www.cutoutlabs.com). It lets AI agents remove image backgrounds from local files or URLs and saves local cutouts beside their inputs and URL results in the approved folder.

## Upgrading to 0.3.0

Local image tools now require an approved folder. Older npm versions do not enforce this boundary. Check the version your client runs before relying on it. To test this checkout before publication, install dependencies and use `node` with the absolute path to `index.js` instead of the npx command and arguments below.

## Setup

1. Get a free API key at https://www.cutoutlabs.com/background-removal-api
2. Use Node.js 20.9 or later. Create a dedicated folder for images and replace the example path with its absolute path. On Windows you can use forward slashes, such as `C:/Cutouts`.
3. Add the server to your private client settings. If using the plugin manifest, supply both environment variables through the host. Keep keys out of chat and source control.

```json
{
  "mcpServers": {
    "cutoutlabs": {
      "command": "npx",
      "args": ["-y", "@cutoutlabs/mcp"],
      "env": { "CUTOUTLABS_API_KEY": "your-key", "CUTOUTLABS_ROOT": "/absolute/path/to/images" }
    }
  }
}
```

No local install? Use the hosted server instead: `https://api.cutoutlabs.com/mcp` with the header `Authorization: Bearer your-key`. The hosted server takes image URLs or base64 and returns the image inline.

## Try it on Glama

Cutout Labs is listed on [Glama](https://glama.ai/mcp/servers/cutout-labs/mcp). There you can browse the server's tools, check its quality score and try it online with the [MCP Inspector](https://glama.ai/mcp/inspector) before installing it.

## Tools

- `remove_background`: `input_path` or `image_url`, plus optional `output_path`, `size` (`preview`, `medium`, `hd`, `full`), `format` (`png`, `webp`, `jpg`), `bg_color`, `crop`, `crop_margin` (space around the subject when cropping), `scale` (subject size relative to the frame, e.g. `86%`), `position` (`center` or `x% y%`), `roi` (keep only the subject inside `x1 y1 x2 y2`), `clean_edges` (remove coloured fringes), `overwrite`. Saves the result and returns its path.
- `get_quota`: remaining calls in your API key’s monthly allowance. The check does not consume an image credit. The quota resets on the 1st of each month at 00:00 UTC.

### Marketplace-style product photos

For Amazon, Etsy, Shopify or eBay listings, ask for `bg_color: "ffffff"`, `format: "jpg"`, `scale: "86%"` and `position: "center"`. The product is centred on pure white and fills 86% of the frame, keeping the photo's aspect ratio. Check each marketplace's current image rules for your category. For fixed square sizes, use the listing presets in the [web editor](https://www.cutoutlabs.com).

The local server uses Sharp for full image decoding. Allow npm to install optional native packages for your platform. Output is limited to 64 MiB. Files are private by default. On drives without hard links, exclusive copying protects existing files but a new file may be visible while copying.

## Limits

Inputs up to 12 MiB and 12 MP. The free API plan allows 150 images per calendar month per key and 10 requests per minute, shared across the MCP server and REST API. The web editor has a separate free daily allowance. See [pricing](https://www.cutoutlabs.com/pricing) for current limits and plan availability.

## License

MIT

## Local file permissions

Set `CUTOUTLABS_ROOT` to a dedicated, existing absolute directory you control. Use a private workspace without untrusted writers. Relative paths start there, including URL outputs. Only regular, decodable single-frame JPG, PNG and WebP inputs up to 12 MiB and 12 MP are accepted. Output extensions must match the selected format.

Choose a fresh filename. For intentional replacement, the operator must set `CUTOUTLABS_REPLACE_FILE` to the exact absolute output path before starting the server and also approve `overwrite: true` in the tool call. Remove the variable and restart after use. Existing destinations are checked before the API request. Failures after processing, including a full disk, can still consume quota.
