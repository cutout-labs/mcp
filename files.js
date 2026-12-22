import { lstat, open, realpath, link, unlink, rename, copyFile, constants } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import sharp from "sharp";

const formats = { png: "png", jpg: "jpeg", webp: "webp" };
const options = { limitInputPixels: 40_000_000, failOn: "error" };
// The API refuses larger source images.
const MAX_INPUT_PIXELS = 12_000_000;

const MAX_RESPONSE = 64 * 1024 * 1024;

async function readImage(response) {
  const size = Number(response.headers.get("content-length"));
  if (!response.body || size > MAX_RESPONSE) {
    await response.body?.cancel();
    throw Error("Expected an image of at most 64 MiB.");
  }
  const chunks = [];
  let total = 0;
  for await (const chunk of response.body) {
    total += chunk.length;
    if (total > MAX_RESPONSE) throw Error("Image exceeds 64 MiB.");
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, total);
}

// Prefer atomic publication. On volumes without links, copy exclusively:
// a concurrent creator must always win, even on the fallback path.
export async function publishNew(tmp, target, makeLink = link) {
  try { await makeLink(tmp, target); }
  catch (error) {
    if (!["ENOSYS", "ENOTSUP", "EOPNOTSUPP", "EPERM", "EXDEV"].includes(error.code)) throw error;
    await copyFile(tmp, target, constants.COPYFILE_EXCL);
  }
}

async function approvedReplacement(target) {
  const file = process.env.CUTOUTLABS_REPLACE_FILE;
  if (!file || !path.isAbsolute(file)) return false;
  try { return !path.relative(await realpath(file), target); }
  catch { return false; }
}

function confined(root, name) {
  const file = path.resolve(root, name);
  const relative = path.relative(root, file);
  if (!relative || relative === ".." || relative.startsWith(".." + path.sep) ||
      path.isAbsolute(relative) || relative.includes(":"))
    throw Error("Choose a file inside CUTOUTLABS_ROOT.");
  return file;
}

async function existing(file) {
  try { return await lstat(file); }
  catch (e) { if (e.code === "ENOENT") return null; throw e; }
}

async function validate(bytes, format, maxPixels) {
  const image = sharp(bytes, options);
  const meta = await image.metadata();
  if (meta.format !== formats[format] || (meta.pages ?? 1) !== 1)
    throw Error("Expected a single JPG, PNG or WebP matching the file type.");
  if (maxPixels && meta.width * meta.height > maxPixels)
    throw Error("Expected an image of at most 12 megapixels.");
  await image.stats();
}

export async function prepareFiles({ input_path, output_path, overwrite, format }) {
  const configured = process.env.CUTOUTLABS_ROOT;
  if (!configured || !path.isAbsolute(configured)) throw Error("Set CUTOUTLABS_ROOT to an approved absolute image folder.");
  const root = await realpath(configured);
  if (root === path.parse(root).root) throw Error("Choose a dedicated image folder.");
  let source, input;
  if (input_path) {
    source = confined(root, await realpath(confined(root, input_path)));
    const ext = path.extname(source).slice(1).toLowerCase().replace(/^jpeg$/, "jpg");
    if (!Object.hasOwn(formats, ext)) throw Error("Choose a JPG, PNG or WebP.");
    const info = await lstat(source);
    if (!info.isFile() || info.nlink !== 1 || info.size > 12 * 1024 * 1024)
      throw Error("Expected a regular image up to 12 MB.");
    const handle = await open(source, "r");
    try {
      const current = await handle.stat();
      if (current.ino !== info.ino || current.dev !== info.dev || current.size !== info.size)
        throw Error("Input changed.");
      input = await handle.readFile();
      if (input.length !== info.size) throw Error("Input changed.");
      await validate(input, ext, MAX_INPUT_PIXELS);
    } finally { await handle.close(); }
  }
  const file = confined(root, output_path ?? (source
    ? path.join(path.dirname(source), path.parse(source).name + "-no-bg." + format)
    : "cutout-" + Date.now() + "." + format));
  const parent = await realpath(path.dirname(file));
  const target = confined(root, path.join(parent, path.basename(file)));
  if (path.extname(target).slice(1).toLowerCase().replace(/^jpeg$/, "jpg") !== format)
    throw Error("Output extension must match format.");
  const before = await existing(target);
  if (before) {
    if (!before.isFile() || before.nlink !== 1 || (source && !path.relative(source, target)))
      throw Error("Unsafe output file.");
    if (!overwrite || !(await approvedReplacement(target)))
      throw Error("Output already exists. Choose a new name or approve this exact path in CUTOUTLABS_REPLACE_FILE and set overwrite.");
  }
  // Prove the destination is writable before spending a credit. Publish a
  // complete file only, using exclusive creation for new destinations.
  const tmp = path.join(parent, ".cutout-" + randomUUID());
  const handle = await open(tmp, "wx", 0o600);
  return {
    input, target, inputName: source && path.basename(source),
    async publish(response) {
      const mime = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase();
      if (mime !== "image/" + formats[format]) throw Error("Unexpected output type.");
      const bytes = await readImage(response);
      await validate(bytes, format);
      await handle.writeFile(bytes);
      await handle.close();
      if (await realpath(parent) !== parent) throw Error("Output folder changed.");
      if (!before) return publishNew(tmp, target);
      const now = await existing(target);
      if (!now || now.ino !== before.ino || now.dev !== before.dev || now.mtimeMs !== before.mtimeMs)
        throw Error("Output changed.");
      await rename(tmp, target);
    },
    async close() {
      await handle.close();
      await unlink(tmp).catch(e => { if (e.code !== "ENOENT") throw e; });
    },
  };
}
