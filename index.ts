import type { OpenClawPluginApi } from "openclaw/plugin-sdk";
import { buildChannelConfigSchema } from "openclaw/plugin-sdk";
import { goCqhttpPlugin } from "./src/channel.ts";
import { setGoCqhttpRuntime } from "./src/runtime.ts";
import { GoCqhttpConfigSchema } from "./src/schema.ts";

const plugin = {
  id: "go-cqhttp",
  name: "go-cqhttp",
  description: "go-cqhttp reverse WebSocket channel plugin for QQ",
  configSchema: buildChannelConfigSchema(GoCqhttpConfigSchema),
  register(api: OpenClawPluginApi) {
    // Set up runtime with plugin-sdk APIs
    setGoCqhttpRuntime(api.runtime);
    api.registerChannel({ plugin: goCqhttpPlugin });
  },
};

export default plugin;
