// The courier is installed in every conversation, whatever the switches: a card already asked still brings its answer.
import { agentTool, defineFacet, Workspace } from "@earendil-works/pi-roam/v1";
import { defineExtension } from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins, switchedTools, switchesTools } from "@earendil-works/pi-roam/v1/worker/harness";
import { INBOX_SWITCHES, InboxTools } from "./contract.ts";
import { inboxPlugin } from "./plugin.ts";
import { Courier } from "./src/courier.ts";
import { inboxTools } from "./src/tools.ts";

export default defineFacet((_host, self) => {
	self.contribute(HarnessPlugins, [defineExtension({ name: inboxPlugin.id("courier"), tasks: [Courier] })]);
	switchedTools(self, InboxTools, inboxTools());
	switchesTools(self, InboxTools, {
		description: "Decision cards: ask people several questions at once, with options, details and your pick.",
		instructions:
			"Use ask for several questions, or for one whose options need a detail, a preview or your recommendation. " +
			`For one plain question use ${agentTool(Workspace.name, "ask")}. Ask only what you can't decide or find out.`,
		names: INBOX_SWITCHES,
		seed: "Decision cards",
	});
});
