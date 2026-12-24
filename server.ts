import { allow, constant, defineFacet, deny, SessionRequests, until } from "@earendil-works/pi-roam/v1";
import { switchesValue } from "@earendil-works/pi-roam/v1/harness";
import { RequestOutcomeOf, serveRequestTypes } from "@earendil-works/pi-roam/v1/server";
import { serveToolSwitches } from "@earendil-works/pi-roam/v1/server/harness";
import { Decision, INBOX_SWITCHES, InboxTools, Outcomes } from "./contract.ts";
import { inboxPlugin } from "./plugin.ts";

const Switches = inboxPlugin.thingValue(InboxTools, "switches", switchesValue(INBOX_SWITCHES));

export default defineFacet((host, self) => {
	serveRequestTypes(self, [Decision]);
	serveToolSwitches(host, InboxTools, INBOX_SWITCHES, Switches);
	host.serve(
		Outcomes,
		(_params, _principal, { session }) => ({
			read: async ({ request }, ctx) => {
				// Refuses a request another session raised.
				const row = await (await ctx.get(SessionRequests, { session })).read({ request }, ctx);
				if (row.type !== Decision.name) return { kind: "closed" };
				const { outcome: live } = await ctx.get(RequestOutcomeOf, { request });
				const outcome = await until(live, () => true, ctx);
				if (outcome.kind === "resolved") {
					const [first] = outcome.answers;
					const { text } = outcome.result as { text: string };
					return {
						kind: "resolved",
						text,
						...(first?.name === undefined ? {} : { by: { person: first.person, name: first.name } }),
					};
				}
				if (outcome.kind === "declined")
					return {
						kind: "declined",
						...(outcome.name === undefined ? {} : { by: { person: outcome.by, name: outcome.name } }),
					};
				return { kind: outcome.kind === "gone" ? "closed" : outcome.kind };
			},
		}),
		{
			admit: (_params, principal) =>
				constant(
					principal.kind === "worker"
						? allow({ session: principal.session })
						: deny("inbox: a session's worker only"),
				),
		},
	);
});
