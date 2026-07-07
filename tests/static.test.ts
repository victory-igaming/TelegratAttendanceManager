import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import express from "express";
import { serveStatic } from "../server/static";

test("Express 5 production fallback serves the SPA without wildcard route errors", async () => {
  const originalDirectory = process.cwd();
  const directory = await mkdtemp(join(tmpdir(), "attendance-static-"));
  await mkdir(join(directory, "dist", "public"), { recursive: true });
  await writeFile(join(directory, "dist", "public", "index.html"), "<html><body>Attendance SPA</body></html>");

  process.chdir(directory);
  const app = express();
  serveStatic(app);
  const server = app.listen(0, "127.0.0.1");

  try {
    await new Promise<void>((resolve) => server.once("listening", resolve));
    const address = server.address();
    assert.ok(address && typeof address === "object");
    const response = await fetch(`http://127.0.0.1:${address.port}/unknown/client/route`);
    assert.equal(response.status, 200);
    assert.match(await response.text(), /Attendance SPA/);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    process.chdir(originalDirectory);
    await rm(directory, { recursive: true, force: true });
  }
});
