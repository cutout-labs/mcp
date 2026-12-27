import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import { prepareFiles, publishNew } from "../files.js";

test("local checks and exclusive output", async t => {
  const root = await mkdtemp(path.join(tmpdir(), "cutout-"));
  process.env.CUTOUTLABS_ROOT = root;
  t.after(() => rm(root, { recursive: true, force: true }));
  const png = await sharp({create:{width:2,height:2,channels:3,background:"red"}}).png().toBuffer();
  const args = { input_path:"in.png", output_path:"out.png", format:"png" };
  const output = path.join(root, "out.png");
  await writeFile(path.join(root, "in.png"), "invalid");
  await assert.rejects(prepareFiles(args));
  await writeFile(path.join(root, "in.png"), png);
  await assert.rejects(prepareFiles({...args, output_path:"../other.png"}));
  const files = await prepareFiles(args);
  const response = () => new Response(png, {headers:{"content-type":"image/png"}});
  await writeFile(output,"keep");
  await assert.rejects(files.publish(response()));
  await files.close();
  assert.equal(await readFile(output,"utf8"),"keep");
  await assert.rejects(prepareFiles(args), /exists/);
  await assert.rejects(prepareFiles({...args, overwrite:true}), /exists/);
  process.env.CUTOUTLABS_REPLACE_FILE = path.join(root, "missing.png");
  await assert.rejects(prepareFiles({...args, overwrite:true}), /already exists/);
  process.env.CUTOUTLABS_REPLACE_FILE = output;
  const replacement = await prepareFiles({...args, overwrite:true});
  await replacement.publish(new Response(png,{headers:{"Content-Type":"Image/PNG; test=1"}}));
  await replacement.close();
  assert.deepEqual(await readFile(output), png);
});

test("exclusive copy fallback and bounded response", async t => {
  const root = await mkdtemp(path.join(tmpdir(), "cutout-drive-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  process.env.CUTOUTLABS_ROOT = root;
  const tmp = path.join(root, "tmp");
  const dest = path.join(root, "copy");
  const unsupported = async () => { throw Object.assign(Error(), {code:"ENOTSUP"}); };
  await writeFile(tmp, "first");
  await publishNew(tmp, dest, unsupported);
  await writeFile(tmp, "second");
  await assert.rejects(publishNew(tmp, dest, unsupported), {code:"EEXIST"});
  assert.equal(await readFile(dest, "utf8"), "first");
  const output = await prepareFiles({format:"png", output_path:"image.png"});
  try {
    const headers = {"content-type":"image/png"};
    await assert.rejects(output.publish(new Response("x", {headers:{...headers,"content-length":"999999999"}})), /64 MiB/);
    const chunk = new Uint8Array(1024 * 1024);
    let cancelled = false;
    const stream = new ReadableStream({pull(c){ c.enqueue(chunk); },cancel(){ cancelled = true; }});
    await assert.rejects(output.publish(new Response(stream,{headers})), /64 MiB/);
    assert.ok(cancelled);
  } finally { await output.close(); }
});

test("a destination conflict never reaches the metered endpoint", async t => {
  const { createServer } = await import("node:http");
  const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
  const { StdioClientTransport } = await import("@modelcontextprotocol/sdk/client/stdio.js");
  const root = await mkdtemp(path.join(tmpdir(), "cutout-server-"));
  const png = await sharp({create:{width:2,height:2,channels:3,background:"blue"}}).png().toBuffer();
  let calls = 0;
  const api = createServer((req, res) => {
    calls++;
    res.writeHead(200, {"Content-Type":"image/png"});
    res.end(png);
  });
  await new Promise(resolve => api.listen(0, "127.0.0.1", resolve));
  const client = new Client({name:"local-test",version:"1.0.0"});
  t.after(async () => {
    await client.close();
    api.close();
    await rm(root, { recursive:true, force:true });
  });
  await client.connect(new StdioClientTransport({command:process.execPath,args:["index.js"],env:{
    CUTOUTLABS_API_KEY:"mock", CUTOUTLABS_ROOT:root,
    CUTOUTLABS_API_URL:"http://127.0.0.1:" + api.address().port,
  }}));
  await writeFile(path.join(root,"photo.png"),png);
  const call = () => client.callTool({name:"remove_background",arguments:{input_path:"photo.png"}});
  assert.ok(!(await call()).isError);
  assert.equal(calls,1);
  assert.equal((await call()).isError,true);
  assert.equal(calls,1);
});


test("quota uses the API key's monthly allowance without making a removal request", async t => {
  const { createServer } = await import("node:http");
  const { Client } = await import("@modelcontextprotocol/sdk/client/index.js");
  const { StdioClientTransport } = await import("@modelcontextprotocol/sdk/client/stdio.js");
  const requests = [];
  const api = createServer((req, res) => {
    requests.push({ method: req.method, url: req.url, key: req.headers["x-api-key"] });
    res.writeHead(200, {"Content-Type":"application/json"});
    res.end(JSON.stringify({data:{attributes:{api:{free_calls:1997}}}}));
  });
  await new Promise(resolve => api.listen(0, "127.0.0.1", resolve));
  const client = new Client({name:"quota-test",version:"1.0.0"});
  t.after(async () => {
    await client.close();
    api.close();
  });
  await client.connect(new StdioClientTransport({command:process.execPath,args:["index.js"],env:{
    CUTOUTLABS_API_KEY:"mock",
    CUTOUTLABS_API_URL:"http://127.0.0.1:" + api.address().port,
  }}));
  const { tools } = await client.listTools();
  const quota = tools.find(tool => tool.name === "get_quota");
  assert.match(quota.description, /monthly allowance/);
  assert.match(quota.description, /does not consume an image credit/);
  assert.equal(quota.annotations.readOnlyHint, true);
  const result = await client.callTool({name:"get_quota",arguments:{}});
  assert.ok(!result.isError);
  assert.equal(result.content[0].text, "1997 monthly API calls remaining. Resets on the 1st at 00:00 UTC.");
  assert.deepEqual(requests, [{method:"GET",url:"/v1.0/account",key:"mock"}]);
});
