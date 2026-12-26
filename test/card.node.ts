// The card a page's case answers, on its server: asked by a session's agent, and how it ended there.
import {
	BACKGROUND_CONTEXT as context,
	type RequestId,
	type SessionId,
	type Static,
	until,
} from "@earendil-works/pi-roam/v1";
import { RequestOutcomeOf } from "@earendil-works/pi-roam/v1/server";
import { agentAsks, caseServer } from "@earendil-works/pi-roam/v1/testing";
import { Decision } from "../contract.ts";

export async function ask(session: SessionId, input: Static<typeof Decision.input>): Promise<RequestId> {
	return agentAsks(caseServer().host, session, Decision, { input, why: "" }, context);
}

/** The answer the server took, once it has one. */
export async function answered(request: RequestId): Promise<string> {
	return caseServer().host.root(async (ctx) => {
		const { outcome } = await ctx.get(RequestOutcomeOf, { request });
		const ended = await until(outcome, ({ kind }) => kind !== "open", ctx);
		if (ended.kind !== "resolved") throw new Error(`the card is ${ended.kind}`);
		return (ended.result as { text: string }).text;
	}, context);
}
