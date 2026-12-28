// The decision card: Pi Roam draws the request around it, in the conversation and in the Inbox.
import { Markdown } from "@earendil-works/elanor-markdown/react";
import {
	Button,
	Chip,
	Field,
	Input,
	KeyboardKey,
	Notice,
	Separator,
	Stack,
	Text,
	TextArea,
} from "@earendil-works/elanor-react";
import {
	arr,
	BACKGROUND_CONTEXT,
	bool,
	int,
	nullable,
	obj,
	opt,
	Request,
	type RequestId,
	type Static,
	str,
} from "@earendil-works/pi-roam/v1";
import {
	CheckIcon,
	type RequestFormProps,
	slotOf,
	useHost,
	useMessages,
	usePageSlot,
} from "@earendil-works/pi-roam/v1/web";
import {
	type KeyboardEvent,
	type MouseEvent,
	type PointerEvent,
	type ReactNode,
	useEffect,
	useId,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import type { Decision, Question } from "../contract.ts";
import { messages } from "../messages.ts";
import styles from "./card.module.css";
import {
	answerOf,
	answersOf,
	type CardState,
	choiceForKey,
	choices,
	type Draft,
	EMPTY,
	firstState,
	keyOf,
	keysOf,
	pick,
	position,
	replyText,
	tooLongBy,
} from "./questions.ts";
import { inboxWeb } from "./web-plugin.ts";

type Props = RequestFormProps<Static<typeof Decision.input>, Static<typeof Decision.answer>>;
type Phase = "answering" | "undo" | "sending";

const UNDO_MS = 3000;
/** How long the check is seen before the next question opens. */
const ADVANCE_MS = 320;
/** So long after a question opened by itself no press on the card's buttons counts: it was meant for the question before. */
const CALM_MS = 600;
/** So long after the card appears or a question opens by itself the conversation has come to rest at its end. */
const REST_MS = 300;

/** What a person filled in, kept per person and device until it is sent; null until they touch the card. */
export const CardDrafts = inboxWeb.pageSlot<CardState | null>("card-drafts", {
	initial: null,
	stored: {
		version: 1,
		schema: nullable(
			obj({
				drafts: arr(obj({ chosen: arr(int()), text: opt(str()), other: opt(bool()) })),
				note: str(),
				current: int(),
			}),
		),
		evict: "last",
	},
});

export function DecisionCard({
	request,
	input,
	compact,
	status,
	mine,
	canAnswer,
	refreshing,
	decline,
	pending,
	failed,
}: Props) {
	const { t } = useMessages(messages);
	// An answered card's reply is in Pi's own line in the conversation; its Inbox page leaves it to the form.
	if (status !== "open" || (mine != null && !canAnswer))
		return !compact && mine ? (
			<Stack align="stretch" gap="small">
				<Separator />
				<Text className={styles.quiet}>{t("yourReply")}</Text>
				<Text className={styles.words}>{mine.text}</Text>
			</Stack>
		) : null;
	return (
		<Stack align="stretch" gap="medium">
			{input.text && (
				<div className={styles.markdown}>
					<Markdown text={input.text} />
				</div>
			)}
			{canAnswer || refreshing ? (
				<Answering
					decline={decline}
					declineFailed={failed}
					canDecline={canAnswer}
					declining={pending}
					questions={input.questions}
					request={request}
				/>
			) : (
				<ol className={styles.asked}>
					{input.questions.map(({ text }) => (
						<li key={text}>{text}</li>
					))}
				</ol>
			)}
		</Stack>
	);
}

function Answering({
	request,
	questions,
	decline,
	declineFailed,
	canDecline,
	declining,
}: {
	readonly request: RequestId;
	readonly questions: readonly Question[];
	readonly decline: () => Promise<void>;
	readonly declineFailed: boolean;
	readonly canDecline: boolean;
	readonly declining: boolean;
}) {
	const { t } = useMessages(messages);
	const { phase, failed, send, sendNow, undo } = useSending(request);
	const [stored, store] = usePageSlot(CardDrafts, request);
	const state = stored ?? firstState(questions);
	const { drafts, note, current } = state;
	const change = (edit: (before: CardState) => CardState) => store((before) => edit(before ?? firstState(questions)));

	const root = useRef<HTMLFieldSetElement>(null);
	const refocus = useRef(false);
	/** The button on which Enter goes on: one clicked, pressed with Space, or left for a letter. Enter presses any other. */
	const passed = useRef<Element | null>(null);
	/** The question that opens by itself in a moment. */
	const advance = useRef<{ readonly to: number; readonly timer: ReturnType<typeof setTimeout> }>(undefined);
	const stay = () => {
		clearTimeout(advance.current?.timer);
		advance.current = undefined;
	};
	// biome-ignore lint/correctness/useExhaustiveDependencies: only when the card leaves the page
	useEffect(() => stay, []);
	/** When the latest press went down, and when the open question opened by itself: never, where the person opened it. */
	const down = useRef(0);
	const opened = useRef(Number.NEGATIVE_INFINITY);
	const byItself = useRef(false);
	// biome-ignore lint/correctness/useExhaustiveDependencies: the time of each change of the open question
	useLayoutEffect(() => {
		opened.current = byItself.current ? performance.now() : Number.NEGATIVE_INFINITY;
		byItself.current = false;
	}, [current]);
	// What had the focus may be gone (a closed question, the Send button): the card takes it, so its keys go on.
	// biome-ignore lint/correctness/useExhaustiveDependencies: runs after the change that moved the focus
	useLayoutEffect(() => {
		if (!refocus.current) return;
		refocus.current = false;
		const field = phase === "answering" ? root.current?.querySelector<HTMLElement>("[data-answer] input") : undefined;
		(field ?? root.current)?.focus({ preventScroll: true });
	}, [current, phase, drafts[current]?.other]);

	// The room for the previews can put the open question above a phone's screen: its heading and first answer come into view.
	const appeared = useRef(false);
	// biome-ignore lint/correctness/useExhaustiveDependencies: as the card appears, and with each change of the open question
	useLayoutEffect(() => {
		const card = root.current;
		const isNew = !appeared.current;
		appeared.current = true;
		if (card === null) return;
		if (!isNew) showOpen(card);
		// The person opened it: it moves no more.
		if (!isNew && opened.current === Number.NEGATIVE_INFINITY) return;
		const over = new AbortController();
		const timer = setTimeout(() => {
			over.abort();
			if (!isWriting() && isAtEnd(card)) showOpen(card);
		}, REST_MS);
		const leave = () => {
			clearTimeout(timer);
			over.abort();
		};
		// Whatever the person does first, anywhere on the page, leaves the view to them.
		for (const sign of ["pointerdown", "touchstart", "wheel", "keydown"])
			window.addEventListener(sign, leave, { capture: true, passive: true, signal: over.signal });
		return leave;
	}, [current]);

	const answering = phase === "answering";
	const answered = questions.filter((question, index) => answerOf(question, drafts[index]) !== "").length;
	const last = current >= questions.length - 1;
	const open = questions[current];
	const reply = replyText(questions, state);
	const over = tooLongBy(reply);

	const go = (index: number) => {
		stay();
		const next = Math.min(questions.length - 1, Math.max(0, index));
		// The next question can open by itself while the person already writes a note.
		refocus.current = next !== current && root.current?.querySelector("textarea") !== document.activeElement;
		change((before) => ({ ...before, current: next }));
	};
	const goSoon = (to: number) => {
		stay();
		const timer = setTimeout(() => {
			byItself.current = true;
			go(to);
		}, ADVANCE_MS);
		advance.current = { to, timer };
	};
	const draft = (index: number, edit: (before: Draft) => Draft) =>
		change((before) => ({
			...before,
			drafts: before.drafts.map((one, at) => (at === index ? edit(one) : one)),
		}));
	const choose = (index: number, row: number) => {
		const question = questions[index]!;
		const custom = choices(question)[row]?.custom;
		stay();
		if (custom && !drafts[index]?.other) refocus.current = true;
		draft(index, (before) => pick(question, before, row));
		if (question.kind !== "multi" && !custom && index < questions.length - 1) goSoon(index + 1);
	};
	/** Also of a press that went down before the question opened and is let go after it. */
	const isStray = () => down.current - opened.current < CALM_MS;
	const onPointerDown = ({ target, timeStamp }: PointerEvent<HTMLElement>) => {
		down.current = timeStamp;
		if (isStray()) return;
		passed.current = (target as Element).closest("button");
		const waiting = advance.current;
		if (waiting === undefined) return;
		// The next question would open under this press, which may correct the answer: it waits until the press is over.
		clearTimeout(waiting.timer);
		const over = new AbortController();
		const release = () => {
			over.abort();
			if (advance.current === waiting) goSoon(waiting.to);
		};
		for (const end of ["pointerup", "pointercancel"]) window.addEventListener(end, release, { signal: over.signal });
	};
	/** A key's click has no detail. */
	const dropStray = (event: MouseEvent<HTMLElement>) => {
		if (event.detail === 0 || !isStray() || (event.target as Element).closest("button") === null) return;
		event.preventDefault();
		event.stopPropagation();
	};
	const submit = (now = false) => {
		if (!answering || declining || reply === "" || over > 0) return;
		stay();
		refocus.current = true;
		send(reply, now);
	};
	const takeBack = () => {
		refocus.current = true;
		undo();
	};

	const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
		const { key, shiftKey } = event;
		if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || event.nativeEvent.isComposing)
			return;
		const target = event.target as HTMLElement;
		const noted = target.tagName === "TEXTAREA";
		const field = noted || target.tagName === "INPUT";
		const act = keyAct();
		if (act === undefined) return;
		// Handled here: an Escape must not close the sheet around the card as well.
		event.preventDefault();
		event.stopPropagation();
		act();

		function keyAct(): (() => void) | undefined {
			// Held down, Enter would go on through the questions to Send and then past its undo.
			if (event.repeat && (key === "Escape" || (key === "Enter" && !(noted && shiftKey)))) return () => {};
			if (phase === "undo") {
				if (key === "Escape" || key.toLowerCase() === "u") return takeBack;
				// On a button Enter presses that button.
				return key === "Enter" && target.tagName !== "BUTTON" ? sendNow : undefined;
			}
			if (phase !== "answering") return undefined;
			if (key === " " && target.tagName === "BUTTON") {
				passed.current = target;
				return undefined;
			}
			if (key === "Enter") {
				if (noted) return shiftKey ? undefined : () => submit();
				if (target.closest("[data-action]")) return undefined;
				if (shiftKey) return () => submit(true);
				const pressable = target.tagName === "BUTTON" && target.ariaExpanded !== "true";
				if (pressable && target !== passed.current) return undefined;
				return last ? () => submit() : () => go(current + 1);
			}
			if (field && key === "Escape") return () => root.current?.focus({ preventScroll: true });
			if (noted) return undefined;
			if (key === "ArrowDown") return () => go(current + 1);
			if (key === "ArrowUp") return () => go(current - 1);
			if (field || open === undefined) return undefined;
			if (key === "Escape")
				return answerOf(open, drafts[current]) === "" ? undefined : () => draft(current, () => EMPTY);
			if (key === "/") return () => root.current?.querySelector("textarea")?.focus();
			const row = choiceForKey(open, key.toLowerCase());
			if (row === undefined) return undefined;
			return () => {
				passed.current = target;
				choose(current, row);
			};
		}
	};

	return (
		<fieldset
			aria-label={t("questions", questions.length)}
			className={styles.card}
			onBlur={({ target }) => {
				// Still the active element: only the window lost the focus, and gives it back to the same button.
				if (target === passed.current && target !== document.activeElement) passed.current = null;
			}}
			onClickCapture={dropStray}
			onKeyDown={onKeyDown}
			onMouseDownCapture={dropStray}
			onPointerDown={onPointerDown}
			ref={root}
			tabIndex={-1}
		>
			{questions.length > 1 && (
				<Stack align="center" direction="row" gap="auto">
					<Text className={styles.quiet}>{t("questions", questions.length)}</Text>
					<Stack align="center" direction="row" gap="small">
						<Text className={styles.quiet} render={<output />}>
							{t("progress", answered, questions.length)}
						</Text>
						<span aria-hidden="true" className={styles.dots}>
							{questions.map((question, index) => (
								<span
									data-answered={answerOf(question, drafts[index]) !== "" || undefined}
									key={question.text}
								/>
							))}
						</span>
					</Stack>
				</Stack>
			)}
			<div className={styles.questions}>
				{questions.map((question, index) => (
					<Item
						current={index === current}
						disabled={!answering}
						draft={drafts[index] ?? EMPTY}
						key={question.text}
						number={position(question, index)}
						onChoose={(row) => choose(index, row)}
						onOpen={() => go(index)}
						onText={(text) => draft(index, (before) => ({ ...before, text }))}
						question={question}
					/>
				))}
			</div>
			<TextArea
				aria-label={t("noteLabel")}
				disabled={!answering}
				onValueChange={(text) => change((before) => ({ ...before, note: text }))}
				placeholder={t("note")}
				rows={1}
				value={note}
			/>
			{(failed || declineFailed || over > 0) && (
				<Notice.Root live={false} semantic="negative">
					<Notice.Icon />
					<Notice.Title role="alert">
						{over > 0 ? t("tooLong", over) : t(failed ? "failed" : "declineFailed")}
					</Notice.Title>
				</Notice.Root>
			)}
			<Stack align="center" direction="row" gap="auto" wrap="wrap">
				<span className={styles.hints}>
					{phase === "undo" ? (
						<>
							<Hint keys={["Esc"]}>{t("undo")}</Hint>
							<Hint keys={["↵"]}>{t("sendNow")}</Hint>
						</>
					) : (
						open &&
						answering && (
							<>
								<Hint keys={[0, 1].flatMap((row) => keyOf(open, row) ?? [])}>{t("hintChoose")}</Hint>
								{questions.length > 1 && <Hint keys={["↑", "↓"]}>{t("hintMove")}</Hint>}
								<Hint keys={["↵"]}>{t(last ? "hintSend" : "hintNext")}</Hint>
								{answerOf(open, drafts[current]) && <Hint keys={["Esc"]}>{t("hintClear")}</Hint>}
							</>
						)
					)}
				</span>
				<span className={styles.actions} data-action="">
					{phase === "undo" ? (
						<>
							<Button hierarchy="tertiary" onClick={sendNow}>
								{t("sendNow")}
							</Button>
							<Button className={styles.undo} hierarchy="secondary" onClick={takeBack}>
								{t("undo")}
							</Button>
						</>
					) : (
						<>
							<Button
								disabled={declining || !canDecline || !answering}
								hierarchy="tertiary"
								onClick={() => void decline()}
							>
								{t("decline")}
							</Button>
							<Button
								disabled={declining || reply === "" || over > 0}
								onClick={() => submit()}
								pending={!answering}
							>
								{!answering
									? t("sending")
									: answered === 0 && note.trim()
										? t("sendNote")
										: answered > 0 && answered < questions.length
											? t("sendSome", answered, questions.length)
											: t("send")}
							</Button>
						</>
					)}
				</span>
			</Stack>
		</fieldset>
	);
}

