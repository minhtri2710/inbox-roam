import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { CheckRow, InboxIcon, requestForm } from "@earendil-works/pi-roam/v1/web";
import { switchesPage } from "@earendil-works/pi-roam/v1/web/harness";
import { Decision, INBOX_SWITCHES, InboxTools } from "./contract.ts";
import { messages } from "./messages.ts";
import { DecisionCard } from "./src/card.tsx";

export default defineFacet((_host, self) => {
	self.contribute(Translations, messages.translations);
	requestForm(self, Decision, DecisionCard, { icon: InboxIcon, keepDraft: true });
	switchesPage(self, InboxTools, {
		makeRow: CheckRow,
		title: messages.message("kindTitle"),
		icon: InboxIcon,
		switches: INBOX_SWITCHES,
		note: messages.message("toolsNote"),
		hiddenLine: messages.message("toolsHidden"),
		labels: { ask: { label: messages.message("toolAsk") } },
	});
});
