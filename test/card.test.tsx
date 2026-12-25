// The card on a page: what is picked from the start, one question open at a time, the keys, the three seconds after Send.
import assert from "node:assert/strict";
import { afterEach, it } from "node:test";
import { allow, constant, BACKGROUND_CONTEXT as context, Request, type RequestId } from "@earendil-works/pi-roam/v1";
import { type PageStandIns, pageStandIns, type StandIn } from "@earendil-works/pi-roam/v1/testing/page";
import { fireEvent, waitFor } from "@testing-library/dom";
import type { ComponentProps, ReactNode } from "react";
import type { Question } from "../contract.ts";
import { DecisionCard } from "../src/card.tsx";
import web from "../web.tsx";

type Props = ComponentProps<typeof DecisionCard>;

const REQUEST = "01a2a777-e3d6-75dc-992f-f5b22e97618e" as RequestId;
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

const unused = async () => {
	throw new Error("not called here");
};

let page: PageStandIns | undefined;
afterEach(async () => {
	await page?.close(context);
	page = undefined;
});

/** The request as the server serves it to someone who may answer; `refuse` fails that many answers first. */
function served(sent: string[], refuse = 0): StandIn {
	return {
		serve: (host) =>
			host.serve(
				Request,
				() =>
					({
						read: unused,
						decline: unused,
						withdraw: unused,
						answer: async ({ answer }: { answer: { text: string } }) => {
							if (refuse-- > 0) throw new Error("offline");
							sent.push(answer.text);
							return null;
						},
					}) as never,
				{ admit: () => constant(allow({ granted: ["view", "respond"] } as never)) },
			),
	};
}

function card(props: Partial<Props> = {}): ReactNode {
	const nothing = async () => {};
	return (
		<DecisionCard
			answer={nothing}
			asker="Agent"
			canAnswer
			compact
			decline={nothing}
			draft={undefined}
			failed={false}
			input={{ title: "How do we cache?", text: "Prices change **daily**.", questions: QUESTIONS }}
			mine={undefined}
			openSheet={() => {}}
			pending={false}
			place="Shop"
			progress={{ answered: 0, declined: 0, of: 1 }}
			refreshing={false}
			request={REQUEST}
			setDraft={() => {}}
			status="open"
			why=""
			workspace={"w" as Props["workspace"]}
			{...props}
		/>
	);
}

async function opened(node: ReactNode, refuse?: number, name = "5 questions") {
	const sent: string[] = [];
	page = await pageStandIns(
		{
			builtIns: ["things", "transcript", "mentions", "preferences", "providers", "prompt"],
			facets: [{ name: "beowulf.inbox", facet: web }],
			serve: [served(sent, refuse)],
		},
		context,
	);
	page.render(node);
	await page.screen.findByRole("group", { name });
	return { on: page, sent };
}

const button = (on: PageStandIns, name: string | RegExp) => on.screen.getByRole("button", { name });
const openQuestion = (on: PageStandIns) =>
	on.screen.getAllByRole("button", { expanded: true }).map((one: HTMLElement) => one.textContent);
const root = (on: PageStandIns) => on.screen.getByRole("group", { name: "5 questions" });

it("starts with the agent's pick, collapsed, on the first question without an answer", async () => {
	const { on } = await opened(card());
	assert.deepEqual(openQuestion(on), ["2Routespick any"]);
	button(on, /Strategy.*1a Stale/);
	on.screen.getByText("1 of 5 answered");
	await on.user.click(button(on, /Strategy/));
	assert.equal(button(on, /^Stale/).getAttribute("aria-pressed"), "true");
	on.screen.getByText("Prices lag a minute.");
	on.screen.getByText("my pick");
	on.screen.getByText("max-age=60");
	assert.deepEqual(on.errors, []);
});

it("answers every kind by key, then sends one reply three seconds after Enter", async () => {
	const { on, sent } = await opened(card());
	root(on).focus();
	await on.user.keyboard("ab{Enter}");
	assert.deepEqual(openQuestion(on), ["3Flag first?"]);
	await on.user.keyboard("n");
	await waitFor(() => assert.deepEqual(openQuestion(on), ["4Flag name"]));
	await on.user.keyboard("fast{Enter}");
	await on.user.keyboard("4/");
	await on.user.keyboard("after Monday{Enter}");
	button(on, "Undo");
	assert.deepEqual(sent, []);
	await waitFor(() => assert.equal(sent.length, 1), { timeout: 5000 });
	assert.equal(
		sent[0],
		"1a. Strategy: Stale\n\n2a,b. Routes: /cart, /search\n\n3: No\n\n4: fast\n\n5: 4\n\nNote: after Monday",
	);
	assert.deepEqual(on.errors, []);
});

it("takes a sent answer back within three seconds, and sends at once when asked", async () => {
	const { on, sent } = await opened(card());
	await on.user.click(button(on, "Send 1 of 5"));
	await on.user.keyboard("{Escape}");
	button(on, "Send 1 of 5");
	await new Promise((resolve) => setTimeout(resolve, 3300));
	assert.deepEqual(sent, []);
	await on.user.click(button(on, "Send 1 of 5"));
	await on.user.click(button(on, "Send now"));
	await waitFor(() => assert.deepEqual(sent, ["1a. Strategy: Stale"]));
});

