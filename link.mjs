// Links the Pi Roam installed on this machine, and the packages its pages run on, for the types and the tests. A copy
// inside this folder would not do: a server refuses a plugin that holds other plugins.
import { execSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, symlinkSync } from "node:fs";
import { dirname, join } from "node:path";

const modules = join(import.meta.dirname, "node_modules");
const roam = join(execSync("npm root -g", { encoding: "utf8" }).trim(), "@earendil-works/pi-roam");
const link = (name, target) => {
	if (!existsSync(target)) throw new Error(`${target} is missing: run npm install -g @earendil-works/pi-roam`);
	const path = join(modules, name);
	mkdirSync(dirname(path), { recursive: true });
	rmSync(path, { recursive: true, force: true });
	symlinkSync(target, path);
};
link("@earendil-works/pi-roam", roam);
for (const name of ["@earendil-works/elanor-markdown", "@earendil-works/elanor-react", "@types/react", "react"])
	link(name, join(roam, "node_modules", name));
