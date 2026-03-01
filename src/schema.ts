import { Type } from "@sinclair/typebox";

/**
 * go-cqhttp account configuration schema
 */
export const GoCqhttpAccountSchema = Type.Object({
  name: Type.Optional(Type.String({ description: "Account display name" })),
  enabled: Type.Optional(Type.Boolean({ default: true, description: "Enable/disable this account" })),
  host: Type.Optional(Type.String({ default: "0.0.0.0", description: "WebSocket server bind host (use 0.0.0.0 in Docker)" })),
  port: Type.Optional(Type.Number({ default: 8080, description: "WebSocket server port (map with -p in Docker)" })),
  accessToken: Type.Optional(Type.String({ description: "Access token for authentication" })),
  allowFrom: Type.Optional(Type.Array(Type.String(), { description: "Allowed QQ numbers for DM pairing" })),
  dmPolicy: Type.Optional(Type.Union([
    Type.Literal("pairing"),
    Type.Literal("open"),
    Type.Literal("allowlist"),
    Type.Literal("disabled"),
  ], { default: "pairing", description: "DM access policy: pairing (require approval), allowlist, open, or disabled" })),
  externalUrl: Type.Optional(Type.String({ description: "External URL for go-cqhttp to connect (for docs/hints)" })),
  
  // Group-level access control
  groupPolicy: Type.Optional(Type.Union([
    Type.Literal("open"),
    Type.Literal("allowlist"),
    Type.Literal("disabled"),
  ], { default: "open", description: "Group message policy" })),
  groupAllowFrom: Type.Optional(Type.Array(Type.String(), { description: "Allowed group IDs (use * for all)" })),
  groupSenderAllowFrom: Type.Optional(Type.Array(Type.String(), { description: "Allowed sender IDs in groups" })),
  requireMention: Type.Optional(Type.Boolean({ default: true, description: "Require @mention in groups" })),
  
  // Per-group configuration
  groups: Type.Optional(Type.Record(Type.String(), Type.Object({
    enabled: Type.Optional(Type.Boolean({ default: true })),
    allowFrom: Type.Optional(Type.Array(Type.String())),
    requireMention: Type.Optional(Type.Boolean()),
    tools: Type.Optional(Type.Object({
      enabled: Type.Optional(Type.Boolean()),
      allow: Type.Optional(Type.Array(Type.String())),
      deny: Type.Optional(Type.Array(Type.String())),
    })),
  }), { description: "Per-group configuration overrides" })),
});

export type GoCqhttpAccountConfig = Type.Static<typeof GoCqhttpAccountSchema>;

/**
 * go-cqhttp channel configuration schema
 */
export const GoCqhttpConfigSchema = Type.Object({
  accounts: Type.Optional(Type.Record(Type.String(), GoCqhttpAccountSchema, {
    description: "Multiple go-cqhttp accounts support",
  })),
});

export type GoCqhttpConfig = Type.Static<typeof GoCqhttpConfigSchema>;

/**
 * Resolved account config with defaults applied
 */
export interface ResolvedGoCqhttpAccount {
  accountId: string;
  name: string;
  enabled: boolean;
  host: string;
  port: number;
  accessToken?: string;
  allowFrom: string[];
  dmPolicy: "pairing" | "open" | "allowlist";
  config: GoCqhttpAccountConfig;
}

/**
 * go-cqhttp message event data
 */
export interface GoCqhttpMessageEvent {
  post_type: "message";
  message_type: "private" | "group";
  time: number;
  self_id: number;
  sub_type?: "friend" | "group" | "other";
  user_id: number;
  group_id?: number;
  message: string | Array<{ type: string; data: Record<string, unknown> }>;
  raw_message: string;
  font: number;
  sender: {
    user_id: number;
    nickname: string;
    sex?: "male" | "female" | "unknown";
    age?: number;
    area?: string;
    card?: string;
    title?: string;
    level?: string;
    role?: "owner" | "admin" | "member";
  };
}

/**
 * go-cqhttp notice event data
 */
export interface GoCqhttpNoticeEvent {
  post_type: "notice";
  notice_type: "friend_add" | "group_increase" | "group_decrease" | "group_admin" | "offline_file";
  time: number;
  self_id: number;
  user_id: number;
  group_id?: number;
}

/**
 * go-cqhttp request event data
 */
export interface GoCqhttpRequestEvent {
  post_type: "request";
  request_type: "friend" | "group";
  time: number;
  self_id: number;
  user_id: number;
  group_id?: number;
  comment: string;
  flag: string;
}

/**
 * go-cqhttp API request format
 */
export interface GoCqhttpApiRequest {
  action: string;
  params?: Record<string, unknown>;
  echo?: string;
}

/**
 * go-cqhttp API response format
 */
export interface GoCqhttpApiResponse {
  status: "ok" | "async" | "failed";
  retcode: number;
  msg?: string;
  wording?: string;
  data?: Record<string, unknown>;
  echo?: string;
}

/**
 * go-cqhttp channel data for outbound messages
 */
export interface GoCqhttpChannelData {
  autoEscape?: boolean;
}
