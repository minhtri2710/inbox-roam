// The rules of a card without a page: what an agent may ask, what a person's picks mean, and the reply's format.
import { ANSWER_MAX, ASKED_MAX, type Question } from "../contract.ts";

/** The agent's words for the row the card adds itself; the reply never holds it. */
export const CUSTOM = "Something else…";
const DUPLICATE_CUSTOM = /^(something else|other)[.…]*$/i;

export type Choice = NonNullable<Question["options"]>[number] & { readonly custom?: true };

/** A person's answer to one question so far: the chosen rows, and what they typed. */
export type Draft = { readonly chosen: readonly number[]; readonly text?: string; readonly other?: boolean };

/** What a person did on a card so far: a draft per question, in order. */
export type CardState = { readonly drafts: readonly Draft[]; readonly note: string; readonly current: number };

export const EMPTY: Draft = { chosen: [] };

/** The questions as asked, trimmed and without fields of another kind; throws what the agent has to change. */
export function checkQuestions(questions: readonly Question[]): Question[] {
	const refs = new Set<string>();
	const texts = new Set<string>();
	const asked = questions.map((question, index) => {
		const where = `question ${question.ref ?? index + 1}`;
		const text = question.text.trim();
		if (text === "") throw new Error(`${where} has no text`);
		if (texts.has(text)) throw new Error(`${where} repeats another question's text; word each differently`);
		texts.add(text);
		const ref = question.ref?.trim();
		if (ref) {
			if (refs.has(ref)) throw new Error(`${where} repeats another question's ref`);
			refs.add(ref);
		}
		const kept: Question = { text, kind: question.kind, ...(ref ? { ref } : {}) };
		if (question.kind === "choice" || question.kind === "multi") kept.options = checkOptions(question, where);
		else if (question.kind === "scale") {
			const { scale } = question;
			if (scale === undefined) throw new Error(`${where} needs scale { min, max }`);
			if (scale.max <= scale.min || scale.max - scale.min > 9)
				throw new Error(`${where}: a scale runs upward over at most 10 steps`);
			kept.scale = scale;
		} else if (question.kind === "text" && question.placeholder?.trim()) {
			kept.placeholder = question.placeholder.trim();
		}
		return kept;
	});
	const length = asked.reduce((sum, question) => sum + longestReply(question), 0);
	if (length > ASKED_MAX)
		throw new Error(
			`the questions and options are too long together: an answer to all of them would repeat up to ${length} ` +
				`characters, and ${ASKED_MAX} fit; shorten them, move words to the card's text or an option's detail, ` +
				"or ask several cards",
		);
	return asked;
}

/** At most this many characters of a full reply are the question's own: its text and ref, keys, labels and marks. */
function longestReply(question: Question): number {
	const labels = choices(question).map(({ label }) => label.length + ", ".length);
	const picked = question.kind === "multi" ? labels.reduce((sum, one) => sum + one, 0) : Math.max(0, ...labels);
	const keys = 2 * (question.options?.length ?? 0);
	return (
		(question.ref?.length ?? 0) + keys + ". ".length + question.text.length + ": ".length + picked + "\n\n".length
	);
}

/** How many characters `reply` is over what an answer may hold, counted as Pi does. */
export const tooLongBy = (reply: string) => Math.max(0, [...reply].length - ANSWER_MAX);

function checkOptions(question: Question, where: string): Choice[] {
	const options = (question.options ?? []).map(({ label, key, detail, recommended, preview }) => {
		const letter = key?.trim().toLowerCase();
		if (letter && !/^[a-z]$/.test(letter))
			throw new Error(`${where}: option key "${key}" is not one letter a-z; change it or leave it out`);
		return {
			label: label.trim(),
			...(letter ? { key: letter } : {}),
			...(detail?.trim() ? { detail: detail.trim() } : {}),
			...(recommended ? { recommended: true } : {}),
			...(preview?.trim() ? { preview } : {}),
		};
	});
	if (options.length < 2) throw new Error(`${where} needs at least two options`);
	if (options.some(({ label }) => label === "")) throw new Error(`${where} has an option without a label`);
	if (options.some(({ label }) => DUPLICATE_CUSTOM.test(label)))
		throw new Error(`${where}: the card offers "${CUSTOM}" itself; leave that option out`);
	if (new Set(options.map(({ label }) => label)).size < options.length)
		throw new Error(`${where} repeats an option label`);
	const keys = options.flatMap(({ key }) => (key ? [key] : []));
	if (new Set(keys).size < keys.length) throw new Error(`${where} repeats an option key`);
	return options;
}

