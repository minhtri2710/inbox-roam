import { agentTool, invalid, obj, type RequestId, SessionRequestReceipt, Workspace } from "@earendil-works/pi-roam/v1";
import { answered, defineTool } from "@earendil-works/pi-roam/v1/worker/harness";
import { CardFields, InboxTools } from "../contract.ts";
import { Courier, isRefusal, RAISED, Raised, raise } from "./courier.ts";
import { checkQuestions } from "./questions.ts";

export const inboxTools = () => [ask()];

function ask() {
	return defineTool({
		name: agentTool(InboxTools.name, "ask"),
		description:
			"Asks people in this session one or more questions in a decision card, in this conversation and in their " +
			"Inbox. Answers at once with the request's id; the answers come later as one message, such as " +
			'"1a. Cache strategy: Stale-while-revalidate". End your turn if you need them to go on, and don\'t repeat ' +
			"the card in your reply. To approve an action, name it in title, and in text what was checked and the risk. " +
			`Withdraw a card that is no longer needed with ${agentTool(Workspace.name, "withdraw")}({ request }).`,
		parameters: obj(CardFields),
		structuredOutputSchema: SessionRequestReceipt,
		execute: async ({ title, text, questions }, api, context) => {
			const card = {
				title: title.trim(),
				...(text?.trim() ? { text: text.trim() } : {}),
				questions: checked(() => checkQuestions(questions)),
			};
			if (card.title === "") throw invalid("args", "title is empty: say the decision in one line");
			const { callId, conversationId } = api;
			const taskId = await api.commit(
				(tx) =>
					tx.createTask(
						Courier,
						{ card, callId },
						{ ownership: { kind: "conversation" }, conversationId, background: true },
					),
				context,
			);
			// Untold, the task raises the card again itself, which gives it the same request.
			const tell = (raised: { request?: RequestId }) =>
				api
					.commit((tx) => tx.signal(taskId, Raised, RAISED, raised), context)
					.catch((error) => console.warn("inbox: a card's task was not told how its raise went", error));
			try {
				const receipt = await raise(card, { conversationId, callId, taskId }, context);
				await tell({ request: receipt.request });
				return answered(receipt);
			} catch (error) {
				if (isRefusal(error)) {
					await tell({});
					throw error;
				}
				context.abortSignal?.throwIfAborted();
				throw new Error(
					"The card may already be open: Pi's reply was lost, and Pi makes sure of it within a few minutes. " +
						"Don't ask again: the answers, or a message that it could not be asked, will come here.",
					{ cause: error },
				);
			}
		},
	});
}

function checked<T>(check: () => T): T {
	try {
		return check();
	} catch (error) {
		throw invalid("args", (error as Error).message);
	}
}
