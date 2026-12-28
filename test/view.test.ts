// On a phone the open question's heading and its first option are in view: as the card appears, and as a question opens.
import assert from "node:assert/strict";
import { it } from "node:test";
import { BROWSER_SKIP } from "@earendil-works/pi-roam/v1/testing";
import type { Question } from "../contract.ts";
import { button, CARD, type Cards, cards, wait } from "./page.node.ts";

const PHONE = { width: 380, height: 800, phone: true };
const LINES = Array.from({ length: 14 }, (_, line) => `- line ${line} of a longer sample`).join("\n");
const asked = (text: string, names: string, previews: readonly (string | undefined)[] = []): Question => ({
	text,
	kind: "choice",
	options: names.split(" ").map((label, row) => ({ label, ...(previews[row] ? { preview: previews[row] } : {}) })),
});
const MIXED = ["short", LINES, undefined, LINES];
const ONE = [asked("First", "Alpha Bravo Charlie Delta", MIXED)];
const THREE = [...ONE, asked("Second", "Echo Foxtrot Golf Hotel", MIXED), asked("Third", "India Juliet")];

const on = (name: string, run: (page: Cards) => Promise<void>) =>
	it(name, { skip: BROWSER_SKIP, timeout: 110_000 }, async () => {
		const page = await cards(PHONE);
		try {
			await run(page);
		} finally {
			await page.close();
		}
	});
/** Loads the page again, from the conversation's end: Pi puts a page back where it was. */
const ready = async (page: Cards) => {
	const { browser } = page;
	await toEnd(page);
	await wait(400);
	await browser.reload();
	await browser.wait(`${CARD} !== null`);
};
/** What of the open question can be pressed: its heading, then its options. */
const inView = ({ browser }: Cards) =>
	browser.evaluate<string>(
		`(() => { const head = ${CARD}.querySelector("button[aria-expanded=true]"); return [head, ...${CARD}.querySelectorAll("button[aria-pressed]")].filter((one) => { const r = one.getBoundingClientRect(); return [r.top + 2, r.bottom - 2].every((y) => one.contains(document.elementFromPoint(r.x + 60, y))); }).map((one) => one.querySelectorAll("span")[1].textContent).join(" "); })()`,
	);
const toEnd = ({ browser }: Cards) =>
	browser.evaluate(
		`(() => { let at = ${CARD}; while (!(at.scrollHeight > at.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(at).overflowY))) at = at.parentElement; at.scrollTop = at.scrollHeight; })()`,
	);

on("shows the open question from its heading as the card appears", async (page) => {
	for (const questions of [ONE, THREE]) {
		await page.open(questions);
		for (const when of ["opened", "loaded again"]) {
			assert.match(await inView(page), /^First Alpha Bravo Charlie Delta/, `${questions.length} questions, ${when}`);
			await ready(page);
			await wait(900);
		}
	}
});

on("shows a question from its heading as it opens, by itself, by a tap and by a key", async (page) => {
	const { browser, open, tap, centre } = page;
	const open2 = {
		itself: async () => tap(await centre("Delta")),
		tap: async () => tap(await centre("Second")),
		key: () =>
			browser.evaluate(`${CARD}.focus({ preventScroll: true })`).then(() =>
				browser.call("Input.dispatchKeyEvent", {
					type: "rawKeyDown",
					key: "ArrowDown",
					windowsVirtualKeyCode: 40,
				}),
			),
	};
	for (const [how, act] of Object.entries(open2)) {
		await open(THREE);
		await toEnd(page);
		await wait(300);
		await act();
		await browser.wait(`${button("Echo")} !== undefined`);
		await wait(900);
		assert.match(await inView(page), /^Second Echo/, how);
	}
});

on("has moved for the last time as a question opened by itself, before a press counts", async (page) => {
	const { browser, open, tap, centre } = page;
	const late: string[] = [];
	for (const from of ["the end", "its own place"])
		for (const name of ["Alpha", "Bravo", "Delta"]) {
			await open(THREE);
			if (from === "the end") await toEnd(page);
			await wait(300);
			const at = await centre(name);
			// Every frame from the opening on: when an option last moved, and each place of the heading.
			await browser.evaluate(
				`(() => { window.moved = undefined; let opened, last; const places = []; const look = () => { const now = performance.now(); const card = ${CARD}; const head = card.querySelectorAll("button[aria-expanded]")[1]; if (head.ariaExpanded === "true") { opened ??= now; const y = [head, ...card.querySelectorAll("button[aria-pressed]")].map((one) => Math.round(one.getBoundingClientRect().top)).join(); if (y !== last) places.push([Math.round(now - opened), Number(y.split(",")[0])]); last = y; if (now - opened > 1500) { window.moved = places; return; } } requestAnimationFrame(look); }; look(); })()`,
			);
			await tap(at);
			await browser.wait("window.moved !== undefined");
			const places = await browser.evaluate<[number, number][]>("window.moved");
			console.log("MOVED", from, name, JSON.stringify(places));
			if (places.at(-1)![0] > 50) late.push(`${name}, from ${from}: ${JSON.stringify(places)}`);
			assert.match(await inView(page), /^Second Echo/, `${name}, from ${from}`);
		}
	assert.deepEqual(late, []);
});

