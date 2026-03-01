import {
  createReplyPrefixContext,
  createTypingCallbacks,
  type OpenClawConfig,
  type ReplyPayload,
  type RuntimeEnv,
} from "openclaw/plugin-sdk";
import { callGoCqhttpApi } from "./runtime.ts";
import { resolveGoCqhttpAccount } from "./channel.ts";
import { getGoCqhttpRuntime } from "./runtime.ts";

export type CreateGoCqhttpReplyDispatcherParams = {
  cfg: OpenClawConfig;
  agentId: string;
  runtime: RuntimeEnv;
  chatId: string;
  replyToMessageId?: string;
  skipReplyToInMessages?: boolean;
  accountId?: string;
};

export function createGoCqhttpReplyDispatcher(params: CreateGoCqhttpReplyDispatcherParams) {
  const core = getGoCqhttpRuntime();
  const {
    cfg,
    agentId,
    chatId,
    replyToMessageId,
    skipReplyToInMessages,
    accountId,
  } = params;
  
  const sendReplyToMessageId = skipReplyToInMessages ? undefined : replyToMessageId;
  const account = resolveGoCqhttpAccount(cfg, accountId);
  const prefixContext = createReplyPrefixContext({ cfg, agentId });

  const typingCallbacks = createTypingCallbacks({
    start: async () => {
      // go-cqhttp doesn't support typing indicator yet
    },
    stop: async () => {
      // go-cqhttp doesn't support typing indicator yet
    },
    onStartError: (err) =>
      params.runtime.error?.(`go-cqhttp: typing start error: ${err}`),
    onStopError: (err) =>
      params.runtime.error?.(`go-cqhttp: typing stop error: ${err}`),
  });

  const { dispatcher, replyOptions, markDispatchIdle } = core.channel.reply.createReplyDispatcherWithTyping({
    responsePrefix: prefixContext.responsePrefix,
    responsePrefixContextProvider: prefixContext.responsePrefixContextProvider,
    humanDelay: core.channel.reply.resolveHumanDelayConfig(cfg, agentId),
    onReplyStart: () => {
      void typingCallbacks.onReplyStart?.();
    },
    deliver: async (payload: ReplyPayload, info) => {
      const text = payload.text ?? "";
      const mediaList =
        payload.mediaUrls && payload.mediaUrls.length > 0
          ? payload.mediaUrls
          : payload.mediaUrl
            ? [payload.mediaUrl]
            : [];
      const hasText = Boolean(text.trim());
      const hasMedia = mediaList.length > 0;

      if (!hasText && !hasMedia) {
        return;
      }

      // Determine if this is a group or private message
      const isGroup = chatId.startsWith("group:");
      const targetId = isGroup ? chatId.replace("group:", "") : chatId.replace("user:", "");

      if (hasText) {
        // Send text message
        if (isGroup) {
          await callGoCqhttpApi<{ message_id: number }>(
            account.accountId,
            "send_group_msg",
            { group_id: parseInt(targetId, 10), message: text }
          );
        } else {
          await callGoCqhttpApi<{ message_id: number }>(
            account.accountId,
            "send_private_msg",
            { user_id: parseInt(targetId, 10), message: text }
          );
        }
      }

      // Send media (images)
      if (hasMedia) {
        for (const mediaUrl of mediaList) {
          if (isGroup) {
            await callGoCqhttpApi<{ message_id: number }>(
              account.accountId,
              "send_group_msg",
              { 
                group_id: parseInt(targetId, 10), 
                message: `[CQ:image,file=${mediaUrl}]` 
              }
            );
          } else {
            await callGoCqhttpApi<{ message_id: number }>(
              account.accountId,
              "send_private_msg",
              { 
                user_id: parseInt(targetId, 10), 
                message: `[CQ:image,file=${mediaUrl}]` 
              }
            );
          }
        }
      }

      params.runtime.log?.(`go-cqhttp[${account.accountId}]: Sent reply to ${chatId}`);
    },
  });

  return { dispatcher, replyOptions, markDispatchIdle };
}
