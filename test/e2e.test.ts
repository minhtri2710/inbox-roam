// The tool, the card and the answer's way back on a real server with real session workers and the test model.
import assert from "node:assert/strict";
import { cp, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, it } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import {
	type Ctx,
	BACKGROUND_CONTEXT as context,
	idOf,
	type PiRoamPrincipal,
	Request,
	type RequestId,
	RequestInbox,
	type SessionId,
	sessionOf,
	ThingsList,
	until,
	uuidv7,
	withTicks,
} from "@earendil-works/pi-roam/v1";
import { makeWorkspace, Things } from "@earendil-works/pi-roam/v1/server";
import { AgentConversation, AgentKind, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import {
	callAnswer,
	ids,
	owner as machineOwner,
	type PagePerson,
	refused,
	TEST_MODEL_PROVIDER,
	type TestServer,
	testModelProvider,
	testServer,
	within,
} from "@earendil-works/pi-roam/v1/testing";
import type { ConversationView, EntryRecord } from "@earendil-works/pi-roam/v1/web";
import { Outcomes } from "../contract.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const CARD = {
	title: "How do we cache?",
	text: "Prices change a few times a day.",
	questions: [
		{ ref: "1", text: "Strategy", kind: "choice", options: [{ label: "Stale", key: "a" }, { label: "Short" }] },
		{ ref: "2", text: "Flag first?", kind: "confirm" },
	],
};
const ASK = `const card = await tools.beowulf__inbox__tools__ask(${JSON.stringify(CARD)});`;

let t: TestServer;
let owner: PagePerson;

before(async () => {
	t = await testServer({ plugins: [ROOT, TEST_MODEL_PROVIDER] }, context);
	owner = await machineOwner(t, context);
});
after(() => t?.close(context));

it("brings the answer back once, as the person's message, and starts a turn", async () => {
	const session = await sessionRunning(`${ASK} return card`);
	const request = await asked(session);
	await answer(request, "1a. Strategy: Stale\n\n2: Yes");
	const view = await seen(session, "Second.");
	const [message, ...more] = answersIn(view);
	assert.deepEqual(more, []);
	assert.match(message!, /Answer to the decision card "How do we cache\?":\n\n1a\. Strategy: Stale\n\n2: Yes/);
	assert.match(JSON.stringify(view.entries), new RegExp(owner.person));
	assert.ok(!view.entries.some(({ kind }) => kind === "pi.things.request-status"), "no notice of Pi's beside it");
});

it("brings an answer given after the server started again, once", async () => {
	const session = await sessionRunning(`${ASK} return card`);
	const request = await asked(session);
	t = await t.restart(context);
	await answer(request, "2: No");
	assert.equal(answersIn(await seen(session, "Second.")).length, 1);
	t = await t.restart(context);
	assert.equal(answersIn(await seen(session, "Second.")).length, 1);
});

it("tells the agent of a decline", async () => {
	const session = await sessionRunning(`${ASK} return card`);
	const request = await asked(session);
	await as(owner, async (ctx) => (await ctx.get(Request, { request })).decline!({}, ctx));
	assert.match(said(await seen(session, "Second.")).join(), /Dismissed the decision card "How do we cache\?"/);
});

it("lets the agent withdraw its card, which then can't be answered and tells it nothing", async () => {
	const session = await sessionRunning(
		`${ASK} return await tools.pi__things__workspace__withdraw({ request: card.request })`,
	);
	const request = await asked(session);
	await refused(answer(request, "2: No"), "invalid");
	const view = await seen(session, "First.");
	assert.deepEqual(answersIn(view), []);
	assert.equal(said(view).length, 1, "only the owner's own message");
});

it("refuses a card it can't ask, saying why", async () => {
	const card = { title: "x", questions: [{ text: "Which?", kind: "choice" }] };
	const session = await sessionRunning(`return await tools.beowulf__inbox__tools__ask(${JSON.stringify(card)})`);
	const view = await seen(session, "First.");
	assert.match(JSON.stringify(view.entries), /question 1 needs at least two options/);
	assert.ok(!view.entries.some(({ kind }) => kind === "pi.things.request"));
});