on("stays where the page goes after a question opened by itself", async (page) => {
	const { browser, open, tap, centre } = page;
	await open(THREE);
	await tap(await centre("Alpha"));
	await browser.wait(`${button("Echo")} !== undefined`);
	await toEnd(page);
	await wait(50);
	assert.deepEqual(await moves(page, 1200), [0, 0]);
});

on("picks nothing but what was under the finger as it went down, around the card's own move", async (page) => {
	const { browser, open, picked, tap } = page;
	await open(ONE);
	const wrong: string[] = [];
	const lost: string[] = [];
	const places = new Set<string>();
	for (const after of [0, 100, 200, 260, 300, 340, 450, 600])
		for (const held of [0, 50, 100, 200]) {
			await browser.evaluate(
				"Object.keys(localStorage).filter((key) => key.includes('card-drafts')).forEach((key) => localStorage.removeItem(key))",
			);
			await ready(page);
			await wait(after);
			await browser.evaluate(
				`window.addEventListener("pointerdown", (event) => { window.under = event.target.closest("button[aria-pressed]")?.querySelectorAll("span")[1].textContent ?? ""; }, { capture: true, once: true })`,
			);
			await tap({ x: 100, y: 250 }, held);
			await wait(700);
			const under = await browser.evaluate<string>("window.under ?? ''");
			const now = (await picked()).join();
			places.add(under);
			if (now !== "" && now !== under) wrong.push(`${after} ms, held ${held}: ${now} instead of ${under}`);
			if (now === "" && under !== "") lost.push(`${after} ms, held ${held}: ${under}`);
		}
	console.log("LOST", lost.length, JSON.stringify(lost), "UNDER", [...places].join());
	assert.deepEqual(wrong, []);
	assert.deepEqual(lost, []);
	assert.ok(places.size > 1, "taps before and after the move");
});

/** How often the page's scroll position changed in the next `ms`, and by how much in all. */
const moves = ({ browser }: Cards, ms: number) =>
	browser.evaluate<[number, number]>(
		`new Promise((done) => { const y = () => Math.round(${CARD}.getBoundingClientRect().top); let last = y(), times = 0; const first = last, end = performance.now() + ${ms}; const look = () => { const now = y(); if (now !== last) times++; last = now; performance.now() < end ? requestAnimationFrame(look) : done([times, last - first]); }; look(); })`,
	);

on("moves once, and not after the person did anything", async (page) => {
	const { browser, open } = page;
	await open(ONE);
	const after = async (act?: () => Promise<unknown>) => {
		await ready(page);
		await wait(150);
		await act?.();
		return (await moves(page, 1200))[0];
	};
	assert.equal(await after(), 1, "by itself");
	assert.equal(
		await after(() =>
			browser.call("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "Shift", windowsVirtualKeyCode: 16 }),
		),
		0,
		"a key",
	);
	assert.equal(await after(() => page.tap({ x: 190, y: 640 })), 0, "a touch");
});

on("leaves who writes a message or reads further up where they are", async (page) => {
	const { browser, open } = page;
	const top = () => browser.evaluate<number>(`Math.round(${CARD}.getBoundingClientRect().top)`);
	const COMPOSER = "document.querySelector('textarea, [contenteditable=true]')";
	await open(ONE);
	assert.ok((await top()) > 0, "its start is in view, with nothing written");
	await open(ONE, async () => {
		await browser.evaluate(`${COMPOSER}.focus()`);
		await browser.call("Input.insertText", { text: "Wait" });
	});
	assert.ok((await top()) < 0, `writing: ${await top()}`);
	await open(ONE, () => browser.swipe(370, 200, 370, 600));
	assert.ok((await top()) > 700, `reading: ${await top()}`);
});

on("leaves the page where the person scrolled it", async (page) => {
	const { browser, open } = page;
	await open(ONE);
	const top = () => browser.evaluate<number>(`Math.round(${CARD}.getBoundingClientRect().top)`);
	await browser.swipe(370, 200, 370, 600);
	await wait(1200);
	const before = await top();
	await browser.reload();
	await browser.wait(`${CARD} !== null`);
	await wait(1200);
	assert.ok(Math.abs((await top()) - before) <= 2, `${before} to ${await top()}`);
});