/** Not while the person writes a note, which would leave the screen. */
function showOpen(card: HTMLElement) {
	if (card.querySelector("textarea") === document.activeElement) return;
	const head = card.querySelector("[aria-expanded=true]");
	for (const one of [head?.nextElementSibling?.querySelector("button, input"), head])
		one?.scrollIntoView({ block: "nearest", behavior: "instant" });
}

/** Whether the person has words in the field they are in, as in a message to the agent. */
function isWriting(): boolean {
	const at = document.activeElement;
	if (at instanceof HTMLTextAreaElement || at instanceof HTMLInputElement) return at.value !== "";
	return at instanceof HTMLElement && at.isContentEditable && at.innerText.trim() !== "";
}

/** Whether what scrolls around `card` stands at its end, as a conversation does by itself, with the card's own end in view. */
function isAtEnd(card: HTMLElement): boolean {
	let at = card.parentElement;
	while (at !== null && !(at.scrollHeight > at.clientHeight && /auto|scroll/.test(getComputedStyle(at).overflowY)))
		at = at.parentElement;
	if (at === null || card.getBoundingClientRect().bottom <= at.getBoundingClientRect().top) return false;
	// In Safari the conversation can count from its end.
	const isReversed = getComputedStyle(at).flexDirection === "column-reverse";
	return (isReversed ? -at.scrollTop : at.scrollHeight - at.clientHeight - at.scrollTop) <= 4;
}

