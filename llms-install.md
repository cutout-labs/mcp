# Installing the Cutout Labs MCP server

These steps are for an AI agent (such as Cline) setting up this server for a user.

## 1. Get an API key

Have the user configure their API key privately in the client. Never ask for a key in chat. A key is available from https://www.cutoutlabs.com/account.

Ask the user to choose a dedicated existing folder for input and output files. Use its absolute path for `CUTOUTLABS_ROOT`, including for URL results. Do not grant access to an entire drive or home directory. Check that the installed version is at least 0.3.0 before relying on folder restrictions. Earlier releases do not enforce them.

## 2. Add the server

No clone or build is needed. The server runs from npm with `npx` and needs Node.js 20.9 or later (check with `node --version`).

Add this entry to the MCP settings file (for Cline, `cline_mcp_settings.json`), letting the user replace both placeholders privately:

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

Keep any servers already in the file.

## 3. Check that it works

Call the `get_quota` tool. It should reply with the number of monthly API calls remaining. If it says `CUTOUTLABS_API_KEY is not set` or `Invalid API key`, check the key in the settings file and restart the server.

Quota lookup alone does not test folder access. With permission, try a single JPG, PNG or WebP inside the approved folder with a new output name. This consumes one image on success.

## Using it

Use a fresh destination by default. Replacement requires the operator to set `CUTOUTLABS_REPLACE_FILE` to the exact absolute target before starting the server and approve `overwrite: true`. Clear that setting and restart afterwards.

- `remove_background` takes exactly one of `input_path` (a local JPG, PNG or WebP up to 12 MiB and 12 MP) or `image_url`, and saves a transparent PNG next to the input by default. Optional: `output_path`, `size`, `format`, `bg_color`, `crop`, `crop_margin`, `scale`, `position`, `roi`, `clean_edges`, `overwrite`. For a marketplace-style product photo, use `bg_color` `ffffff`, `format` `jpg`, `scale` `86%` and `position` `center`.
- `get_quota` returns the calls left this month. The quota resets on the 1st of each month at 00:00 UTC.
