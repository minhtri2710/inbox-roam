// The next question opens by itself after a pick: not under a finger that corrects it, and not for a double tap to answer.
import assert from "node:assert/strict";
import { it } from "node:test";
import { BROWSER_SKIP } from "@earendil-works/pi-roam/v1/testing";
import type { Question } from "../contract.ts";
import { button, CARD, type Cards, cards, wait } from "./page.node.ts";

const PHONE = { width: 380, height: 800, phone: true };
const WIDE = { width: 1280, height: 800, phone: false };
const four = (text: string, names: string): Question => ({
	text,
	kind: "choice",
	options: names.split(" ").map((label) => ({ label })),
});
const TWO = [four("First", "Alpha Bravo Charlie Delta"), four("Second", "Echo Foxtrot Golf Hotel")];

const on = (name: string, viewport: typeof PHONE, run: (page: Cards) => Promise<void>) =>
	it(name, { skip: BROWSER_SKIP, timeout: 110_000 }, async () => {
		const page = await cards(viewport);
		try {
			await run(page);
		} finally {
			await page.close();
		}
	});

on("takes a correction made before the next question opens", PHONE, async ({ browser, open, tap, centre, heads }) => {
	const lost: string[] = [];
	for (const held of [0, 50, 100, 200, 500]) {
		const { outcome } = await open(TWO);
		const [alpha, bravo] = [await centre("Alpha"), await centre("Bravo")];
		await tap(alpha);
		await wait(200);
		await tap(bravo, held);
		await wait(700);
		const now = (await heads()).join(" | ");
		if (now !== "First: 1 Bravo | > Second") lost.push(`held ${held} ms: ${now}`);
		if (held !== 200) continue;
		await wait(600);
		await tap(await centre("Send 1 of 2"));
		await browser.wait(`${CARD} === null`);
		assert.equal(await outcome(), "First: Bravo");
	}
	assert.deepEqual(lost, []);
});

on("answers only its own question by a double tap", PHONE, async ({ open, tap, centre, heads }) => {
	const wrong: string[] = [];
	for (const name of ["Alpha", "Bravo", "Charlie", "Delta"])
		for (const between of [80, 250, 330, 400, 500, 650, 800]) {
			const { outcome } = await open(TWO);
			const at = await centre(name);
			const before = performance.now();
			await tap(at);
			await wait(between - (performance.now() - before));
			await tap({ x: at.x + 5, y: at.y + 3 });
			await wait(700);
			const now = [await outcome(), ...(await heads())].join(" | ");
			if (now !== `open | First: 1 ${name} | > Second`) wrong.push(`${name}, ${between} ms: ${now}`);
		}
	assert.deepEqual(wrong, []);
});

on("answers only its own question by a double click", WIDE, async ({ open, mouse, centre, heads, picked }) => {
	for (const name of ["Alpha", "Bravo", "Charlie", "Delta"])
		for (const between of [150, 450, 800]) {
			await open(TWO);
			const at = await centre(name);
			await mouse("mouseMoved", at);
			for (const count of [1, 2]) {
				await mouse("mousePressed", at, count);
				await mouse("mouseReleased", at, count);
				await wait(count === 1 ? between : 700);
			}
			assert.deepEqual(await heads(), [`First: 1 ${name}`, "> Second"], `${between} ms`);
			assert.deepEqual(await picked(), []);
			// A click of its own on the same place counts.
			await mouse("mousePressed", at);
			await mouse("mouseReleased", at);
			await wait(100);
		}
});

on("refuses a press on the old place for 0.6 s from the opening, however often it comes", WIDE, async (page) => {
	const { browser, open, mouse, centre, picked } = page;
	await open(TWO);
	const at = await centre("Bravo");
	const click = async () => {
		await mouse("mousePressed", at);
		await mouse("mouseReleased", at);
	};
	await mouse("mouseMoved", at);
	await click();
	await browser.wait(`${button("Echo")} !== undefined`);
	const opened = performance.now();
	for (const after of [100, 300, 500]) {
		await wait(after - (performance.now() - opened));
		await click();
		assert.deepEqual(await picked(), [], `${after} ms`);
	}
	await wait(700 - (performance.now() - opened));
	await click();
	await wait(100);
	assert.deepEqual(await picked(), ["Echo"], "a press of its own");
});