/**
 * Sends a card's reply three seconds after Send, so it can be taken back. It calls the request itself, not the form's
 * `answer`: that one does nothing once the card is off the page, and leaving the page must not lose what was sent.
 */
function useSending(request: RequestId) {
	const host = useHost();
	const [phase, setPhase] = useState<Phase>("answering");
	const [failed, setFailed] = useState(false);
	const waiting = useRef<{ readonly timer: ReturnType<typeof setTimeout>; readonly fire: () => void }>(undefined);
	const take = () => {
		const now = waiting.current;
		waiting.current = undefined;
		clearTimeout(now?.timer);
		return now?.fire;
	};
	// biome-ignore lint/correctness/useExhaustiveDependencies: only when the card leaves the page
	useEffect(() => () => take()?.(), []);

	const deliver = async (text: string) => {
		setPhase("sending");
		try {
			await host.root(async (ctx) => {
				const { answer } = await ctx.get(Request, { request });
				if (answer === undefined) throw new Error("inbox: this card is not yours to answer");
				await answer({ answer: { text } }, ctx);
			}, BACKGROUND_CONTEXT);
			slotOf(host, CardDrafts, request).remove();
		} catch (error) {
			console.warn("inbox: an answer was not sent", error);
			setFailed(true);
			setPhase("answering");
		}
	};
	return {
		phase,
		failed,
		send: (text: string, now: boolean) => {
			setFailed(false);
			const fire = () => void deliver(text);
			if (now) return fire();
			waiting.current = { timer: setTimeout(() => take()?.(), UNDO_MS), fire };
			setPhase("undo");
		},
		sendNow: () => take()?.(),
		undo: () => {
			if (take() !== undefined) setPhase("answering");
		},
	};
}

