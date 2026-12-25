// Brings a card's end to the conversation that asked, once. A card has a Durable task asleep in that conversation; Pi
// wakes it when the request settles (the type's `notice: false`). Asleep it needs no running worker, and a restart
// neither loses an answer nor sends it twice.
import { type Context, isChordError, obj, opt, type RequestId, type Static, str } from "@earendil-works/pi-roam/v1";
import { type InputAuthor, inputDraft } from "@earendil-works/pi-roam/v1/harness";
import {
	chord,
	defineSignal,
	defineTask,
	RequestSettled,
	raiseAsAgents,
	SubmissionSettled,
	type TaskId,
	withRequestInvocation,
} from "@earendil-works/pi-roam/v1/worker";
import { Decision, type Outcome, Outcomes } from "../contract.ts";
import { inboxPlugin } from "../plugin.ts";

type Card = Static<typeof Decision.input>;

/** The tool tells the task which request it raised; none: the raise was refused, and the agent told so. */
export const Raised = defineSignal({
	name: inboxPlugin.id("raised"),
	version: 1,
	schema: obj({ request: opt(str<RequestId>()) }),
});
export const RAISED = "raised";
const PLACED = "placed";

/** How long the tool may take to say so. After it a crash or a lost reply cut the tool off: the task raises the card. */
const RAISE_MS = 60_000;
const RETRY_MS = 30_000;

type State =
	| { phase: "raised" }
	| { phase: "settled"; request: RequestId }
	| { phase: "placed"; request: RequestId; text: string };

const DONE = { status: "terminal", outcome: { status: "completed", result: null } } as const;
const INBOX = { kind: "plugin", plugin: inboxPlugin.name, name: "Inbox" } as const;

/** Raises `card` for task `task`: Pi answers the same request to the same call and task. */
export const raise = (
	card: Card,
	{ conversationId, callId, taskId }: Parameters<typeof withRequestInvocation>[0],
	context: Context,
) =>
	raiseAsAgents(
		Decision,
		{ input: card, why: "" },
		withRequestInvocation({ conversationId, callId, taskId }, context),
	);

/** Whether Pi refused the raise, so there is no card. After any other error the card may be open all the same. */
export const isRefusal = (error: unknown): error is Error =>
	isChordError(error, "invalid") || isChordError(error, "forbidden") || isChordError(error, "too_large");

export const Courier = defineTask<{ card: Card; callId: string }, State, null>({
	name: inboxPlugin.id("courier"),
	version: 1,
	initial: () => ({ phase: "raised" }),
	phases: {
		raised: async (task, runtime, context) => {
			const told = await runtime.readSignal(Raised, RAISED, context);
			if (told === undefined) {
				const until = runtime.now() + RAISE_MS;
				await runtime.commit(
					() => ({
						status: "sleeping",
						until,
						signals: [Raised.key(RAISED)],
						checkpoint: { phase: "raised" },
					}),
					context,
				);
				return;
			}
			const { card, callId } = task.input;
			let request: RequestId | undefined;
			if (told.kind === "value") request = told.value.request;
			else
				try {
					request = (await raise(card, { ...runtime, callId }, context)).request;
				} catch (error) {
					context.abortSignal?.throwIfAborted();
					if (!isRefusal(error)) {
						console.warn("inbox: raising a card failed, trying again", error);
						const until = runtime.now() + RETRY_MS;
						await runtime.commit(
							() => ({
								status: "sleeping",
								until,
								checkpoint: { phase: "raised" },
							}),
							context,
						);
						return;
					}
					// The agent was told that the card may be open.
					const conversation = (await runtime.conversation(runtime.conversationId, context))!;
					const text = `The decision card "${card.title}" could not be asked: ${error.message}`;
					await runtime.commit(async (tx) => {
						await conversation.admit(tx, {
							...inputDraft(INBOX, text, []),
							onAbort: "keep",
							whenBusy: "steer",
							requestId: `${inboxPlugin.name}:${runtime.taskId}:refused`,
						});
						return DONE;
					}, context);
					return;
				}
			await runtime.commit(
				() =>
					request === undefined
						? DONE
						: {
								status: "sleeping",
								signals: [RequestSettled.key(request)],
								checkpoint: { phase: "settled", request },
							},
				context,
			);
		},
		settled: async (task, runtime, context) => {
			const { request } = task.state.checkpoint;
			let outcome: Outcome;
			try {
				outcome = await chord(async (ctx) => (await ctx.get(Outcomes, {})).read({ request }, ctx), context);
				// The signal that woke the task is used up: only a deadline can wake it for the answer.
				if (outcome.kind === "open") throw new Error("it still reads as open");
			} catch (error) {
				context.abortSignal?.throwIfAborted();
				console.warn(`inbox: reading how card ${request} ended failed, trying again`, error);
				const until = runtime.now() + RETRY_MS;
				await runtime.commit(
					() => ({ status: "sleeping", until, checkpoint: { phase: "settled", request } }),
					context,
				);
				return;
			}
			const message = messageOf(task.input.card.title, outcome);
			const conversation = (await runtime.conversation(runtime.conversationId, context))!;
			await runtime.commit(async (tx) => {
				if (message === undefined) return DONE;
				await conversation.admit(tx, {
					...inputDraft(message.author, message.text, []),
					// A Stop keeps it queued: the person can't take a sent answer back into the composer.
					onAbort: "keep",
					whenBusy: "steer",
					requestId: `${inboxPlugin.name}:${request}`,
					notify: { taskId: runtime.taskId as TaskId, key: PLACED },
				});
				return {
					status: "sleeping",
					signals: [SubmissionSettled.key(PLACED)],
					checkpoint: { phase: "placed", request, text: message.text },
				};
			}, context);
		},
		// A run that failed drops what was queued for it. The answer then stays in the conversation for the next run.
		placed: async (task, runtime, context) => {
			const { request, text } = task.state.checkpoint;
			const settled = await runtime.readSignal(SubmissionSettled, PLACED, context);
			const lost = settled?.kind === "value" && settled.value.entry === undefined;
			const conversation = (await runtime.conversation(runtime.conversationId, context))!;
			await runtime.commit(async (tx) => {
				if (lost)
					await conversation.admit(tx, {
						type: "write",
						requestId: `${inboxPlugin.name}:${request}:kept`,
						entry: {
							kind: "pi.user",
							model: [{ role: "user", content: [{ type: "text", text }], timestamp: runtime.now() }],
						},
					});
				return DONE;
			}, context);
		},
	},
	abort: (_task, runtime, context) =>
		runtime.commit(() => ({ status: "terminal", outcome: { status: "aborted" } }), context),
});

/** What the agent is told, in the name of the person who did it; nothing when it withdrew the card or its place went. */
export function messageOf(
	title: string,
	{ kind, by, text }: Outcome,
): { readonly author: InputAuthor; readonly text: string } | undefined {
	const author: InputAuthor = by === undefined ? INBOX : { kind: "person", ...by };
	if (kind === "resolved") return { author, text: `Answer to the decision card "${title}":\n\n${text}` };
	if (kind === "declined")
		return { author, text: `Dismissed the decision card "${title}" without an answer. Don't ask the same again.` };
	if (kind === "expired") return { author: INBOX, text: `The decision card "${title}" expired without an answer.` };
	return undefined;
}