/** The rows a question offers, in order; none for a written answer. */
export function choices(question: Question): Choice[] {
	if (question.kind === "text") return [];
	if (question.kind === "scale") {
		const { min, max } = question.scale!;
		return Array.from({ length: max - min + 1 }, (_, step) => ({ label: String(min + step) }));
	}
	const offered =
		question.kind === "confirm"
			? [
					{ label: "Yes", key: "y" },
					{ label: "No", key: "n" },
				]
			: (question.options ?? []);
	return [...offered, { label: CUSTOM, custom: true }];
}

export const position = (question: Question, index: number) => question.ref ?? String(index + 1);

/** The key that picks row `index`, as its cap shows it. */
export function keyOf(question: Question, index: number): string | undefined {
	const list = choices(question);
	const choice = list[index];
	if (question.kind === "scale") return choice?.label.length === 1 ? choice.label : undefined;
	if (choice?.key) return choice.key;
	if (choice?.custom && !list.some(({ key }) => key === "o")) return "o";
	return index < 9 ? String(index + 1) : undefined;
}

export function choiceForKey(question: Question, key: string): number | undefined {
	const list = choices(question);
	// A step of a scale is picked by its number, any other row by its letter or its place.
	if (question.kind !== "scale" && /^[1-9]$/.test(key))
		return Number(key) <= list.length ? Number(key) - 1 : undefined;
	const index = list.findIndex((_, row) => keyOf(question, row) === key);
	return index < 0 ? undefined : index;
}

/** A card as it opens: the agent's picks selected, on the first question without one. */
export function firstState(questions: readonly Question[]): CardState {
	const drafts = questions.map((question) => {
		const chosen = choices(question).flatMap(({ recommended }, row) => (recommended ? [row] : []));
		return { chosen: question.kind === "multi" ? chosen : chosen.slice(0, 1) };
	});
	const open = drafts.findIndex(({ chosen }) => chosen.length === 0);
	return { drafts, note: "", current: Math.max(0, open) };
}

/** `draft` after row `row` was pressed: any number of rows for multi, else that one. */
export function pick(question: Question, draft: Draft, row: number): Draft {
	const custom = choices(question)[row]?.custom === true;
	if (question.kind !== "multi") return { ...draft, chosen: custom ? [] : [row], other: custom };
	if (custom) return { ...draft, other: !draft.other };
	const chosen = draft.chosen.includes(row)
		? draft.chosen.filter((one) => one !== row)
		: [...draft.chosen, row].sort((a, b) => a - b);
	return { ...draft, chosen };
}

/** What a draft answers, one entry per picked option; none while it says nothing. */
export function answersOf(question: Question, draft: Draft | undefined): string[] {
	if (draft === undefined) return [];
	const typed = draft.text?.trim() ? [draft.text.trim()] : [];
	if (question.kind === "text") return typed;
	const list = choices(question);
	const picked = draft.chosen.flatMap((row) => (list[row] && !list[row].custom ? [list[row].label] : []));
	if (question.kind === "multi") return draft.other ? [...picked, ...typed] : picked;
	return draft.other ? typed : picked.slice(0, 1);
}

export const answerOf = (question: Question, draft: Draft | undefined) => answersOf(question, draft).join(", ");

/** The keys of what was picked, as in 2a,c; empty when one of the answers has none. */
export function keysOf(question: Question, answers: readonly string[]): string {
	const keys = (question.options ?? []).flatMap(({ key, label }) => (key && answers.includes(label) ? [key] : []));
	return keys.length === answers.length ? keys.join(",") : "";
}

/** The one message the agent gets: a paragraph per answered question, then the note. */
export function replyText(questions: readonly Question[], { drafts, note }: CardState): string {
	const lines = questions.flatMap((question, index) => {
		const answers = answersOf(question, drafts[index]);
		if (answers.length === 0) return [];
		const answer = answers.join(", ");
		if (!question.ref) return [`${question.text}: ${answer}`];
		const keys = keysOf(question, answers);
		return [keys ? `${question.ref}${keys}. ${question.text}: ${answer}` : `${question.ref}: ${answer}`];
	});
	if (note.trim()) lines.push(lines.length > 0 ? `Note: ${note.trim()}` : note.trim());
	return lines.join("\n\n");
}