it("tells only a session's worker how a card ended", async () => {
	const session = await sessionRunning(`${ASK} return card`);
	const request = await asked(session);
	await refused(as(owner, async (ctx) => (await ctx.get(Outcomes, {})).read({ request }, ctx)));
});

it("shows a subagent's card in its own conversation and the Inbox, and answers the subagent", async () => {
	// Both conversations run the one script: only the main agent can spawn, so the subagent is the one that asks.
	const session = await sessionRunning(
		`let main = true;
		try { await tools.pi__subagents__tools__spawn({ name: "scout", task: "Ask." }); } catch { main = false; }
		if (!main) { ${ASK} return card; }`,
	);
	const row = await inInbox(CARD.title, session);
	const { key } = row.conversation!;
	await seen(session, "First.", key);
	const card = await view(session, "the card", ({ entries }) => entries.some(isCard), key);
	assert.equal((card.entries.find(isCard)!.data as { request: RequestId }).request, row.request);
	await answer(row.request, "2: Yes");
	assert.equal(answersIn(await seen(session, "Second.", key)).length, 1);
	const main = await seen(session, "First.");
	assert.ok(!main.entries.some(isCard), "not in the main conversation");
	assert.deepEqual(answersIn(main), []);
});

it("loses no answer when the reply to the raise is lost, and tells the agent not to ask again", async () => {
	await withFaultyCopy(async (ask) => {
		const lost = await ask("Reply lost");
		const told = JSON.stringify((await seen(lost, "First.")).entries);
		assert.match(told, /may already be open.*Don't ask again/);
		await answer((await inInbox("Reply lost", lost)).request, "2: Yes");
		assert.equal(answersIn(await seen(lost, "Second.")).length, 1);

		const refusedLater = await ask("Call lost, then refused");
		const { entries } = await seen(refusedLater, "Second.");
		assert.match(JSON.stringify(entries), /could not be asked: Nobody may answer/);

		const refusedNow = await ask("Refused");
		const now = await seen(refusedNow, "First.");
		assert.match(JSON.stringify(now.entries), /Nobody may answer/);
		assert.doesNotMatch(JSON.stringify(now.entries), /may already be open/);
	});
});

it("brings an answer given meanwhile once, though the reply to the raise is lost three times", async () => {
	await withFaultyCopy(async (ask, calls) => {
		const session = await ask("Reply lost 3 times");
		await answer((await inInbox("Reply lost 3 times", session)).request, "2: Yes");
		assert.ok((await calls("Reply lost 3 times")) < 4, "answered before the raise went through");
		await answeredOnce(session);
		assert.equal(await calls("Reply lost 3 times"), 4);
	});
});

it("asks a card once, though its raise fails three times before it arrives", async () => {
	await withFaultyCopy(async (ask, calls) => {
		const session = await ask("Call lost 3 times");
		assert.ok(!(await seen(session, "First.")).entries.some(isCard), "no card yet");
		const { request } = await inInbox("Call lost 3 times", session);
		assert.equal(await calls("Call lost 3 times"), 4);
		await answer(request, "2: Yes");
		await answeredOnce(session);
		assert.equal(await calls("Call lost 3 times"), 4);
	});
});

it("goes on raising after the server started again between two retries", async () => {
	await withFaultyCopy(async (ask, calls) => {
		const session = await ask("Reply lost 3 times");
		await answer((await inInbox("Reply lost 3 times", session)).request, "2: Yes");
		while ((await calls("Reply lost 3 times")) < 2) await sleep(20);
		t = await t.restart(context);
		assert.equal(await calls("Reply lost 3 times"), 2, "restarted before the next retry");
		await answeredOnce(session);
		assert.equal(await calls("Reply lost 3 times"), 4);
	});
});

it("brings the answer once, though the card still read as open when it woke", async () => {
	await withFaultyCopy(async (ask) => {
		const session = await ask("Read as open");
		await answer((await inInbox("Read as open", session)).request, "2: Yes");
		await answeredOnce(session);
	});
});

/** The conversation holds one card and one answer to it, also a while after the answer came. */
async function answeredOnce(session: SessionId) {
	await seen(session, "Second.");
	await sleep(2_500);
	const now = await seen(session, "Second.");
	assert.equal(answersIn(now).length, 1);
	assert.equal(now.entries.filter(isCard).length, 1);
}

/** Runs `test` on a server with the faulty copy; `calls` tells how often a card's raise was tried. */
async function withFaultyCopy(
	test: (ask: (title: string) => Promise<SessionId>, calls: (title: string) => Promise<number>) => Promise<void>,
) {
	const { dir, log } = await faultyCopy();
	try {
		await t.close(context);
		t = await testServer({ plugins: [dir, TEST_MODEL_PROVIDER] }, context);
		owner = await machineOwner(t, context);
		await test(
			(title) =>
				sessionRunning(`return await tools.beowulf__inbox__tools__ask(${JSON.stringify({ ...CARD, title })})`),
			async (title) => (await readFile(log, "utf8")).split("\n").filter((line) => line === title).length,
		);
	} finally {
		await t.close(context);
		await rm(dir, { recursive: true, force: true });
		await rm(log, { force: true });
		t = await testServer({ plugins: [ROOT, TEST_MODEL_PROVIDER] }, context);
		owner = await machineOwner(t, context);
	}
}

/**
 * A copy of the plugin whose raise fails as a card's title says, and is tried again after 1.5, then every 2 seconds.
 * The card "Read as open" reads as open the first time its end is read.
 */
async function faultyCopy(): Promise<{ dir: string; log: string }> {
	const dir = await mkdtemp(join(tmpdir(), "inbox-faulty-"));
	// A line per raise, beside the copy: it outlasts a restart.
	const log = `${dir}.log`;
	await writeFile(log, "");
	await cp(ROOT, dir, { recursive: true, filter: (path) => !/\/(node_modules|test)$/.test(path) });
	await symlink(join(ROOT, "node_modules"), join(dir, "node_modules"));
	const file = join(dir, "src/courier.ts");
	const source = await readFile(file, "utf8");
	const patched = source
		.replace("export const raise = (", "const realRaise = (")
		.replace("outcome = await chord(", "outcome = stillOpen(task.input.card.title) ?? await chord(")
		.replace("RAISE_MS = 60_000", "RAISE_MS = 1_500")
		.replace("RETRY_MS = 30_000", "RETRY_MS = 2_000");
	for (const part of ["realRaise", "stillOpen", "RAISE_MS = 1_500", "RETRY_MS = 2_000"])
		assert.ok(patched.includes(part), "the patch no longer fits");
	await writeFile(
		file,
		`${patched}
import { appendFileSync, readFileSync } from "node:fs";
import { invalid } from "@earendil-works/pi-roam/v1";
const LOG = ${JSON.stringify(log)};
export const raise: typeof realRaise = async (card, call, context) => {
	const { title } = card;
	appendFileSync(LOG, title + "\\n");
	const count = readFileSync(LOG, "utf8").split("\\n").filter((line) => line === title).length;
	const lost = title.includes("lost") && count <= Number(/(\\d) times/.exec(title)?.[1] ?? 1);
	if (title === "Refused" || (title === "Call lost, then refused" && !lost))
		throw invalid("args", "Nobody may answer this request.");
	if (lost && title.startsWith("Call lost")) throw new Error("link lost");
	const receipt = await realRaise(card, call, context);
	if (lost) throw new Error("link lost");
	return receipt;
};
function stillOpen(title: string): Outcome | undefined {
	if (title !== "Read as open" || readFileSync(LOG, "utf8").includes("outcome read")) return undefined;
	appendFileSync(LOG, "outcome read\\n");
	return { kind: "open" };
}
`,
	);
	return { dir, log };
}

/** The open card `title` of `session` in the owner's Inbox: waits for it. */
function inInbox(title: string, session: SessionId) {
	return as(owner, async (ctx) => {
		const inbox = await ctx.get(RequestInbox, {});
		const watching = await inbox.revision.watch(ctx);
		try {
			for (;;) {
				const revision = inbox.revision.value;
				const { rows } = await inbox.actionablePage({ limit: 50 }, ctx);
				const row = rows.find((one) => one.description === title && one.conversation?.session === session);
				if (row !== undefined) return row;
				await until(inbox.revision, (now) => now !== revision, within("the card in the Inbox", ctx));
			}
		} finally {
			await watching.stop();
		}
	});
}

const isCard = ({ kind }: { readonly kind: string }) => kind === "pi.things.request";

/** A session whose model runs `code` once the owner wrote, then ends its first turn "First." and its next "Second.". */
async function sessionRunning(code: string): Promise<SessionId> {
	const session = await t.host.root(async (ctx) => {
		const things = await ctx.get(Things, {});
		const by = { kind: "person", person: owner.person } as const;
		const pi = await things.pi({}, ctx);
		const provider = await testModelProvider(
			t,
			{ workspace: pi, by: owner, script: [callAnswer("codemode", { code }), "First.", "Second."] },
			ctx,
		);
		const model = { provider, model: ids.model("faux-1"), thinking: "off" } as const;
		const made = await makeWorkspace(
			things,
			SessionWorkspace,
			{ workspace: pi, name: "Shop", input: { model }, by },
			ctx,
		);
		return sessionOf(made.workspace);
	}, context);
	await as(owner, async (ctx) =>
		withTicks(await conversationOf(session, ctx), "send")!.submit(
			{ parts: ["Go."], whenBusy: "steer", requestId: uuidv7() },
			ctx,
		),
	);
	return session;
}

/** `session`'s conversation `key`; its main one without. */
async function conversationOf(session: SessionId, ctx: Ctx<PiRoamPrincipal>, key?: string) {
	if (key !== undefined) return ctx.get(AgentConversation, { session, conversation: key as never });
	const things = await ctx.get(ThingsList, { workspace: session, kind: AgentKind.name, from: "" });
	const [row] = (await until(things.list, (list) => list.rows.length > 0, within("the agent's row", ctx))).rows;
	const agent = await ctx.get(AgentKind.contract, { workspace: session, thing: idOf(AgentKind, row!)! });
	const main = (await until(agent.main, (key) => key !== null, within("the main conversation", ctx)))!;
	return ctx.get(AgentConversation, { session, conversation: main });
}

/** The conversation once `wanted` holds of it. */
function view(session: SessionId, what: string, wanted: (view: ConversationView) => boolean, key?: string) {
	return as(owner, async (ctx) => {
		const read = withTicks(await conversationOf(session, ctx, key), "read")!;
		return until(
			read.view,
			(now) => now !== null && wanted(now as ConversationView),
			within(what, ctx),
		) as Promise<ConversationView>;
	});
}

const seen = (session: SessionId, words: string, key?: string) =>
	view(
		session,
		words,
		({ entries }) => entries.some((entry) => entry.kind === "pi.assistant" && textOf(entry) === words),
		key,
	);

/** The request of the card in the conversation, once the agent's first turn ended. */
async function asked(session: SessionId): Promise<RequestId> {
	await seen(session, "First.");
	const { entries } = await view(session, "the card", (now) =>
		now.entries.some(({ kind }) => kind === "pi.things.request"),
	);
	return (entries.find(({ kind }) => kind === "pi.things.request")!.data as { request: RequestId }).request;
}

const answer = (request: RequestId, text: string) =>
	as(owner, async (ctx) => (await ctx.get(Request, { request })).answer!({ answer: { text } }, ctx));

const said = ({ entries }: ConversationView) => entries.filter(({ kind }) => kind === "pi.harness.input").map(textOf);
const answersIn = (now: ConversationView) => said(now).filter((text) => text.includes("Answer to the decision card"));

function textOf(entry: EntryRecord): string {
	const content = entry.model?.[0]?.content ?? [];
	return typeof content === "string"
		? content
		: content.map((part) => (part.type === "text" ? part.text : "")).join("");
}

async function as<T>(who: PagePerson, fn: (ctx: Ctx<PiRoamPrincipal>) => Promise<T>): Promise<T> {
	return (await t.client(who, context)).root(fn, context);
}
