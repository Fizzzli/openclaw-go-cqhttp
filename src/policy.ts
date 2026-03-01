import type { ResolvedGoCqhttpAccount } from "./schema.js";

/**
 * Normalize a go-cqhttp allowlist entry (QQ number or wildcard)
 */
export function normalizeGoCqhttpAllowEntry(entry: string): string {
  const trimmed = entry.trim();
  // Strip qq: prefix if present
  const withoutPrefix = trimmed.replace(/^qq:/i, "");
  return withoutPrefix.toLowerCase();
}

/**
 * Result of an allowlist match check
 */
export type GoCqhttpAllowlistMatch =
  | { allowed: true; matchKey: string; matchSource: "wildcard" | "id" }
  | { allowed: false };

/**
 * Check if a sender is allowed based on allowFrom list
 */
export function resolveGoCqhttpAllowlistMatch(params: {
  allowFrom: Array<string | number>;
  senderId: string;
  senderName?: string | null;
}): GoCqhttpAllowlistMatch {
  const allowFrom = params.allowFrom
    .map((entry) => normalizeGoCqhttpAllowEntry(String(entry)))
    .filter(Boolean);
    
  if (allowFrom.length === 0) {
    return { allowed: false };
  }
  
  // Check for wildcard
  if (allowFrom.includes("*")) {
    return { allowed: true, matchKey: "*", matchSource: "wildcard" };
  }

  // Normalize sender ID and check against allowlist
  const normalizedSenderId = normalizeGoCqhttpAllowEntry(params.senderId);
  
  if (allowFrom.includes(normalizedSenderId)) {
    return { allowed: true, matchKey: normalizedSenderId, matchSource: "id" };
  }

  return { allowed: false };
}

/**
 * Check if a DM (direct message) is allowed based on dmPolicy and allowFrom
 */
export function isGoCqhttpDmAllowed(params: {
  dmPolicy: "pairing" | "open" | "allowlist" | "disabled";
  allowFrom: Array<string | number>;
  senderId: string;
  senderName?: string | null;
}): { allowed: boolean; reason?: string; match?: GoCqhttpAllowlistMatch } {
  const { dmPolicy } = params;
  
  if (dmPolicy === "disabled") {
    return { allowed: false, reason: "DMs are disabled for this channel" };
  }
  
  if (dmPolicy === "open") {
    // Open mode allows all senders (but still requires allowFrom to include "*" for full openness)
    const match = resolveGoCqhttpAllowlistMatch(params);
    if (match.allowed) {
      return { allowed: true, match };
    }
    // In open mode without explicit allowFrom, still allow but log
    return { allowed: true, reason: "open mode (no allowFrom configured)" };
  }
  
  if (dmPolicy === "allowlist") {
    const match = resolveGoCqhttpAllowlistMatch(params);
    if (match.allowed) {
      return { allowed: true, match };
    }
    return { allowed: false, reason: "sender not in allowlist" };
  }
  
  // pairing mode: requires explicit pairing approval (handled by pairing system)
  // For runtime check, treat as allowlist
  const match = resolveGoCqhttpAllowlistMatch(params);
  if (match.allowed) {
    return { allowed: true, match };
  }
  return { allowed: false, reason: "pairing required" };
}

/**
 * Go-cqhttp group configuration
 */
export type GoCqhttpGroupConfig = {
  enabled?: boolean;
  allowFrom?: Array<string | number>;
  requireMention?: boolean;
  tools?: {
    enabled?: boolean;
    allow?: string[];
    deny?: string[];
  };
};

/**
 * Resolve group-specific configuration
 */
export function resolveGoCqhttpGroupConfig(params: {
  groups?: Record<string, GoCqhttpGroupConfig>;
  groupId?: string | null;
}): GoCqhttpGroupConfig | undefined {
  const groups = params.groups ?? {};
  const wildcard = groups["*"];
  const groupId = params.groupId?.trim();
  
  if (!groupId) {
    return undefined;
  }

  // Check for direct match
  const direct = groups[groupId];
  if (direct) {
    return direct;
  }

  // Check for case-insensitive match
  const lowered = groupId.toLowerCase();
  const matchKey = Object.keys(groups).find((key) => key.toLowerCase() === lowered);
  if (matchKey) {
    return groups[matchKey];
  }
  
  // Fall back to wildcard
  return wildcard;
}

/**
 * Check if a group message is allowed
 */
export function isGoCqhttpGroupAllowed(params: {
  groupPolicy: "open" | "allowlist" | "disabled";
  allowFrom: Array<string | number>;
  groupId: string;
  senderId: string;
  senderName?: string | null;
}): { allowed: boolean; reason?: string } {
  const { groupPolicy, groupId } = params;
  
  if (groupPolicy === "disabled") {
    return { allowed: false, reason: "group messages are disabled" };
  }
  
  // Check group-specific allowlist first
  const groupMatch = resolveGoCqhttpAllowlistMatch({
    allowFrom: params.allowFrom,
    senderId: groupId, // Check group ID
  });
  
  if (groupPolicy === "open") {
    // Open mode: allow all groups (optionally check if group is in allowFrom)
    if (groupMatch.allowed) {
      return { allowed: true };
    }
    return { allowed: true, reason: "open mode" };
  }
  
  if (groupPolicy === "allowlist") {
    if (groupMatch.allowed) {
      return { allowed: true };
    }
    return { allowed: false, reason: "group not in allowlist" };
  }
  
  return { allowed: false, reason: "unknown group policy" };
}

/**
 * Check if sender is allowed in a group (separate from group allowlist)
 */
export function isGoCqhttpGroupSenderAllowed(params: {
  groupSenderAllowFrom?: Array<string | number>;
  senderId: string;
  senderName?: string | null;
}): { allowed: boolean; reason?: string } {
  const allowFrom = params.groupSenderAllowFrom ?? [];
  
  if (allowFrom.length === 0) {
    // No sender-level restrictions
    return { allowed: true };
  }
  
  const match = resolveGoCqhttpAllowlistMatch({
    allowFrom,
    senderId: params.senderId,
    senderName: params.senderName,
  });
  
  if (match.allowed) {
    return { allowed: true };
  }
  
  return { allowed: false, reason: "sender not allowed in groups" };
}

/**
 * Resolve reply policy (whether mention is required)
 */
export function resolveGoCqhttpReplyPolicy(params: {
  isDirectMessage: boolean;
  groupConfig?: GoCqhttpGroupConfig;
  globalRequireMention?: boolean;
}): { requireMention: boolean } {
  if (params.isDirectMessage) {
    return { requireMention: false };
  }

  const requireMention =
    params.groupConfig?.requireMention ?? params.globalRequireMention ?? true;

  return { requireMention };
}

/**
 * Build access control error message for pairing
 */
export function buildPairingReply(params: {
  dmPolicy: string;
  allowFrom?: Array<string | number>;
  senderName?: string;
}): string {
  const { dmPolicy, allowFrom, senderName } = params;
  
  if (dmPolicy === "disabled") {
    return "❌ DMs are currently disabled for this bot.";
  }
  
  if (dmPolicy === "allowlist" || dmPolicy === "pairing") {
    const count = allowFrom?.length ?? 0;
    if (count === 0) {
      return `🔐 Access restricted. Please contact the owner to add your QQ number (${senderName || "unknown"}) to the allowlist.`;
    }
    return `🔐 Access restricted. Your QQ number is not in the allowlist (${count} users allowed). Contact the owner for access.`;
  }
  
  return "🔐 Access check failed. Please try again later.";
}