function Item({
	question,
	number,
	draft,
	current,
	disabled,
	onOpen,
	onChoose,
	onText,
}: {
	readonly question: Question;
	readonly number: string;
	readonly draft: Draft;
	readonly current: boolean;
	readonly disabled: boolean;
	readonly onOpen: () => void;
	readonly onChoose: (row: number) => void;
	readonly onText: (text: string) => void;
}) {
	const { t } = useMessages(messages);
	const id = useId();
	const answers = answersOf(question, draft);
	const done = answers.length > 0;
	return (
		<div className={styles.question} data-current={current || undefined}>
			<button
				aria-controls={current ? id : undefined}
				aria-expanded={current}
				className={styles.head}
				disabled={disabled}
				onClick={onOpen}
				type="button"
			>
				<span className={styles.mark} data-on={done || undefined}>
					{done && !current ? <CheckIcon aria-hidden="true" /> : number}
				</span>
				<span className={styles.asks}>{question.text}</span>
				{!current && (
					<span className={styles.answer}>
						{done ? (
							<>
								<b>
									{number}
									{keysOf(question, answers)}
								</b>{" "}
								{answers.join(", ")}
							</>
						) : (
							t("notAnswered")
						)}
					</span>
				)}
				{current && question.kind === "multi" && <span className={styles.quiet}>{t("pickAny")}</span>}
			</button>
			{current && (
				<div className={styles.body} id={id}>
					{question.kind === "text" ? (
						<Written disabled={disabled} draft={draft} onText={onText} question={question} />
					) : question.kind === "scale" ? (
						<Scale disabled={disabled} draft={draft} onChoose={onChoose} question={question} />
					) : (
						<Options disabled={disabled} draft={draft} onChoose={onChoose} onText={onText} question={question} />
					)}
				</div>
			)}
		</div>
	);
}

