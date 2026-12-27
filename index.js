#!/usr/bin/env node
import { prepareFiles } from "./files.js";
import { createRequire } from "node:module";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";

const API_URL = (
  process.env.CUTOUTLABS_API_URL ?? "https://api.cutoutlabs.com"
).replace(/\/$/, "");
const API_KEY = process.env.CUTOUTLABS_API_KEY;
const SIGNUP_URL = "https://www.cutoutlabs.com/background-removal-api";
const text = (value) => ({ content: [{ type: "text", text: value }] });
const failure = (value) => ({ ...text(value), isError: true });
const missingKey = () =>
  failure(
    `CUTOUTLABS_API_KEY is not set. Get a free key at ${SIGNUP_URL} and add it to this server's env.`,
  );

async function errorMessage(response) {
  const body = await response.json().catch(() => undefined);
  return (
    body?.errors?.[0]?.title ?? `Request failed with HTTP ${response.status}.`
  );
}

const { version } = createRequire(import.meta.url)("./package.json");

const server = new McpServer({
  name: "cutoutlabs",
  title: "Cutout Labs",
  version,
});

server.registerTool(
  "remove_background",
  {
    title: "Remove image background",
    description:
      "Remove the background from a local image file or an image URL and save the result to disk. Returns the saved file path. Provide exactly one of input_path or image_url. For a marketplace-style product photo (Amazon, Etsy, Shopify, eBay), use bg_color ffffff, format jpg, scale 86% and position center: the product is centred on pure white and fills 86% of the frame, keeping the photo's aspect ratio. When several objects or a person and a product appear together, the model may keep or drop some of them (for example a hand holding a product); use roi to restrict the subject area. Parts of a subject hidden behind something else cannot be recovered.",
    inputSchema: {
      input_path: z
        .string()
        .optional()
        .describe("Path to a local JPG, PNG or WebP image (max 12 MiB and 12 MP)."),
      image_url: z
        .string()
        .url()
        .optional()
        .describe("Public http(s) URL of the source image."),
      output_path: z
        .string()
        .optional()
        .describe(
          "Where to save the result. Defaults to '<input name>-no-bg.<ext>' next to the input, or CUTOUTLABS_ROOT for URLs.",
        ),
      size: z
        .enum(["preview", "medium", "hd", "full"])
        .default("full")
        .describe(
          "preview ≈ 0.25 MP, medium 1.5 MP, hd 4 MP, full up to 12 MP, with a 10 MP cap for transparent PNG. Output never exceeds the input resolution.",
        ),
      format: z.enum(["png", "webp", "jpg"]).default("png"),
      bg_color: z
        .string()
        .optional()
        .describe(
          "Background colour such as ffffff or white. Omit for transparency.",
        ),
      crop: z
        .boolean()
        .default(false)
        .describe("Crop the output to the subject."),
      crop_margin: z
        .string()
        .optional()
        .describe(
          "Space kept around the subject when crop is true, in px or % of the subject: one value for all sides, or 'top right bottom left', e.g. '10%'.",
        ),
      scale: z
        .string()
        .optional()
        .describe(
          "Resize the subject relative to the output, e.g. '86%' to fill 86% of the frame. The subject is centred unless position is set.",
        ),
      position: z
        .string()
        .optional()
        .describe(
          "Place the subject: 'center', or horizontal and vertical offsets in %, e.g. '50% 100%' to sit it at the bottom.",
        ),
      roi: z
        .string()
        .optional()
        .describe(
          "Region of interest as 'x1 y1 x2 y2' in px or %, e.g. '20% 10% 80% 95%'. Only the subject inside this box is kept.",
        ),
      clean_edges: z
        .boolean()
        .default(false)
        .describe(
          "Remove coloured fringes from the old background in hair, fur, and soft edges.",
        ),
      overwrite: z
        .boolean()
        .default(false)
        .describe("Replace only the exact file preapproved via CUTOUTLABS_REPLACE_FILE."),
    },
    annotations: { destructiveHint: true, openWorldHint: true },
  },
  async ({
    input_path,
    image_url,
    output_path,
    size,
    format,
    bg_color,
    crop,
    crop_margin,
    scale,
    position,
    roi,
    clean_edges,
    overwrite,
  }) => {
    if (!API_KEY) return missingKey();
    if (Boolean(input_path) === Boolean(image_url))
      return failure("Provide exactly one of input_path or image_url.");

    let files;
    try {
      files = await prepareFiles({ input_path, output_path, overwrite, format });
    } catch (error) {
      return failure(error.message);
    }
    try {
      const form = new FormData();
      if (files.input) form.append("image_file", new Blob([files.input]), files.inputName);
      else form.append("image_url", image_url);
      form.append("size", size);
      form.append("format", format);
      form.append("crop", String(crop));
      form.append("clean_edges", String(clean_edges));
      if (roi) form.append("roi", roi);
      if (bg_color) form.append("bg_color", bg_color);
      if (crop_margin) form.append("crop_margin", crop_margin);
      if (scale) form.append("scale", scale);
      if (position) form.append("position", position);

      const response = await fetch(`${API_URL}/v1.0/removebg`, {
        method: "POST",
        headers: { "X-Api-Key": API_KEY },
        redirect: "error",
        body: form,
        signal: AbortSignal.timeout(180_000),
      });
      if (!response.ok) return failure(await errorMessage(response));

      await files.publish(response);
      const target = files.target;
      const width = response.headers.get("x-width");
      const height = response.headers.get("x-height");
      const remaining = response.headers.get("x-quota-remaining");
      return text(
        `Saved ${target}${width && height ? ` (${width}×${height})` : ""}. ${remaining ?? "?"} monthly API calls remaining.`,
      );
    } finally {
      await files.close();
    }
  },
);

server.registerTool(
  "get_quota",
  {
    title: "Check remaining monthly API calls",
    description:
      "Return the remaining remove_background calls in this API key’s monthly allowance. This check does not consume an image credit. The quota resets on the 1st of each month at 00:00 UTC.",
    annotations: { readOnlyHint: true },
  },
  async () => {
    if (!API_KEY) return missingKey();
    const response = await fetch(`${API_URL}/v1.0/account`, {
      headers: { "X-Api-Key": API_KEY },
      redirect: "error",
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) return failure(await errorMessage(response));
    const body = await response.json();
    // remove.bg-compatible free_calls is the remaining allowance, on any plan.
    return text(
      `${body.data.attributes.api.free_calls} monthly API calls remaining. Resets on the 1st at 00:00 UTC.`,
    );
  },
);

await server.connect(new StdioServerTransport());
