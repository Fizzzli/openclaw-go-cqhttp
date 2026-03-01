import {
  buildChannelConfigSchema,
  DEFAULT_ACCOUNT_ID,
  type ChannelPlugin,
  type OpenClawConfig,
} from "openclaw/plugin-sdk";
import { GoCqhttpConfigSchema, type ResolvedGoCqhttpAccount, type GoCqhttpMessageEvent } from "./schema.ts";
import {
  startGoCqhttpServer,
  stopGoCqhttpServer,
  callGoCqhttpApi,
  onGoCqhttpMessage,
  getGoCqhttpRuntime,
} from "./runtime.ts";
import { createGoCqhttpReplyDispatcher } from "./reply-dispatcher.ts";
import {
  isGoCqhttpDmAllowed,
  isGoCqhttpGroupAllowed,
  isGoCqhttpGroupSenderAllowed,
  resolveGoCqhttpGroupConfig,
  buildPairingReply,
} from "./policy.ts";

// go-cqhttp channel metadata
const meta = {
  id: "go-cqhttp",
  label: "go-cqhttp",
  selectionLabel: "go-cqhttp (QQ)",
  detailLabel: "QQ Bot via go-cqhttp",
  docsPath: "/channels/go-cqhttp",
  docsLabel: "go-cqhttp",
  blurb: "QQ bot integration via go-cqhttp reverse WebSocket.",
  systemImage: "message.fill",
};

/**
 * Resolve go-cqhttp account configuration
 */
export function resolveGoCqhttpAccount(cfg: OpenClawConfig, accountId?: string): ResolvedGoCqhttpAccount {
  const id = accountId ?? DEFAULT_ACCOUNT_ID;
  const goCqConfig = (cfg.channels?.["go-cqhttp"] as Record<string, unknown> | undefined) ?? {};
  const accounts = (goCqConfig.accounts as Record<string, unknown> | undefined) ?? {};
  const accountConfig = (accounts[id] as Record<string, unknown> | undefined) ?? {};

  const allowFromRaw = (accountConfig.allowFrom as string[] | undefined) ?? [];
  const allowFrom = Array.isArray(allowFromRaw) ? allowFromRaw.map(String) : [];

  return {
    accountId: id,
    name: (accountConfig.name as string | undefined) ?? "QQ Bot",
    enabled: (accountConfig.enabled as boolean | undefined) ?? true,
    host: (accountConfig.host as string | undefined) ?? "0.0.0.0",
    port: (accountConfig.port as number | undefined) ?? 8080,
    accessToken: (accountConfig.accessToken as string | undefined),
    allowFrom,
    dmPolicy: ((accountConfig.dmPolicy as string | undefined) ?? "pairing") as "pairing" | "open" | "allowlist",
    config: accountConfig as ResolvedGoCqhttpAccount["config"],
  };
}

/**
 * List all configured account IDs
 */
function listGoCqhttpAccountIds(cfg: OpenClawConfig): string[] {
  const goCqConfig = (cfg.channels?.["go-cqhttp"] as Record<string, unknown> | undefined) ?? {};
  const accounts = (goCqConfig.accounts as Record<string, unknown> | undefined) ?? {};
  const ids = Object.keys(accounts);
  return ids.length > 0 ? ids : [DEFAULT_ACCOUNT_ID];
}

/**
 * Extract text content from go-cqhttp message
 */
function extractMessageText(event: GoCqhttpMessageEvent): string {
  if (typeof event.message === "string") {
    return event.message;
  }

  // Array format (CQ code segments)
  if (Array.isArray(event.message)) {
    return event.message
      .filter((seg) => seg.type === "text")
      .map((seg) => (seg.data as { text?: string })?.text ?? "")
      .join("");
  }

  return "";
}

/**
 * Build a go-cqhttp message from text
 */
function buildMessagePayload(text: string, autoEscape?: boolean): Record<string, unknown> {
  if (autoEscape) {
    return { message: text };
  }

  // Support basic markdown-like formatting via CQ codes
  // For now, just send as plain text
  return { message: text };
}