type ControlProps = {
	readonly question: Question;
	readonly draft: Draft;
	readonly disabled: boolean;
	readonly onChoose: (row: number) => void;
	readonly onText: (text: string) => void;
};

function Written({ question, draft, disabled, onText }: Omit<ControlProps, "onChoose">) {
	const { t } = useMessages(messages);
	return (
		<Field.Root className={styles.field} data-answer="">
			<Input
				aria-label={t("answerTo", question.text)}
				disabled={disabled}
				onValueChange={onText}
				placeholder={question.placeholder ?? t("yourAnswer")}
				value={draft.text ?? ""}
			/>
		</Field.Root>
	);
}

function Scale({ question, draft, disabled, onChoose }: Omit<ControlProps, "onText">) {
	const chosen = draft.chosen[0] ?? -1;
	const { low, high } = question.scale!;
	return (
		<>
			<div className={styles.scale}>
				{choices(question).map(({ label }, row) => (
					<button
						aria-pressed={row === chosen}
						className={styles.step}
						data-below={row < chosen || undefined}
						disabled={disabled}
						key={label}
						onClick={() => onChoose(row)}
						type="button"
					>
						{label}
					</button>
				))}
			</div>
			{(low || high) && (
				<Stack direction="row" gap="auto">
					<Text className={styles.quiet}>{low}</Text>
					<Text className={styles.quiet}>{high}</Text>
				</Stack>
			)}
		</>
	);
}

