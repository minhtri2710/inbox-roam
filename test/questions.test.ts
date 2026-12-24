import assert from "node:assert/strict";
import { it } from "node:test";
import { checkValue } from "@earendil-works/pi-roam/v1";
import { Decision, type Question } from "../contract.ts";
import {
	type CardState,
	checkQuestions,
	choiceForKey,
	choices,
	type Draft,
	EMPTY,
	firstState,
	keyOf,
	pick,
	replyText,
} from "../src/questions.ts";

const CACHE: Question = {
	ref: "1",
	text: "Cache strategy",
	kind: "choice",
	options: [
		{ label: "Serve stale", key: "a", recommended: true },
		{ label: "Short lifetime", key: "b" },
	],
};
const ROUTES: Question = {
	ref: "2",
	text: "Routes to bypass",
	kind: "multi",
	options: [{ label: "/cart", key: "a" }, { label: "/checkout", key: "b" }, { label: "/search" }],
};
const FLAG: Question = { ref: "3", text: "Behind a flag?", kind: "confirm" };
const NAME: Question = { text: "Name of the flag", kind: "text" };
const RISK: Question = { ref: "5", text: "Risk", kind: "scale", scale: { min: 0, max: 5 } };
const ALL = [CACHE, ROUTES, FLAG, NAME, RISK];

const state = (drafts: readonly Draft[], note = ""): CardState => ({ drafts, note, current: 0 });

it("writes one paragraph per answered question, with its ref and keys, then the note", () => {
	const drafts = [
		{ chosen: [0] },
		{ chosen: [0, 1] },
		{ chosen: [1] },
		{ chosen: [], text: " fast-cache " },
		{ chosen: [3] },
	];
	assert.equal(
		replyText(ALL, state(drafts, "after Monday")),
		[
			"1a. Cache strategy: Serve stale",
			"2a,b. Routes to bypass: /cart, /checkout",
			"3: No",
			"Name of the flag: fast-cache",
			"5: 3",
			"Note: after Monday",
		].join("\n\n"),
	);
});

it("leaves out what is not answered, and sends a note on its own as it is", () => {
	assert.equal(replyText(ALL, state([EMPTY, EMPTY, { chosen: [0] }, EMPTY, EMPTY])), "3: Yes");
	assert.equal(
		replyText(
			ALL,
			state(
				ALL.map(() => EMPTY),
				" later ",
			),
		),
		"later",
	);
	assert.equal(replyText(ALL, state(ALL.map(() => EMPTY))), "");
});

it("answers in the person's own words, beside picks only where several are allowed", () => {
	const own = { chosen: [0], other: true, text: "/account" };
	assert.equal(replyText([CACHE], state([{ chosen: [], other: true, text: "Purge" }])), "1: Purge");
	assert.equal(replyText([ROUTES], state([own])), "2: /cart, /account");
	assert.equal(replyText([ROUTES], state([{ ...own, other: false }])), "2a. Routes to bypass: /cart");
	assert.equal(replyText([CACHE], state([{ chosen: [], other: true, text: " " }])), "");
});

it("opens with the agent's picks, on the first question without one", () => {
	const first = firstState(ALL);
	assert.deepEqual(first.drafts[0], { chosen: [0] });
	assert.equal(first.current, 1);
	assert.equal(firstState([CACHE]).current, 0);
});

it("adds a free row to every choice, never to text or a scale", () => {
	const custom = (question: Question) => choices(question).filter((choice) => choice.custom).length;
	assert.deepEqual(ALL.map(custom), [1, 1, 1, 0, 0]);
});

it("picks by letter, place and step", () => {
	assert.equal(choiceForKey(CACHE, "b"), 1);
	assert.equal(choiceForKey(CACHE, "2"), 1);
	assert.equal(choiceForKey(CACHE, "o"), 2);
	assert.equal(choiceForKey(CACHE, "9"), undefined);
	assert.equal(choiceForKey(FLAG, "n"), 1);
	assert.equal(keyOf(ROUTES, 2), "3");
	// A step by its own number, not by its place.
	assert.equal(choiceForKey(RISK, "0"), 0);
	assert.equal(choiceForKey(RISK, "3"), 3);
	assert.equal(choiceForKey(NAME, "a"), undefined);
});

it("replaces a single pick and toggles one of several", () => {
	assert.deepEqual(pick(CACHE, { chosen: [0] }, 1).chosen, [1]);
	assert.deepEqual(pick(CACHE, { chosen: [0] }, 2), { chosen: [], other: true });
	assert.deepEqual(pick(ROUTES, { chosen: [2] }, 0).chosen, [0, 2]);
	assert.deepEqual(pick(ROUTES, { chosen: [0, 2] }, 0).chosen, [2]);
});

it("says what to change in a card that can't be asked", () => {
	const refused = (question: Partial<Question>, why: RegExp) =>
		assert.throws(() => checkQuestions([{ text: "Which?", kind: "choice", ...question }]), why);
	refused({ options: [{ label: "Only" }] }, /at least two options/);
	refused({ options: [{ label: "A" }, { label: "Other" }] }, /offers "Something else…" itself/);
	refused({ options: [{ label: "A" }, { label: "A" }] }, /repeats an option label/);
	refused({ options: [{ label: "A", key: "1" }, { label: "B" }] }, /not one letter/);
	refused({ kind: "scale" }, /needs scale/);
	refused({ kind: "scale", scale: { min: 1, max: 20 } }, /at most 10 steps/);
	refused({ text: "  " }, /no text/);
	assert.throws(() => checkQuestions([FLAG, { ...FLAG, ref: "4" }]), /word each differently/);
	assert.throws(() => checkQuestions([FLAG, { ...NAME, ref: "3" }]), /ref/);
});

it("refuses a card whose full answer would not fit, and leaves room for the person's own words in any other", () => {
	const confirms = (length: number): Question[] =>
		Array.from({ length: 30 }, (_, index) => ({ kind: "confirm", text: String(index).padEnd(length, "x") }));
	assert.throws(() => checkQuestions(confirms(2500)), /too long together.*shorten/i);
	const many = Array.from({ length: 26 }, (_, index) => ({ label: `${index}`.padEnd(1000, "y") }));
	assert.throws(
		() =>
			checkQuestions([
				{ ...ROUTES, options: many },
				{ ...ROUTES, ref: "9", text: "And?", options: many },
			]),
		/too long together/,
	);
	const fits = checkQuestions(confirms(1300));
	const reply = replyText(
		fits,
		state(
			fits.map(() => ({ chosen: [0] })),
			"n".repeat(15_000),
		),
	);
	assert.equal(checkValue(Decision.answer, { text: reply }), undefined);
});