it("keeps the three seconds when Enter is held down", async () => {
	const { on, sent } = await opened(
		card({ input: { title: "Go?", questions: QUESTIONS.slice(2, 3) } }),
		0,
		"1 question",
	);
	const group = on.screen.getByRole("group", { name: "1 question" });
	const chosen = () => waitFor(() => assert.equal(button(on, "Yes").getAttribute("aria-pressed"), "true"));
	fireEvent.keyDown(group, { key: "y" });
	await chosen();
	fireEvent.keyDown(group, { key: "Enter" });
	await on.screen.findByRole("button", { name: "Undo" });
	for (let held = 0; held < 5; held++) fireEvent.keyDown(group, { key: "Enter", repeat: true });
	await new Promise((resolve) => setTimeout(resolve, 300));
	button(on, "Undo");
	assert.deepEqual(sent, []);
	// Holding Escape only takes the answer back: it doesn't go on to clear it.
	fireEvent.keyDown(group, { key: "Escape" });
	await on.screen.findByRole("button", { name: "Send" });
	fireEvent.keyDown(group, { key: "Escape", repeat: true });
	await new Promise((resolve) => setTimeout(resolve, 100));
	await chosen();
	// A press of its own still sends at once.
	fireEvent.keyDown(group, { key: "Enter" });
	await on.screen.findByRole("button", { name: "Undo" });
	fireEvent.keyDown(group, { key: "Enter" });
	await waitFor(() => assert.deepEqual(sent, ["3: Yes"]));
});

it("says how much too long an answer is instead of sending it", async () => {
	const { on, sent } = await opened(card());
	const note = on.screen.getByRole("textbox", { name: "A note to send with your answers" });
	fireEvent.change(note, { target: { value: "n".repeat(60_000) } });
	// "1a. Strategy: Stale", a blank line and "Note: " come on top.
	await on.screen.findByText("Your answer is 27 characters too long. Shorten it to send it.");
	fireEvent.keyDown(note, { key: "Enter" });
	fireEvent.keyDown(root(on), { key: "Enter", shiftKey: true });
	assert.equal(on.screen.queryByRole("button", { name: "Undo" }), null);
	assert.equal(on.screen.queryByText(/send it again/), null);
	fireEvent.change(note, { target: { value: "n".repeat(59_000) } });
	fireEvent.keyDown(root(on), { key: "Enter", shiftKey: true });
	await waitFor(() => assert.equal(sent.length, 1));
});

it("still sends when the person leaves the page within the three seconds", async () => {
	const { on, sent } = await opened(card());
	await on.user.click(button(on, "Send 1 of 5"));
	on.render(null);
	await waitFor(() => assert.deepEqual(sent, ["1a. Strategy: Stale"]));
});

it("takes the person's own words, and keeps them across a reopened card and a failed send", async () => {
	const { on, sent } = await opened(card(), 1);
	await on.user.click(button(on, /Strategy/));
	await on.user.click(button(on, /Something else/));
	await on.user.type(on.screen.getByRole("textbox", { name: "Your answer: Strategy" }), "Purge");
	on.render(null);
	on.render(card());
	const field = await on.screen.findByRole("textbox", { name: "Your answer: Strategy" });
	assert.equal((field as HTMLInputElement).value, "Purge");
	fireEvent.keyDown(root(on), { key: "Enter", shiftKey: true });
	await on.screen.findByText(/wasn't sent/);
	assert.deepEqual(sent, []);
	fireEvent.keyDown(root(on), { key: "Enter", shiftKey: true });
	await waitFor(() => assert.deepEqual(sent, ["1: Purge"]));
});

it("leaves Decline to its own press, and offers nothing to send on an empty card", async () => {
	let declined = 0;
	const { on } = await opened(card({ decline: async () => void declined++ }));
	button(on, "Decline").focus();
	await on.user.keyboard("{Enter}");
	assert.equal(declined, 1);
	await on.user.click(button(on, /Strategy/));
	await on.user.keyboard("{Escape}");
	assert.equal(button(on, "Send").getAttribute("aria-disabled") ?? button(on, "Send").hasAttribute("disabled"), true);
});

it("shows who can't answer the questions without controls, and an answered card's reply", async () => {
	const { on } = await opened(card());
	on.render(card({ canAnswer: false }));
	await waitFor(() => assert.equal(on.screen.queryAllByRole("button").length, 0));
	on.screen.getByText("Flag first?");
	on.render(card({ canAnswer: false, compact: false, status: "resolved", mine: { text: "3: No" } }));
	await on.screen.findByText("3: No");
});

it("says that a Decline did not go through", async () => {
	const { on } = await opened(card({ failed: true }));
	on.screen.getByText("The card wasn't declined. Try again.");
});

it("sends nothing while a Decline is on its way", async () => {
	const { on, sent } = await opened(card({ pending: true }));
	fireEvent.keyDown(root(on), { key: "Enter", shiftKey: true });
	await new Promise((resolve) => setTimeout(resolve, 100));
	assert.deepEqual(sent, []);
	// A refresh takes nothing away: the server checks what is sent then.
	on.render(card({ canAnswer: false, refreshing: true }));
	await new Promise((resolve) => setTimeout(resolve, 100));
	fireEvent.keyDown(root(on), { key: "Enter", shiftKey: true });
	await waitFor(() => assert.deepEqual(sent, ["1a. Strategy: Stale"]));
});

it("leaves the focus in the note when the next question opens by itself", async () => {
	const { on } = await opened(card());
	root(on).focus();
	await on.user.keyboard("a{Enter}n/");
	const focused = () => document.activeElement?.getAttribute("aria-label");
	assert.equal(focused(), "A note to send with your answers");
	// Past the moment the next question opens.
	await new Promise((resolve) => setTimeout(resolve, 500));
	assert.deepEqual(openQuestion(on), ["4Flag name"]);
	assert.equal(focused(), "A note to send with your answers");
});

it("picks by letter with Caps Lock on", async () => {
	const { on } = await opened(card());
	root(on).focus();
	await on.user.keyboard("B");
	assert.equal(button(on, /^\/search/).getAttribute("aria-pressed"), "true");
});
