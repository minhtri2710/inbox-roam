// What an agent asks in one decision card, the request type that carries it, and the switch of the asking tool.
import {
	arr,
	bool,
	described,
	int,
	invalid,
	method,
	obj,
	oneOf,
	opt,
	PersonId,
	participant,
	type RequestId,
	Server,
	SessionId,
	type Static,
	str,
} from "@earendil-works/pi-roam/v1";
import { toolSwitches } from "@earendil-works/pi-roam/v1/harness";
import { messages } from "./messages.ts";
import { inboxPlugin } from "./plugin.ts";

export { messages } from "./messages.ts";

/** The longest answer in characters, and how much of it a card's own words may fill: the rest is the person's. */
export const ANSWER_MAX = 60_000;
export const ASKED_MAX = 45_000;

const Option = obj({
	label: described(str({ min: 1, max: 1000 }), "What is chosen, in a few words."),
	key: opt(described(str({ max: 40 }), "One letter a-z that picks it, echoed in the reply: 1a.")),
	detail: opt(described(str({ max: 4000 }), "What choosing it means, in a sentence.")),
	recommended: opt(described(bool(), "Your pick: selected from the start and marked as yours.")),
	preview: opt(described(str({ max: 20_000 }), "Markdown shown beside the options: code, a diagram, sample text.")),
});

export const Question = obj({
	text: described(str({ min: 1, max: 4000 }), "The question. Each in a card is worded differently."),
	kind: described(
		oneOf("choice", "multi", "confirm", "text", "scale"),
		"choice: one option; multi: any number; confirm: Yes or No; text: written; scale: a number.",
	),
	ref: opt(described(str({ max: 40 }), "A short number or name the reply starts with: 1.")),
	options: opt(
		described(arr(Option, { max: 26 }), 'choice and multi: two or more. The card adds "Something else…" itself.'),
	),
	placeholder: opt(described(str({ max: 400 }), "text: a hint in the empty field.")),
	scale: opt(
		described(
			obj({ min: int(), max: int(), low: opt(str({ max: 200 })), high: opt(str({ max: 200 })) }),
			"scale: at most 10 steps from min to max; low and high name its ends.",
		),
	),
});
export type Question = Static<typeof Question>;

export const CardFields = {
	title: described(str({ min: 1, max: 1000 }), "The decision in one line, as the card's heading."),
	text: opt(described(str({ max: 20_000 }), "Markdown: what the person must know to decide without asking back.")),
	questions: described(arr(Question, { min: 1, max: 30 }), "Asked in this order, one open at a time."),
};

/** The answer is the compact reply as the agent gets it; Pi's own cards show an answer of this shape in words. */
export const Decision = inboxPlugin.request("decision", {
	version: 1,
	input: obj(CardFields),
	answer: obj({ text: str({ min: 1, max: ANSWER_MAX }) }),
	raisedBy: "agents",
	workerRaise: true,
	// Pi's own notice says only that a request settled. The card's task (src/courier.ts) brings the answer itself.
	notice: false,
	answeredBy: { atLeast: participant },
	lasts: 30 * 86_400_000,
	title: messages.message("requestTitle"),
	describe: ({ title }) => title,
	validateAnswer: (_card, { text }) => {
		if (text.trim() === "") throw invalid("args", "inbox: an empty answer");
	},
	waiting: "Waiting for your decision",
});

export const Outcome = obj({
	kind: oneOf("open", "resolved", "declined", "expired", "closed"),
	by: opt(obj({ person: PersonId, name: str() })),
	text: opt(str()),
});
export type Outcome = Static<typeof Outcome>;

/** How a card of the calling session ended, and who ended it. */
export const Outcomes = inboxPlugin.remote("outcomes", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	admission: obj({ session: SessionId }),
	methods: { read: method(obj({ request: str<RequestId>() }), Outcome) },
});

export const INBOX_SWITCHES = ["ask"] as const;

export const InboxTools = inboxPlugin.thing("tools", toolSwitches(INBOX_SWITCHES, "Decision cards"));
