// No touch, resting mouse or keyboard focus moves an option of the card, so a press picks what it was aimed at.
import assert from "node:assert/strict";
import { it } from "node:test";
import { BROWSER_SKIP } from "@earendil-works/pi-roam/v1/testing";
import type { Question } from "../contract.ts";
import { button, CARD, type Cards, cards, wait } from "./page.node.ts";

const PHONE = { width: 380, height: 800, phone: true };
const WIDE = { width: 1280, height: 800, phone: false };
const LINES = Array.from({ length: 14 }, (_, line) => `- line ${line} of a longer sample`).join("\n");
const NAMES = ["Alpha", "Bravo", "Charlie", "Delta"];
const asked = (previews: readonly (string | undefined)[], kind: "choice" | "multi" = "choice"): Question => ({
	text: "Pick",
	kind,
	options: NAMES.map((label, row) => ({
		label,
		key: "abcd"[row]!,
		...(previews[row] ? { preview: previews[row] } : {}),
	})),
});
const MIXED = ["short", LINES, undefined, LINES];
const EQUAL = [LINES, LINES, LINES, LINES];
const NONE = [undefined, undefined, undefined, undefined];

const on = (name: string, viewport: typeof PHONE, run: (page: Cards) => Promise<void>) =>
	it(name, { skip: BROWSER_SKIP, timeout: 110_000 }, async () => {
		const page = await cards(viewport);
		try {
			await run(page);
		} finally {
			await page.close();
		}
	});

on("picks an option by the first tap, however long the finger stays", PHONE, async ({ open, tap, centre, picked }) => {
	const lost: string[] = [];
	const first = async (what: string, previews: typeof MIXED, held: number, name: string) => {
		await open([asked(previews)]);
		await tap(await centre(name), held);
		await wait(300);
		const now = await picked();
		if (now.join() !== name) lost.push(`${what}, ${name} held ${held} ms: ${now.join() || "nothing"}`);
	};
	for (const held of [0, 50, 100, 200]) for (const name of NAMES) await first("mixed", MIXED, held, name);
	for (const held of [0, 200])
		for (const name of ["Bravo", "Delta"]) {
			await first("equal", EQUAL, held, name);
			await first("none", NONE, held, name);
		}
	assert.deepEqual(lost, []);
});

on("picks each of several choices by one tap", PHONE, async ({ open, tap, centre, picked, layout }) => {
	await open([asked(MIXED, "multi")]);
	const before = await layout();
	for (const [row, held] of [0, 50, 100, 200].entries()) {
		await tap(await centre(NAMES[row]!), held);
		await wait(300);
		assert.deepEqual(await picked(), NAMES.slice(0, row + 1), `held ${held} ms`);
		assert.equal(await layout(), before);
	}
});

on("stands still under a resting mouse, and a click picks what is under it", WIDE, async (page) => {
	const { browser, open, places, centre, mouse, picked } = page;
	for (const [what, previews] of Object.entries({ MIXED, EQUAL }))
		for (const kind of ["choice", "multi"] as const) {
			await open([asked(previews, kind)]);
			const before = await places();
			for (const [row, name] of NAMES.entries()) {
				const at = await centre(name);
				await mouse("mouseMoved", at);
				// Each frame of half a second.
				const seen = await browser.evaluate<string[]>(
					`new Promise((done) => { const seen = new Set(); const end = performance.now() + 500; const look = () => { seen.add([...${CARD}.querySelectorAll("button[aria-pressed]")].map((one) => Math.round(one.parentElement.getBoundingClientRect().y)).join()); performance.now() < end ? requestAnimationFrame(look) : done([...seen]); }; look(); })`,
				);
				assert.deepEqual(seen, [before.join()], `${what}, ${kind}: the mouse rests on ${name}`);
				await mouse("mousePressed", at);
				await wait(row * 60);
				await mouse("mouseReleased", at);
				await wait(100);
				assert.deepEqual(await picked(), kind === "multi" ? NAMES.slice(0, row + 1) : [name], `${what}, ${kind}`);
			}
		}
});

on("stands still as the keyboard goes through it, at any width", WIDE, async ({ browser, open, still, layout }) => {
	const moved: string[] = [];
	for (const width of [1280, 1000, 860, 760, 700, 660, 620, 380]) {
		await browser.size({ width, height: 800, phone: false });
		await open([asked(MIXED), { text: "Then?", kind: "confirm" }]);
		await still();
		const before = await layout();
		await browser.evaluate(`${button("Pick")}.focus({ preventScroll: true })`);
		for (let stop = 0; stop <= NAMES.length; stop++) {
			await wait(80);
			const now = await layout();
			if (now !== before) moved.push(`${width}, stop ${stop}: ${before} to ${now}`);
			for (const type of ["keyDown", "keyUp"])
				await browser.call("Input.dispatchKeyEvent", { type, key: "Tab", code: "Tab", windowsVirtualKeyCode: 9 });
		}
	}
	assert.deepEqual(moved, []);
});

on("keeps no room that no preview needs, and shows one at a time", PHONE, async ({ browser, open, tap, centre }) => {
	const room = () => browser.evaluate<number>(`${CARD}.querySelector("section")?.offsetHeight ?? 0`);
	const text = () => browser.evaluate<string>(`${CARD}.querySelector("section").innerText`);
	await open([asked(["short a", "short b", "short c", "short d"])]);
	assert.ok((await room()) < 90, `short: ${await room()}`);
	assert.match(await text(), /short a/);
	assert.doesNotMatch(await text(), /short b/);
	await tap(await centre("Bravo"));
	await wait(200);
	assert.match(await text(), /short b/);
	assert.doesNotMatch(await text(), /short a/);
	await open([asked(MIXED)]);
	assert.ok((await room()) <= 200, `one long: ${await room()}`);
	await open([asked(NONE)]);
	assert.equal(await room(), 0);
});
