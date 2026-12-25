// link.mjs in a folder of its own, with an `npm` whose global folder holds no Pi Roam.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { cp, lstat, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { it } from "node:test";
import { fileURLToPath } from "node:url";

it("fails without a Pi Roam to link, instead of leaving links to nothing", async () => {
	const dir = await mkdtemp(join(tmpdir(), "inbox-link-"));
	try {
		await cp(fileURLToPath(new URL("../link.mjs", import.meta.url)), join(dir, "link.mjs"));
		await mkdir(join(dir, "bin"));
		await writeFile(join(dir, "bin/npm"), `#!/bin/sh\necho "${dir}/global"\n`, { mode: 0o755 });
		const env = { ...process.env, PATH: `${join(dir, "bin")}${delimiter}${process.env.PATH}` };
		const { status, stderr } = spawnSync(process.execPath, [join(dir, "link.mjs")], { env, encoding: "utf8" });
		assert.notEqual(status, 0);
		assert.match(stderr, /npm install -g @earendil-works\/pi-roam/);
		await assert.rejects(lstat(join(dir, "node_modules/@earendil-works/pi-roam")));
	} finally {
		await rm(dir, { recursive: true, force: true });
	}
});
