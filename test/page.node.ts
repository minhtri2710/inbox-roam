// Cards at the end of a conversation long enough to scroll, in the whole app, and real presses on them.

import { fileURLToPath } from "node:url";
import {
	BACKGROUND_CONTEXT as context,
	idOf,
	type RequestId,
	type SessionId,
	sessionOf,
	ThingsList,
	until,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { makeWorkspace, RequestOutcomeOf, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentKind, SessionControl, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	agentAsks,
	ids,
	type OpenedPage,
	openPage,
	owner,
	TEST_MODEL_PROVIDER,
	testModelProvider,
} from "@earendil-works/pi-roam/v1/testing";
import { Decision, type Question } from "../contract.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const LONG = "A longer answer, so that the conversation scrolls. ".repeat(60);
export const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export type At = { readonly x: number; readonly y: number };
export type Cards = Awaited<ReturnType<typeof cards>>;

export async function cards(viewport: { width: number; height: number; phone: boolean }) {
	const page: OpenedPage = await openPage({ plugins: [ROOT, TEST_MODEL_PROVIDER], as: owner, viewport }, context);
	const { browser } = page;
	const { host } = page.server;
	const by = { kind: "person", person: page.as.person } as const;
	const pi = await host.root(async (ctx) => (await ctx.get(Things, {})).pi({}, ctx), context);
	const script = Array.from({ length: 5 }, () => LONG);
	const provider = await testModelProvider(page.server, { workspace: pi, by: page.as, script }, context);

	/**
	 * A new session whose agent wrote a long answer and then asked `questions`, on the page. `before`: what the person does
	 * there before the card comes.
	 */
	async function open(questions: readonly Question[], before?: () => Promise<unknown>) {
		const { workspace, session } = await host.root(async (ctx) => {
			const input = { model: { provider, model: ids.model("faux-1"), thinking: "off" } } as const;
			const things = await ctx.get(Things, {});
			const { workspace } = await makeWorkspace(
				things,
				SessionWorkspace,
				{ workspace: pi, name: "Ask", input, by },
				ctx,
			);
			const session = sessionOf(workspace) as SessionId;
			const { list } = await ctx.get(ThingsList, { workspace, kind: AgentKind.name, from: "" });
			const [row] = (await until(list, ({ rows }) => rows.length > 0, ctx)).rows;
			const thing = idOf(AgentKind, row!)!;
			const agent = withTicks(await ctx.get(AgentKind.contract, { workspace, thing }), "read")!;
			const author = { kind: "plugin", plugin: ids.plugin("test.maker"), name: "Test" } as const;
			await (await ctx.get(SessionControl, { session })).send(
				{ text: "Go.", author, requestId: "go", whenBusy: "steer" },
				ctx,
			);
			await until(
				agent.conversations,
				({ rows }) => rows.some(({ name, run }) => name === "main" && run.kind === "idle"),
				ctx,
			);
			return { workspace, session };
		}, context);
		const input = { title: "Which one?", questions: [...questions] };
		if (before !== undefined) {
			await page.open(`/w/${pi}/${workspace}`);
			await browser.wait("document.body.innerText.includes('A longer answer')");
			await wait(800);
			await before();
		}
		const request: RequestId = await agentAsks(host, session, Decision, { input, why: "" }, context);
		if (before === undefined) await page.open(`/w/${pi}/${workspace}`);
		await browser.wait(`${CARD} !== null`);
		// It brings its open question into view a moment later.
		await wait(350);
		await still();
		/** What the agent got, or that the card is still open. */
		const outcome = () =>
			host.root(async (ctx) => {
				const now = await until((await ctx.get(RequestOutcomeOf, { request })).outcome, () => true, ctx);
				return now.kind === "resolved" ? (now.result as { text: string }).text : now.kind;
			}, context);
		return { outcome };
	}

	/** Until nothing on the card moved for a quarter of a second. */
	async function still() {
		let before = "";
		for (let same = 0; same < 5; await wait(50)) {
			const now = JSON.stringify(await places());
			same = now === before ? same + 1 : 0;
			before = now;
		}
	}
	/** Where each option stands, by its layout: a press may draw a button smaller. */
	const places = () =>
		browser.evaluate<number[]>(
			`[...${CARD}.querySelectorAll("button[aria-pressed]")].map((one) => Math.round(one.parentElement.getBoundingClientRect().y))`,
		);
	/** The card's height and where in it each option stands: what the page scrolls by itself is not in it. */
	const layout = () =>
		browser.evaluate<string>(
			`(() => { const { top, height } = ${CARD}.getBoundingClientRect(); return [height, ...[...${CARD}.querySelectorAll("button[aria-pressed]")].map((one) => one.parentElement.getBoundingClientRect().y - top)].map(Math.round).join(); })()`,
		);
	const centre = (name: string) =>
		browser.evaluate<At>(
			`(() => { const r = ${button(name)}.getBoundingClientRect(); return { x: Math.round(r.x + Math.min(60, r.width / 2)), y: Math.round(r.y + r.height / 2) }; })()`,
		);
	/** Where a person presses `name`: they scroll to it first. */
	const seen = async (name: string) => {
		await browser.evaluate(`${button(name)}.scrollIntoView({ block: "nearest" })`);
		await still();
		return centre(name);
	};
	const picked = () =>
		browser.evaluate<string[]>(
			`[...${CARD}.querySelectorAll("button[aria-pressed=true]")].map((one) => one.querySelector("span:last-of-type")?.textContent ?? one.textContent)`,
		);
	/** The heads of the questions, with the answer each shows once it is closed. */
	const heads = () =>
		browser.evaluate<string[]>(
			`[...${CARD}.querySelectorAll("button[aria-expanded]")].map((one) => (one.ariaExpanded === "true" ? "> " : "") + [...one.querySelectorAll("span")].slice(1).map((part) => part.textContent.trim()).join(": "))`,
		);
	const tap = async (at: At, held = 0) => {
		await browser.call("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [at] });
		if (held > 0) await wait(held);
		await browser.call("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
	};
	const mouse = (type: "mouseMoved" | "mousePressed" | "mouseReleased", at: At, clickCount = 1) =>
		browser.call("Input.dispatchMouseEvent", {
			type,
			...at,
			...(type === "mouseMoved" ? {} : { button: "left", clickCount }),
		});
	return {
		page,
		browser,
		open,
		still,
		places,
		layout,
		centre: seen,
		picked,
		heads,
		tap,
		mouse,
		close: () => page.close(context),
	};
}

export const CARD = "document.querySelector('fieldset:has(button[aria-expanded])')";
export const button = (name: string) =>
	`[...${CARD}.querySelectorAll("button")].find((one) => [one, ...one.querySelectorAll("span")].some((part) => part.textContent.trim() === ${JSON.stringify(name)}))`;
