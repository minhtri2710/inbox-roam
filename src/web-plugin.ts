import { plugin } from "@earendil-works/pi-roam/v1/web";
import { inboxPlugin } from "../plugin.ts";

export const inboxWeb = plugin(inboxPlugin.name);