/** Resolves as the second question opens. */
const opening = (page: Cards) => page.browser.wait(`${button("Echo")} !== undefined`);
/** Where `name` is now, without waiting for the card to stand still. */
const spot = (page: Cards, name: string) =>
	page.browser.evaluate<{ x: number; y: number }>(
		`(() => { const r = ${button(name)}.getBoundingClientRect(); return { x: r.x + Math.min(60, r.width / 2), y: r.y + r.height / 2 }; })()`,
	);

for (const [size, viewport] of Object.entries({ PHONE, WIDE }))
	on(`counts no press for 0.6 s after the next question opened by itself, ${size}`, viewport, async (page) => {
		const { open, tap, mouse, centre, heads, picked } = page;
		const press = async (at: { x: number; y: number }, held = 0) => {
			if (viewport.phone) return tap(at, held);
			await mouse("mouseMoved", at);
			await mouse("mousePressed", at);
			await wait(held);
			await mouse("mouseReleased", at);
		};
		const wrong: string[] = [];
		for (const name of ["Golf", "First", "Send 1 of 2", "Decline"])
			for (const [after, held] of [
				[0, 0],
				[250, 50],
				[450, 300],
			] as const) {
				const { outcome } = await open(TWO);
				await press(await centre("Alpha"));
				await opening(page);
				const at = await spot(page, name);
				await wait(after);
				await press(at, held);
				await wait(100);
				const ended = await outcome();
				if (ended !== "open") {
					wrong.push(`${name}, ${after} ms, held ${held}: ${ended}`);
					continue;
				}
				const now = [ended, ...(await heads()), ...(await picked())].join(" | ");
				const undo = await page.browser.evaluate<boolean>(`${button("Undo")} !== undefined`);
				if (undo || now !== "open | First: 1 Alpha | > Second")
					wrong.push(`${name}, ${after} ms, held ${held}: ${now}`);
			}
		assert.deepEqual(wrong, []);
		// The refused ones made it no longer.
		await open(TWO);
		await press(await centre("Alpha"));
		await opening(page);
		const start = performance.now();
		const golf = await spot(page, "Golf");
		for (const after of [150, 300, 450]) {
			await wait(after - (performance.now() - start));
			await press(golf);
		}
		await wait(640 - (performance.now() - start));
		assert.deepEqual(await picked(), []);
		await press(golf);
		await wait(100);
		assert.deepEqual(await picked(), ["Golf"], "the first press after it");
	});

on("takes a press at once on a question the person opened, and a key at any time", WIDE, async (page) => {
	const { browser, open, mouse, centre, picked, heads } = page;
	const press = async (at: { x: number; y: number }) => {
		await mouse("mouseMoved", at);
		await mouse("mousePressed", at);
		await mouse("mouseReleased", at);
	};
	await open(TWO);
	await press(await centre("Second"));
	await opening(page);
	await press(await spot(page, "Golf"));
	await wait(100);
	assert.deepEqual(await picked(), ["Golf"]);
	await open(TWO);
	await press(await centre("Alpha"));
	await opening(page);
	for (const type of ["keyDown", "keyUp"])
		await browser.call("Input.dispatchKeyEvent", { type, key: "3", text: type === "keyDown" ? "3" : "" });
	await wait(100);
	assert.deepEqual([await heads(), await picked()], [["First: 1 Alpha", "> Second"], ["Golf"]]);
});

on("opens the next question after a press that picked nothing", WIDE, async ({ open, mouse, centre, heads }) => {
	await open(TWO);
	const [alpha, bravo] = [await centre("Alpha"), await centre("Bravo")];
	await mouse("mousePressed", alpha);
	await mouse("mouseReleased", alpha);
	await wait(100);
	await mouse("mousePressed", bravo);
	await wait(500);
	assert.deepEqual(await heads(), ["> First", "Second: not answered"], "held back");
	// Let go beside the card.
	await mouse("mouseMoved", { x: 20, y: 300 });
	await mouse("mouseReleased", { x: 20, y: 300 });
	await wait(600);
	assert.deepEqual(await heads(), ["First: 1 Alpha", "> Second"]);
});

on("stays for the person's own words", PHONE, async ({ browser, open, tap, centre, heads }) => {
	const { outcome } = await open(TWO);
	const [alpha, own] = [await centre("Alpha"), await centre("Something else…")];
	await tap(alpha);
	await wait(150);
	await tap(own, 200);
	await wait(600);
	await browser.call("Input.insertText", { text: "Zulu" });
	await wait(500);
	assert.equal((await heads())[0], "> First");
	await tap(await centre("Send 1 of 2"));
	await browser.wait(`${CARD} === null`);
	assert.equal(await outcome(), "First: Zulu");
});