function Options({ question, draft, disabled, onChoose, onText }: ControlProps) {
	const { t } = useMessages(messages);
	const [looked, look] = useState<number>();
	const list = choices(question);
	const previews = list.some(({ preview }) => preview);
	const shown = looked ?? draft.chosen[0] ?? 0;
	const seen = list[shown]?.preview ? shown : -1;
	return (
		<div className={styles.choosing} data-previews={previews || undefined}>
			<div className={styles.options} data-two={question.kind === "confirm" || undefined}>
				{list.map(({ label, detail, recommended, custom }, row) => {
					const on = custom ? draft.other === true : draft.chosen.includes(row);
					return (
						<div className={styles.option} data-custom={custom} data-on={on || undefined} key={label}>
							<button
								aria-pressed={on}
								className={styles.pick}
								disabled={disabled}
								onClick={() => onChoose(row)}
								onFocus={() => look(row)}
								onPointerEnter={() => look(row)}
								onPointerLeave={() => look(undefined)}
								type="button"
							>
								<span
									aria-hidden="true"
									className={styles.mark}
									data-many={question.kind === "multi" || undefined}
									data-on={on || undefined}
								>
									{on ? <CheckIcon /> : keyOf(question, row)}
								</span>
								<span className={styles.asks}>
									{custom
										? t("somethingElse")
										: question.kind === "confirm"
											? t(row === 0 ? "yes" : "no")
											: label}
									{detail && <span className={styles.detail}>{detail}</span>}
								</span>
								{recommended && (
									<Chip.Root density="compact" variant="soft">
										<Chip.Label>{t("myPick")}</Chip.Label>
									</Chip.Root>
								)}
							</button>
							{custom && on && <Written disabled={disabled} draft={draft} onText={onText} question={question} />}
						</div>
					);
				})}
			</div>
			{previews && (
				<section
					aria-label={t("previewOf", list[shown]!.custom ? t("somethingElse") : list[shown]!.label)}
					className={`${styles.markdown} ${styles.previews}`}
				>
					{/* All in one place, one of them seen: the room is the tallest one's, so no option moves as another is looked at. */}
					{list.map(
						({ label, preview }, row) =>
							preview && (
								<div className={styles.preview} data-seen={row === seen || undefined} key={label}>
									<Text className={styles.quiet}>{t("previewOf", label)}</Text>
									<Markdown text={preview} />
								</div>
							),
					)}
					<div className={styles.preview} data-seen={seen < 0 || undefined}>
						<Text className={styles.quiet}>{t("noPreview")}</Text>
					</div>
				</section>
			)}
		</div>
	);
}

function Hint({ keys, children }: { readonly keys: readonly string[]; readonly children: ReactNode }) {
	return keys.length === 0 ? null : (
		<span>
			{keys.map((key) => (
				<KeyboardKey key={key}>{key}</KeyboardKey>
			))}{" "}
			{children}
		</span>
	);
}
