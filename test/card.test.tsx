// The card in a page of a real browser on a real Pi, its request asked by a session's agent: what is picked from the start,
// one question open at a time, the keys, the three seconds after Send.
import assert from "node:assert/strict";
import { it } from "node:test";
import { type Source, sessionOf } from "@earendil-works/pi-roam/v1";
import { SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { ids, PHONE } from "@earendil-works/pi-roam/v1/testing";
import { type ComponentPage, componentPage } from "@earendil-works/pi-roam/v1/testing/component";
import { fireEvent, waitFor } from "@testing-library/dom";
import type { ComponentProps, ReactNode } from "react";
import type { Question } from "../contract.ts";
import { DecisionCard } from "../src/card.tsx";
import { answered, ask } from "./card.node.ts";

type Props = ComponentProps<typeof DecisionCard>;

const BY: Source = { kind: "plugin", plugin: ids.plugin("test.maker") };
const QUESTIONS: Question[] = [
	{
		ref: "1",
		text: "Strategy",
		kind: "choice",
		options: [
			{ label: "Stale", key: "a", recommended: true, detail: "Prices lag a minute.", preview: "`max-age=60`" },
			{ label: "Short", key: "b" },
		],
	},
	{
		ref: "2",
		text: "Routes",
		kind: "multi",
		options: [
			{ label: "/cart", key: "a" },
			{ label: "/search", key: "b" },
		],
	},
	{ ref: "3", text: "Flag first?", kind: "confirm" },
	{ ref: "4", text: "Flag name", kind: "text", placeholder: "short-name" },
	{ ref: "5", text: "Risk", kind: "scale", scale: { min: 1, max: 5, low: "none", high: "high" } },
];

const CARD = { title: "How do we cache?", text: "Prices change **daily**.", questions: QUESTIONS };

/** The page with `input` asked and its card drawn; `sent`: how many calls it made since, `card`: it with other props. */
async function opened(props: Partial<Props> = {}, input: Props["input"] = CARD, name = "5 questions") {
	const on = await componentPage({
		builtIns: ["things", "transcript", "mentions", "preferences", "providers", "prompt"],
	});
	const workspace = await on.things.makeWorkspace({
		kind: SessionWorkspace.name,
		workspace: on.team,
		name: "Shop",
		input: { model: null },
		by: BY,
	});
	const request = await ask(sessionOf(workspace)!, input);
	const nothing = async () => {};
	const card = (more: Partial<Props> = {}): ReactNode => (
		<DecisionCard
			answer={nothing}
			asker="Agent"
			canAnswer
			compact
			decline={nothing}
			draft={undefined}
			failed={false}
			input={input}
			mine={undefined}
			openSheet={() => {}}
			pending={false}
			place="Shop"
			progress={{ answered: 0, declined: 0, of: 1 }}
			refreshing={false}
			request={request}
			setDraft={() => {}}
			status="open"
			why=""
			workspace={workspace}
			{...more}
		/>
	);
	on.render(card(props));
	await on.screen.findByRole("group", { name });
	await on.loaded();
	// The card calls its request within `host.root`, past `page.calls`: these are the calls on the wire.
	const calls = () => on.frames.sent().filter(({ kind }) => kind === "call").length;
	const before = calls();
	const sent = () => calls() - before;
	return { on, card, request, sent };
}

const button = (on: ComponentPage, name: string | RegExp) => on.screen.getByRole("button", { name });
const openQuestion = (on: ComponentPage) =>
	on.screen.getAllByRole("button", { expanded: true }).map((one: HTMLElement) => one.textContent);
const root = (on: ComponentPage) => on.screen.getByRole("group", { name: "5 questions" });
const SEND_NOW = "{Shift>}{Enter}{/Shift}";

it("starts with the agent's pick, collapsed, on the first question without an answer", async () => {
	const { on } = await opened();
	assert.deepEqual(openQuestion(on), ["2Routespick any"]);
	button(on, /Strategy.*1a Stale/);
	on.screen.getByText("1 of 5 answered");
	await on.user.click(button(on, /Strategy/));
	assert.equal(button(on, /^Stale/).getAttribute("aria-pressed"), "true");
	on.screen.getByText("Prices lag a minute.");
	on.screen.getByText("my pick");
	on.screen.getByText("max-age=60");
});

it("answers every kind by key, then sends one reply three seconds after Enter", async () => {
	const { on, request, sent } = await opened();
	root(on).focus();
	await on.user.keyboard("ab{Enter}");
	assert.deepEqual(openQuestion(on), ["3Flag first?"]);
	await on.user.keyboard("n");
	await waitFor(() => assert.deepEqual(openQuestion(on), ["4Flag name"]));
	await on.user.keyboard("fast{Enter}");
	await on.user.keyboard("4/");
	await on.user.keyboard("after Monday");
	const before = performance.now();
	await on.user.keyboard("{Enter}");
	button(on, "Undo");
	assert.equal(sent(), 0);
	await waitFor(() => assert.equal(sent(), 1));
	assert.ok(performance.now() - before > 2990, "three seconds later");
	const reply =
		"1a. Strategy: Stale\n\n2a,b. Routes: /cart, /search\n\n3: No\n\n4: fast\n\n5: 4\n\nNote: after Monday";
	assert.equal(await answered(request), reply);
	assert.equal(sent(), 1);
});

it("takes a sent answer back within three seconds, and sends at once when asked", async () => {
	const { on, request, sent } = await opened();
	await on.user.click(button(on, "Send 1 of 5"));
	button(on, "Undo");
	await on.user.keyboard("{Escape}");
	button(on, "Send 1 of 5");
	// Past the moment it would have gone.
	await new Promise((resolve) => setTimeout(resolve, 3300));
	assert.equal(sent(), 0);
	await on.user.click(button(on, "Send 1 of 5"));
	const before = performance.now();
	await on.user.click(button(on, "Send now"));
	await waitFor(() => assert.equal(sent(), 1));
	assert.ok(performance.now() - before < 3000, "at once");
	assert.equal(await answered(request), "1a. Strategy: Stale");
	assert.equal(sent(), 1);
});

it("takes a sent answer back with u, also with Caps Lock on", async () => {
	const { on, sent } = await opened();
	for (const key of ["u", "U"]) {
		await on.user.click(button(on, "Send 1 of 5"));
		button(on, "Undo");
		await on.user.keyboard(key);
		button(on, "Send 1 of 5");
	}
	assert.equal(sent(), 0);
});

it("gives a finger targets of 44 px", async () => {
	const { on } = await opened();
	await on.setViewport(PHONE);
	for (let question = 1; question <= 5; question++) {
		await on.user.click(on.screen.getAllByRole("button", { expanded: false })[0]!);
		for (const target of root(on).querySelectorAll("button, input, textarea")) {
			const { height } = target.getBoundingClientRect();
			assert.ok(height >= 44, `${target.ariaLabel ?? target.textContent}: ${height}`);
		}
	}
});

/** Goes to `to` with Tab, from the card itself. */
async function tabTo(on: ComponentPage, to: HTMLElement) {
	for (let n = 0; n < 20 && document.activeElement !== to; n++) await on.user.tab();
	assert.ok(document.activeElement === to, "Tab reaches it");
}
const pressed = (on: ComponentPage, name: RegExp) => button(on, name).getAttribute("aria-pressed");

it("presses the option Tab went to with Enter, once however long it is held", async () => {
	const { on, sent } = await opened();
	root(on).focus();
	await tabTo(on, button(on, /^\/cart/));
	await on.user.keyboard("{Enter>4/}");
	await waitFor(() => assert.equal(pressed(on, /^\/cart/), "true"));
	assert.deepEqual(openQuestion(on), ["2Routespick any"]);
	// A letter picked something: Enter goes on again.
	await on.user.keyboard("b{Enter}");
	assert.deepEqual(openQuestion(on), ["3Flag first?"]);
	button(on, /Routes.*2a,b \/cart, \/search/);
	await tabTo(on, button(on, /Flag name/));
	await on.user.keyboard("{Enter}");
	assert.deepEqual(openQuestion(on), ["4Flag name"]);
	assert.equal(sent(), 0);
});

it("goes on with Enter after Space pressed an option, which stays picked", async () => {
	const { on } = await opened();
	root(on).focus();
	await tabTo(on, button(on, /^\/cart/));
	await on.user.keyboard("[Space]");
	await waitFor(() => assert.equal(pressed(on, /^\/cart/), "true"));
	await on.user.keyboard("{Enter}");
	assert.deepEqual(openQuestion(on), ["3Flag first?"]);
	button(on, /Routes.*2a \/cart/);
});

it("goes on with Enter after a click on an option, which stays picked", async () => {
	const { on } = await opened();
	await on.user.click(button(on, /^\/cart/));
	assert.ok(document.activeElement === button(on, /^\/cart/), "the click left the focus there");
	await on.user.keyboard("{Enter}");
	assert.deepEqual(openQuestion(on), ["3Flag first?"]);
	button(on, /Routes.*2a \/cart/);
	// Reached with Tab afterwards, the same option is pressed again.
	await on.user.click(button(on, /Routes/));
	await on.user.click(button(on, /^\/cart/));
	assert.equal(pressed(on, /^\/cart/), "false");
	await on.user.tab();
	await on.user.keyboard("{Shift>}{Tab}{/Shift}");
	await on.user.keyboard("{Enter}");
	await waitFor(() => assert.equal(pressed(on, /^\/cart/), "true"));
	assert.deepEqual(openQuestion(on), ["2Routespick any"]);
});

it("sends nothing when Enter presses an option of the last question", async () => {
	const { on, request, sent } = await opened({}, { title: "Go?", questions: QUESTIONS.slice(2, 3) }, "1 question");
	on.screen.getByRole("group", { name: "1 question" }).focus();
	await tabTo(on, button(on, "No"));
	await on.user.keyboard("{Enter>5/}");
	await waitFor(() => assert.equal(button(on, "No").getAttribute("aria-pressed"), "true"));
	button(on, "Send");
	assert.equal(on.screen.queryAllByRole("button", { name: "Undo" }).length, 0);
	assert.equal(sent(), 0);
	await on.user.click(button(on, "Yes"));
	await on.user.keyboard("{Enter}");
	button(on, "Undo");
	await on.user.keyboard("{Enter}");
	assert.equal(await answered(request), "3: Yes");
});

it("keeps the three seconds when Enter is held down", async () => {
	const { on, request, sent } = await opened({}, { title: "Go?", questions: QUESTIONS.slice(2, 3) }, "1 question");
	const chosen = () => assert.equal(button(on, "Yes").getAttribute("aria-pressed"), "true");
	on.screen.getByRole("group", { name: "1 question" }).focus();
	await on.user.keyboard("y");
	await waitFor(chosen);
	await on.user.keyboard("{Enter>6/}");
	button(on, "Undo");
	assert.equal(sent(), 0);
	// Holding Escape only takes the answer back: it doesn't go on to clear it.
	await on.user.keyboard("{Escape>3/}");
	button(on, "Send");
	chosen();
	// A press of its own still sends at once.
	await on.user.keyboard("{Enter}");
	button(on, "Undo");
	await on.user.keyboard("{Enter}");
	assert.equal(on.screen.queryAllByRole("button", { name: "Undo" }).length, 0);
	assert.equal(await answered(request), "3: Yes");
	assert.equal(sent(), 1);
});

it("says how much too long an answer is instead of sending it", async () => {
	const { on, request, sent } = await opened();
	const note = on.screen.getByRole("textbox", { name: "A note to send with your answers" });
	fireEvent.change(note, { target: { value: "n".repeat(60_000) } });
	// "1a. Strategy: Stale", a blank line and "Note: " come on top.
	await on.screen.findByText("Your answer is 27 characters too long. Shorten it to send it.");
	note.focus();
	await on.user.keyboard("{Enter}");
	root(on).focus();
	await on.user.keyboard(SEND_NOW);
	button(on, "Send 1 of 5");
	assert.equal(on.screen.queryAllByText(/send it again/).length, 0);
	await on.loaded();
	assert.equal(sent(), 0);
	fireEvent.change(note, { target: { value: "n".repeat(59_000) } });
	await waitFor(() => assert.equal(on.screen.queryAllByText(/too long/).length, 0));
	await on.user.keyboard(SEND_NOW);
	assert.equal(await answered(request), `1a. Strategy: Stale\n\nNote: ${"n".repeat(59_000)}`);
	assert.equal(sent(), 1);
});

it("still sends when the person leaves the page within the three seconds", async () => {
	const { on, request, sent } = await opened();
	await on.user.click(button(on, "Send 1 of 5"));
	button(on, "Undo");
	on.render(null);
	assert.equal(await answered(request), "1a. Strategy: Stale");
	assert.equal(sent(), 1);
});

it("sends at once when the page goes out of sight within the three seconds, and only once", async () => {
	const { on, request, sent } = await opened();
	const seen = (state: DocumentVisibilityState) => {
		Object.defineProperty(document, "visibilityState", { configurable: true, value: state });
		document.dispatchEvent(new Event("visibilitychange"));
	};
	try {
		// Nothing was sent yet: a card that is only being filled in stays as it is.
		seen("hidden");
		seen("visible");
		await on.user.click(button(on, "Send 1 of 5"));
		button(on, "Undo");
		assert.equal(sent(), 0);
		const start = performance.now();
		seen("hidden");
		window.dispatchEvent(new Event("pagehide"));
		await waitFor(() => assert.equal(sent(), 1), { timeout: 1000 });
		assert.ok(performance.now() - start < 1000);
		assert.equal(await answered(request), "1a. Strategy: Stale");
		await new Promise((resolve) => setTimeout(resolve, 3200));
		assert.equal(sent(), 1);
	} finally {
		Reflect.deleteProperty(document, "visibilityState");
	}
});

it("takes the person's own words, and keeps them across a reopened card and a failed send", async () => {
	const { on, card, request, sent } = await opened();
	await on.user.click(button(on, /Strategy/));
	await on.user.click(button(on, /Something else/));
	await on.user.type(on.screen.getByRole("textbox", { name: "Your answer: Strategy" }), "Purge");
	on.render(null);
	await waitFor(() => assert.equal(on.screen.queryAllByRole("group").length, 0));
	on.render(card());
	const field = await on.screen.findByRole("textbox", { name: "Your answer: Strategy" });
	assert.equal((field as HTMLInputElement).value, "Purge");
	root(on).focus();
	// Their right to answer goes while the answer is on its way: the server refuses it.
	on.frames.gate("Purge");
	await on.user.keyboard(SEND_NOW);
	await waitFor(() => assert.ok(on.frames.held().length > 0));
	await on.setRole("viewer");
	on.frames.release();
	await on.screen.findByText(/wasn't sent/);
	await on.setRole("editor");
	root(on).focus();
	await on.user.keyboard(SEND_NOW);
	assert.equal(await answered(request), "1: Purge");
	assert.equal(sent(), 2);
});

it("leaves Decline to its own press, and offers nothing to send on an empty card", async () => {
	let declined = 0;
	const { on } = await opened({ decline: async () => void declined++ });
	button(on, "Decline").focus();
	await on.user.keyboard("{Enter}");
	assert.equal(declined, 1);
	await on.user.click(button(on, /Strategy/));
	await on.user.keyboard("{Escape}");
	assert.equal(button(on, "Send").hasAttribute("disabled"), true);
});

it("shows who can't answer the questions without controls, and an answered card's reply", async () => {
	const { on, card } = await opened();
	on.render(card({ canAnswer: false }));
	await waitFor(() => assert.equal(on.screen.queryAllByRole("button").length, 0));
	on.screen.getByText("Flag first?");
	on.render(card({ canAnswer: false, compact: false, status: "resolved", mine: { text: "3: No" } }));
	await on.screen.findByText("3: No");
});

it("says that a Decline did not go through", async () => {
	const { on } = await opened({ failed: true });
	on.screen.getByText("The card wasn't declined. Try again.");
});

it("sends nothing while a Decline is on its way", async () => {
	const { on, card, request, sent } = await opened({ pending: true });
	root(on).focus();
	await on.user.keyboard(SEND_NOW);
	button(on, "Send 1 of 5");
	await on.loaded();
	assert.equal(sent(), 0);
	// A refresh takes nothing away: the server checks what is sent then.
	on.render(card({ canAnswer: false, refreshing: true }));
	await waitFor(() => assert.equal(button(on, "Send 1 of 5").hasAttribute("disabled"), false));
	await on.user.keyboard(SEND_NOW);
	assert.equal(await answered(request), "1a. Strategy: Stale");
	assert.equal(sent(), 1);
});

it("leaves the focus in the note when the next question opens by itself", async () => {
	const { on } = await opened();
	root(on).focus();
	await on.user.keyboard("a{Enter}n/");
	const focused = () => document.activeElement?.getAttribute("aria-label");
	assert.equal(focused(), "A note to send with your answers");
	assert.deepEqual(openQuestion(on), ["3Flag first?"]);
	await waitFor(() => assert.deepEqual(openQuestion(on), ["4Flag name"]));
	assert.equal(focused(), "A note to send with your answers");
});

it("picks by letter with Caps Lock on", async () => {
	const { on } = await opened();
	root(on).focus();
	await on.user.keyboard("B");
	assert.equal(button(on, /^\/search/).getAttribute("aria-pressed"), "true");
});