export const goCqhttpPlugin: ChannelPlugin<ResolvedGoCqhttpAccount> = {
  id: "go-cqhttp",
  meta: {
    ...meta,
    quickstartAllowFrom: true,
  },
  pairing: {
    idLabel: "qqNumber",
    normalizeAllowEntry: (entry) => {
      // Strip qq: prefix if present
      return entry.replace(/^qq:/i, "").trim();
    },
    notifyApproval: async ({ cfg, id }) => {
      // Send approval notification via QQ
      const account = resolveGoCqhttpAccount(cfg);
      try {
        await callGoCqhttpApi(account.accountId, "send_private_msg", {
          user_id: parseInt(id, 10),
          message: "OpenClaw: 你的访问已批准。",
        });
      } catch (err) {
        getGoCqhttpRuntime().logging.warn?.(`[go-cqhttp] Failed to send approval notice: ${err}`);
      }
    },
  },
  capabilities: {
    chatTypes: ["direct", "group"],
    reactions: false,
    threads: false,
    media: true,
    nativeCommands: false,
    blockStreaming: true,
  },
  reload: { configPrefixes: ["channels.go-cqhttp"] },
  configSchema: buildChannelConfigSchema(GoCqhttpConfigSchema),
  config: {
    listAccountIds: listGoCqhttpAccountIds,
    resolveAccount: resolveGoCqhttpAccount,
    defaultAccountId: () => DEFAULT_ACCOUNT_ID,
    setAccountEnabled: ({ cfg, accountId, enabled }) => {
      const goCqConfig = ((cfg.channels?.["go-cqhttp"] as Record<string, unknown>) ?? {}) as Record<string, unknown>;
      if (accountId === DEFAULT_ACCOUNT_ID) {
        return {
          ...cfg,
          channels: {
            ...cfg.channels,
            "go-cqhttp": {
              ...goCqConfig,
              enabled,
            },
          },
        };
      }
      const accounts = (goCqConfig.accounts as Record<string, unknown> | undefined) ?? {};
      return {
        ...cfg,
        channels: {
          ...cfg.channels,
          "go-cqhttp": {
            ...goCqConfig,
            accounts: {
              ...accounts,
              [accountId]: {
                ...(accounts[accountId] as Record<string, unknown> | undefined),
                enabled,
              },
            },
          },
        },
      };
    },
    deleteAccount: ({ cfg, accountId }) => {
      const goCqConfig = ((cfg.channels?.["go-cqhttp"] as Record<string, unknown>) ?? {}) as Record<string, unknown>;
      if (accountId === DEFAULT_ACCOUNT_ID) {
        const { accounts, ...rest } = goCqConfig;
        return {
          ...cfg,
          channels: {
            ...cfg.channels,
            "go-cqhttp": rest,
          },
        };
      }
      const accounts = { ...(goCqConfig.accounts as Record<string, unknown> | undefined) ?? {} };
      delete accounts[accountId];
      return {
        ...cfg,
        channels: {
          ...cfg.channels,
          "go-cqhttp": {
            ...goCqConfig,
            accounts: Object.keys(accounts).length > 0 ? accounts : undefined,
          },
        },
      };
    },
    isConfigured: (account) => true, // go-cqhttp connects to us, no credentials needed
    describeAccount: (account) => ({
      accountId: account.accountId,
      name: account.name,
      enabled: account.enabled,
      configured: true,
      host: account.host,
      port: account.port,
    }),
    resolveAllowFrom: ({ cfg, accountId }) => {
      const account = resolveGoCqhttpAccount(cfg, accountId ?? undefined);
      return account.allowFrom.map((entry) => String(entry));
    },
    formatAllowFrom: ({ allowFrom }) =>
      allowFrom
        .map((entry) => String(entry).trim())
        .filter(Boolean)
        .map((entry) => entry.replace(/^qq:/i, "")),
  },
  security: {
    resolveDmPolicy: ({ cfg, accountId, account }) => {
      const resolvedAccountId = accountId ?? account.accountId ?? DEFAULT_ACCOUNT_ID;
      const goCqConfig = ((cfg.channels?.["go-cqhttp"] as Record<string, unknown>) ?? {}) as Record<string, unknown>;
      const accounts = (goCqConfig.accounts as Record<string, unknown> | undefined) ?? {};
      const useAccountPath = Boolean(accounts[resolvedAccountId]);
      const basePath = useAccountPath
        ? `channels.go-cqhttp.accounts.${resolvedAccountId}.`
        : "channels.go-cqhttp.";

      return {
        policy: account.dmPolicy,
        allowFrom: account.allowFrom,
        policyPath: `${basePath}dmPolicy`,
        allowFromPath: useAccountPath ? `${basePath}allowFrom` : basePath,
        approveHint: "openclaw pairing approve go-cqhttp <code>",
        normalizeEntry: (raw) => raw.replace(/^qq:/i, "").trim(),
      };
    },
    collectWarnings: ({ account, cfg }) => {
      const warnings: string[] = [];
      if (account.dmPolicy === "open") {
        warnings.push(`- go-cqhttp DMs: dmPolicy="open" allows any QQ user to trigger. Set dmPolicy="pairing" or "allowlist" to restrict.`);
      }
      if (!account.accessToken) {
        warnings.push(`- go-cqhttp: No access token configured. Consider setting accessToken for security.`);
      }
      return warnings;
    },
  },
  groups: {
    resolveRequireMention: () => false,
  },
  messaging: {
    normalizeTarget: (target) => {
      const trimmed = target.trim();
      if (!trimmed) return undefined;
      return trimmed.replace(/^qq:(user|group):/i, "").replace(/^qq:/i, "");
    },
    targetResolver: {
      looksLikeId: (id) => {
        const trimmed = id?.trim();
        if (!trimmed) return false;
        // QQ numbers are typically 5-11 digits
        return /^\d{5,11}$/.test(trimmed) || /^qq:/i.test(trimmed);
      },
      hint: "<qqNumber|groupId>",
    },
  },
  directory: {
    self: async () => null,
    listPeers: async () => [],
    listGroups: async () => [],
  },
  setup: {
    resolveAccountId: ({ accountId }) => accountId ?? DEFAULT_ACCOUNT_ID,
    applyAccountName: ({ cfg, accountId, name }) => {
      const goCqConfig = ((cfg.channels?.["go-cqhttp"] as Record<string, unknown>) ?? {}) as Record<string, unknown>;
      if (accountId === DEFAULT_ACCOUNT_ID) {
        return {
          ...cfg,
          channels: {
            ...cfg.channels,
            "go-cqhttp": {
              ...goCqConfig,
              name,
            },
          },
        };
      }
      const accounts = (goCqConfig.accounts as Record<string, unknown> | undefined) ?? {};
      return {
        ...cfg,
        channels: {
          ...cfg.channels,
          "go-cqhttp": {
            ...goCqConfig,
            accounts: {
              ...accounts,
              [accountId]: {
                ...(accounts[accountId] as Record<string, unknown> | undefined),
                name,
              },
            },
          },
        },
      };
    },
    validateInput: () => null,
    applyAccountConfig: ({ cfg, accountId, input }) => {
      const typedInput = input as {
        name?: string;
        host?: string;
        port?: number;
        accessToken?: string;
      };
      const goCqConfig = ((cfg.channels?.["go-cqhttp"] as Record<string, unknown>) ?? {}) as Record<string, unknown>;

      if (accountId === DEFAULT_ACCOUNT_ID) {
        return {
          ...cfg,
          channels: {
            ...cfg.channels,
            "go-cqhttp": {
              ...goCqConfig,
              enabled: true,
              ...(typedInput.name ? { name: typedInput.name } : {}),
              ...(typedInput.host ? { host: typedInput.host } : {}),
              ...(typedInput.port ? { port: typedInput.port } : {}),
              ...(typedInput.accessToken ? { accessToken: typedInput.accessToken } : {}),
            },
          },
        };
      }

      const accounts = (goCqConfig.accounts as Record<string, unknown> | undefined) ?? {};
      return {
        ...cfg,
        channels: {
          ...cfg.channels,
          "go-cqhttp": {
            ...goCqConfig,
            enabled: true,
            accounts: {
              ...accounts,
              [accountId]: {
                ...(accounts[accountId] as Record<string, unknown> | undefined),
                enabled: true,
                ...(typedInput.name ? { name: typedInput.name } : {}),
                ...(typedInput.host ? { host: typedInput.host } : {}),
                ...(typedInput.port ? { port: typedInput.port } : {}),
                ...(typedInput.accessToken ? { accessToken: typedInput.accessToken } : {}),
              },
            },
          },
        },
      };
    },
  },
  outbound: {
    deliveryMode: "direct",
    chunker: (text, limit) => {
      const chunks: string[] = [];
      let current = "";
      for (const char of text) {
        if (current.length + char.length > limit) {
          chunks.push(current);
          current = char;
        } else {
          current += char;
        }
      }
      if (current) chunks.push(current);
      return chunks;
    },
    textChunkLimit: 2000, // QQ message limit
    sendPayload: async ({ to, payload, accountId, cfg }) => {
      const account = resolveGoCqhttpAccount(cfg, accountId ?? undefined);
      const text = payload.text || "";
      const chunks = text ? goCqhttpPlugin.outbound!.chunker(text, goCqhttpPlugin.outbound!.textChunkLimit!) : [];

      let lastMessageId = "";

      // Send text chunks
      for (const chunk of chunks) {
        const msgPayload = buildMessagePayload(chunk);
        if (to.match(/^\d+$/)) {
          // Private message
          const result = await callGoCqhttpApi<{ message_id: number }>(
            account.accountId,
            "send_private_msg",
            { user_id: parseInt(to, 10), ...msgPayload }
          );
          lastMessageId = String(result.message_id);
        } else {
          // Group message
          const result = await callGoCqhttpApi<{ message_id: number }>(
            account.accountId,
            "send_group_msg",
            { group_id: parseInt(to, 10), ...msgPayload }
          );
          lastMessageId = String(result.message_id);
        }
      }

      return { channel: "go-cqhttp", messageId: lastMessageId || "empty", chatId: to };
    },
    sendText: async ({ to, text, accountId, cfg }) => {
      const account = resolveGoCqhttpAccount(cfg, accountId ?? undefined);
      const msgPayload = buildMessagePayload(text);

      if (to.match(/^\d+$/)) {
        const result = await callGoCqhttpApi<{ message_id: number }>(
          account.accountId,
          "send_private_msg",
          { user_id: parseInt(to, 10), ...msgPayload }
        );
        return { channel: "go-cqhttp", messageId: String(result.message_id), chatId: to };
      } else {
        const result = await callGoCqhttpApi<{ message_id: number }>(
          account.accountId,
          "send_group_msg",
          { group_id: parseInt(to, 10), ...msgPayload }
        );
        return { channel: "go-cqhttp", messageId: String(result.message_id), chatId: to };
      }
    },
    sendMedia: async ({ to, text, mediaUrl, accountId, cfg }) => {
      const account = resolveGoCqhttpAccount(cfg, accountId ?? undefined);

      // Send image via go-cqhttp
      const result = await callGoCqhttpApi<{ message_id: number }>(
        account.accountId,
        "send_private_msg",
        {
          user_id: parseInt(to, 10),
          message: `[CQ:image,file=${mediaUrl}]${text ? ` ${text}` : ""}`,
        }
      );

      return { channel: "go-cqhttp", messageId: String(result.message_id), chatId: to };
    },
  },
  status: {
    defaultRuntime: {
      accountId: DEFAULT_ACCOUNT_ID,
      running: false,
      lastStartAt: null,
      lastStopAt: null,
      lastError: null,
    },
    collectStatusIssues: (accounts) => {
      const issues: Array<{ channel: string; accountId: string; kind: string; message: string }> = [];
      if (!accounts || !Array.isArray(accounts)) return issues;
      for (const account of accounts) {
        if (!account || !account.enabled) continue;
        // Check if port is available
        // This is a basic check; real implementation would probe the port
      }
      return issues;
    },
    buildChannelSummary: ({ account, snapshot }) => ({
      channel: "go-cqhttp",
      configured: snapshot.configured ?? true,
      running: (snapshot as Record<string, unknown>).running ?? false,
      mode: "reverse-ws",
      accountId: snapshot.accountId,
      enabled: snapshot.enabled,
      probe: snapshot.probe,
    }),
    probeAccount: async ({ account, timeoutMs }) => {
      // Check if we have an active connection
      const rt = getGoCqhttpRuntime();
      const ws = rt.goCqhttp.connections.get(account.accountId);
      return {
        ok: ws?.readyState === 1, // WebSocket.OPEN
        mode: "reverse-ws",
      };
    },
    buildAccountSnapshot: ({ account, runtime, probe }) => ({
      accountId: account.accountId,
      name: account.name,
      enabled: account.enabled,
      configured: true,
      running: runtime?.running ?? false,
      lastStartAt: runtime?.lastStartAt ?? null,
      lastStopAt: runtime?.lastStopAt ?? null,
      lastError: runtime?.lastError ?? null,
      mode: "reverse-ws",
      probe,
      lastInboundAt: runtime?.lastInboundAt ?? null,
      lastOutboundAt: runtime?.lastOutboundAt ?? null,
    }),
  },
  gateway: {
    startAccount: async (ctx) => {
      const account = resolveGoCqhttpAccount(ctx.cfg, ctx.accountId);

      ctx.log?.info?.(`[go-cqhttp:${account.accountId}] === startAccount called ===`);
      ctx.log?.info?.(`[go-cqhttp:${account.accountId}] Config: host=${account.host}, port=${account.port}, accessToken=${account.accessToken ? 'set' : 'none'}, enabled=${account.enabled}`);

      if (!account.enabled) {
        ctx.log?.info?.(`[go-cqhttp:${account.accountId}] Account disabled, skipping`);
        return;
      }

      ctx.log?.info?.(`[go-cqhttp:${account.accountId}] Calling startGoCqhttpServer...`);

      try {
        await startGoCqhttpServer(account);
        ctx.log?.info?.(`[go-cqhttp:${account.accountId}] ✓ Server started successfully`);
      } catch (err) {
        ctx.log?.error?.(`[go-cqhttp:${account.accountId}] ✗ Server start failed: ${err}`);
        throw err;
      }

      // Register message handler
      ctx.log?.info?.(`[go-cqhttp:${account.accountId}] Registering message handler`);
      onGoCqhttpMessage(async (event, eventAccountId) => {
        if (eventAccountId !== account.accountId) return;

        const text = extractMessageText(event);
        const isGroup = event.message_type === "group";
        const peerId = String(event.user_id);
        const groupId = isGroup ? event.group_id : undefined;
        const chatId = isGroup ? `group:${groupId}` : `user:${peerId}`;
        const senderName = event.sender.nickname;

        ctx.log?.info?.(`[go-cqhttp:${account.accountId}] ← Received message from ${chatId} (${senderName}): ${text.slice(0, 200)}`);

        try {
          const rt = getGoCqhttpRuntime();
          const cfg = ctx.cfg;
          const feishuCfg = cfg.channels?.["go-cqhttp"] as any;

          // === ACCESS CONTROL CHECK ===
          if (isGroup) {
            // Group message access control
            const groupPolicy = feishuCfg?.groupPolicy ?? "open";
            const groupAllowFrom = feishuCfg?.groupAllowFrom ?? [];
            
            // Check if group is allowed
            const groupAllowed = isGoCqhttpGroupAllowed({
              groupPolicy,
              allowFrom: groupAllowFrom,
              groupId: String(groupId),
              senderId: peerId,
              senderName,
            });
            
            if (!groupAllowed.allowed) {
              ctx.log?.info?.(`[go-cqhttp:${account.accountId}] ⛔ Group ${groupId} not allowed: ${groupAllowed.reason}`);
              return;
            }
            
            // Check group-specific config
            const groupConfig = resolveGoCqhttpGroupConfig({
              groups: feishuCfg?.groups,
              groupId: String(groupId),
            });
            
            if (groupConfig?.enabled === false) {
              ctx.log?.info?.(`[go-cqhttp:${account.accountId}] ⛔ Group ${groupId} is disabled`);
              return;
            }
            
            // Check sender-level allowlist in groups
            const groupSenderAllowFrom = feishuCfg?.groupSenderAllowFrom ?? groupConfig?.allowFrom ?? [];
            if (groupSenderAllowFrom.length > 0) {
              const senderAllowed = isGoCqhttpGroupSenderAllowed({
                groupSenderAllowFrom,
                senderId: peerId,
                senderName,
              });
              
              if (!senderAllowed.allowed) {
                ctx.log?.info?.(`[go-cqhttp:${account.accountId}] ⛔ Sender ${peerId} not allowed in group: ${senderAllowed.reason}`);
                return;
              }
            }
            
            // Check if mention is required
            const replyPolicy = resolveGoCqhttpReplyPolicy({
              isDirectMessage: false,
              groupConfig,
              globalRequireMention: feishuCfg?.requireMention,
            });
            
            // TODO: Check if bot was mentioned (requires CQ code parsing)
            // For now, skip if mention required but not detected
          } else {
            // DM access control
            const dmPolicy = account.dmPolicy;
            const allowFrom = account.allowFrom;
            
            const dmAllowed = isGoCqhttpDmAllowed({
              dmPolicy,
              allowFrom,
              senderId: peerId,
              senderName,
            });
            
            if (!dmAllowed.allowed) {
              ctx.log?.info?.(`[go-cqhttp:${account.accountId}] ⛔ DM from ${peerId} not allowed: ${dmAllowed.reason}`);
              
              // Send pairing/restriction notice
              try {
                await callGoCqhttpApi(account.accountId, "send_private_msg", {
                  user_id: parseInt(peerId, 10),
                  message: buildPairingReply({
                    dmPolicy,
                    allowFrom,
                    senderName,
                  }),
                });
                ctx.log?.info?.(`[go-cqhttp:${account.accountId}] Sent access restriction notice to ${peerId}`);
              } catch (err) {
                ctx.log?.warn?.(`[go-cqhttp:${account.accountId}] Failed to send restriction notice: ${err}`);
              }
              
              return;
            }
          }
          // === END ACCESS CONTROL CHECK ===

          // Build message context for agent
          const ctxPayload = rt.channel.reply.finalizeInboundContext({
            Body: text,
            BodyForAgent: text,
            BodyForCommands: text,
            RawBody: text,
            CommandBody: text,
            From: peerId,
            FromName: senderName,
            To: chatId,
            ChatType: isGroup ? "group" : "direct",
            Channel: "go-cqhttp",
            AccountId: account.accountId,
            MessageSid: `${event.message_type}_${event.user_id}_${event.time}`,
            Provider: "go-cqhttp" as const,
            Surface: "go-cqhttp" as const,
            Timestamp: event.time * 1000,
            OriginatingChannel: "go-cqhttp" as const,
            OriginatingTo: chatId,
          });

          // Resolve agent route
          const route = rt.channel.routing.resolveAgentRoute({
            cfg,
            channel: "go-cqhttp",
            accountId: account.accountId,
            peer: { kind: isGroup ? "group" : "direct", id: peerId },
            chatType: isGroup ? "group" : "direct",
          });

          ctx.log?.info?.(`[go-cqhttp:${account.accountId}] ✓ Access granted. Routing to agent: ${route.agentId}`);

          // Create reply dispatcher with deliver callback
          const { dispatcher, replyOptions, markDispatchIdle } = createGoCqhttpReplyDispatcher({
            cfg,
            agentId: route.agentId,
            runtime: { log: ctx.log?.info || console.log, error: ctx.log?.error || console.error } as any,
            chatId: chatId,
            replyToMessageId: undefined,
            skipReplyToInMessages: !isGroup,
            accountId: account.accountId,
          });

          // Dispatch to agent - reply will be sent via deliver callback
          const { queuedFinal, counts } = await rt.channel.reply.withReplyDispatcher({
            dispatcher,
            onSettled: () => {
              markDispatchIdle();
            },
            run: () =>
              rt.channel.reply.dispatchReplyFromConfig({
                ctx: ctxPayload,
                cfg,
                dispatcher,
                replyOptions,
              }),
          });

          ctx.log?.info?.(`[go-cqhttp:${account.accountId}] ✓ Dispatch complete (queuedFinal=${queuedFinal}, replies=${counts?.final ?? 0})`);
        } catch (err) {
          ctx.log?.error?.(`[go-cqhttp:${account.accountId}] ✗ Failed to dispatch message: ${err}`);
        }
      });

      ctx.log?.info?.(`[go-cqhttp:${account.accountId}] === Waiting for abort signal ===`);

      // Wait for abort signal to prevent immediate restart
      // Gateway expects startAccount to return a promise that resolves only when the channel stops
      await new Promise<void>((resolve, reject) => {
        ctx.abortSignal.addEventListener('abort', () => {
          ctx.log?.info?.(`[go-cqhttp:${account.accountId}] Abort signal received, stopping server`);
          resolve();
        });
      });

      ctx.log?.info?.(`[go-cqhttp:${account.accountId}] Stopping server...`);
      await stopGoCqhttpServer(account.accountId);
      ctx.log?.info?.(`[go-cqhttp:${account.accountId}] === startAccount finished ===`);
    },
    logoutAccount: async ({ accountId, cfg }) => {
      // go-cqhttp doesn't have a logout concept since it connects to us
      await stopGoCqhttpServer(accountId);
      return { cleared: false, envToken: false, loggedOut: true };
    },
  },
  agentPrompt: {
    messageToolHints: () => [
      "",
      "### go-cqhttp / QQ 消息格式",
      "QQ 支持 CQ 码实现富文本消息。在回复中可以使用以下格式：",
      "",
      "**图片**: `[CQ:image,file=https://example.com/image.jpg]`",
      "**表情**: `[CQ:face,id=123]`",
      "**@某人**: `[CQ:at,qq=123456]`",
      "**链接分享**: `[CQ:share,url=https://example.com,title=标题，content=描述]`",
      "",
      "注意：CQ 码需要在消息中正确使用，否则会被当作普通文本发送。",
    ],
  },
};
