import type { PluginRuntime } from "openclaw/plugin-sdk";
import WebSocket, { WebSocketServer } from "ws";
import type {
  GoCqhttpApiRequest,
  GoCqhttpApiResponse,
  GoCqhttpMessageEvent,
  GoCqhttpNoticeEvent,
  GoCqhttpRequestEvent,
  ResolvedGoCqhttpAccount,
} from "./schema.js";

interface GoCqhttpRuntimeState {
  server?: WebSocketServer;
  connections: Map<string, WebSocket>; // accountId -> ws
  pendingResponses: Map<string, (resp: GoCqhttpApiResponse) => void>; // echo -> resolver
  messageHandlers: Array<(event: GoCqhttpMessageEvent, accountId: string) => Promise<void>>;
  noticeHandlers: Array<(event: GoCqhttpNoticeEvent, accountId: string) => Promise<void>>;
  requestHandlers: Array<(event: GoCqhttpRequestEvent, accountId: string) => Promise<void>>;
}

let runtime: PluginRuntime & { goCqhttp: GoCqhttpRuntimeState } | null = null;

export function setGoCqhttpRuntime(r: PluginRuntime) {
  runtime = r as PluginRuntime & { goCqhttp: GoCqhttpRuntimeState };
  runtime.goCqhttp = {
    connections: new Map(),
    pendingResponses: new Map(),
    messageHandlers: [],
    noticeHandlers: [],
    requestHandlers: [],
  };
}

export function getGoCqhttpRuntime(): PluginRuntime & { goCqhttp: GoCqhttpRuntimeState } {
  if (!runtime) {
    throw new Error("go-cqhttp runtime not initialized");
  }
  return runtime;
}

/**
 * Start a WebSocket server for go-cqhttp reverse connection
 */
export async function startGoCqhttpServer(account: ResolvedGoCqhttpAccount): Promise<void> {
  const rt = getGoCqhttpRuntime();
  const { host, port, accessToken, accountId } = account;

  rt.logging.info?.(`[go-cqhttp:${accountId}] Starting WebSocket server setup on ws://${host}:${port}`);

  // Stop existing server if running
  if (rt.goCqhttp.server) {
    rt.logging.info?.(`[go-cqhttp:${accountId}] Stopping existing server before restart`);
    await stopGoCqhttpServer(accountId);
  }

  return new Promise((resolve, reject) => {
    try {
      rt.logging.info?.(`[go-cqhttp:${accountId}] Creating WebSocketServer instance`);
      const server = new WebSocketServer({ host, port });

      server.on("listening", () => {
        rt.logging.info?.(`[go-cqhttp:${accountId}] ✓ WebSocket server listening on ws://${host}:${port}`);
        resolve();
      });

      server.on("error", (err) => {
        rt.logging.error?.(`[go-cqhttp:${accountId}] ✗ WebSocket server error: ${err.message} (code: ${(err as any).code || 'unknown'})`);
        reject(err);
      });

      server.on("connection", (ws, req) => {
        const url = new URL(req.url || "", `http://${host}:${port}`);
        const accessTokenParam = url.searchParams.get("access_token");

        rt.logging.info?.(`[go-cqhttp:${accountId}] New connection attempt from ${req.socket.remoteAddress}:${req.socket.remotePort}`);

        // Validate access token if configured
        if (accessToken && accessTokenParam !== accessToken) {
          rt.logging.warn?.(`[go-cqhttp:${accountId}] Rejected connection: invalid access token (got: ${accessTokenParam || 'none'})`);
          ws.close(4001, "Invalid access token");
          return;
        }

        rt.logging.info?.(`[go-cqhttp:${accountId}] ✓ Connection established from ${req.socket.remoteAddress}`);
        rt.goCqhttp.connections.set(accountId, ws);

        ws.on("message", async (data) => {
          try {
            const payload = JSON.parse(data.toString());
            await handleIncomingMessage(payload, accountId);
          } catch (err) {
            rt.logging.error?.(`[go-cqhttp:${accountId}] Failed to parse message: ${err}`);
          }
        });

        ws.on("close", (code, reason) => {
          rt.logging.info?.(`[go-cqhttp:${accountId}] Connection closed (code: ${code}, reason: ${reason || 'none'})`);
          rt.goCqhttp.connections.delete(accountId);
        });

        ws.on("error", (err) => {
          rt.logging.error?.(`[go-cqhttp:${accountId}] WebSocket connection error: ${err.message}`);
        });
      });

      server.on("close", () => {
        rt.logging.info?.(`[go-cqhttp:${accountId}] WebSocketServer closed`);
      });

      rt.goCqhttp.server = server;
      rt.logging.info?.(`[go-cqhttp:${accountId}] Server instance assigned to runtime state`);
    } catch (err) {
      rt.logging.error?.(`[go-cqhttp:${accountId}] Failed to create WebSocketServer: ${err}`);
      reject(err);
    }
  });
}

/**
 * Stop the WebSocket server
 */
export async function stopGoCqhttpServer(accountId: string): Promise<void> {
  const rt = getGoCqhttpRuntime();
  
  rt.logging.info?.(`[go-cqhttp:${accountId}] Stopping WebSocket server`);
  
  // Close the WebSocket connection
  const ws = rt.goCqhttp.connections.get(accountId);
  if (ws) {
    rt.logging.info?.(`[go-cqhttp:${accountId}] Terminating active connection`);
    ws.terminate();
    rt.goCqhttp.connections.delete(accountId);
  } else {
    rt.logging.info?.(`[go-cqhttp:${accountId}] No active connection to terminate`);
  }
  
  // Close the WebSocketServer itself to release the port
  if (rt.goCqhttp.server) {
    rt.logging.info?.(`[go-cqhttp:${accountId}] Closing WebSocketServer instance`);
    const server = rt.goCqhttp.server;
    rt.goCqhttp.server = undefined;
    await new Promise<void>((resolve, reject) => {
      server.close((err) => {
        if (err) {
          rt.logging.error?.(`[go-cqhttp:${accountId}] Error closing server: ${err.message}`);
          reject(err);
        } else {
          rt.logging.info?.(`[go-cqhttp:${accountId}] ✓ Server closed successfully`);
          resolve();
        }
      });
    });
  } else {
    rt.logging.info?.(`[go-cqhttp:${accountId}] No server instance to close`);
  }
  
  rt.logging.info?.(`[go-cqhttp:${accountId}] Stop complete`);
}

/**
 * Handle incoming WebSocket message from go-cqhttp
 */
async function handleIncomingMessage(payload: Record<string, unknown>, accountId: string): Promise<void> {
  const rt = getGoCqhttpRuntime();

  // Check if this is an API response
  if ("echo" in payload && payload.echo) {
    const echo = String(payload.echo);
    const resolver = rt.goCqhttp.pendingResponses.get(echo);
    if (resolver) {
      rt.goCqhttp.pendingResponses.delete(echo);
      resolver(payload as GoCqhttpApiResponse);
      return;
    }
  }

  // Handle events based on post_type
  const postType = payload.post_type as string;

  if (postType === "message") {
    const event = payload as GoCqhttpMessageEvent;
    for (const handler of rt.goCqhttp.messageHandlers) {
      try {
        await handler(event, accountId);
      } catch (err) {
        rt.logging.error?.(`[go-cqhttp:${accountId}] Message handler error: ${err}`);
      }
    }
  } else if (postType === "notice") {
    const event = payload as GoCqhttpNoticeEvent;
    for (const handler of rt.goCqhttp.noticeHandlers) {
      try {
        await handler(event, accountId);
      } catch (err) {
        rt.logging.error?.(`[go-cqhttp:${accountId}] Notice handler error: ${err}`);
      }
    }
  } else if (postType === "request") {
    const event = payload as GoCqhttpRequestEvent;
    for (const handler of rt.goCqhttp.requestHandlers) {
      try {
        await handler(event, accountId);
      } catch (err) {
        rt.logging.error?.(`[go-cqhttp:${accountId}] Request handler error: ${err}`);
      }
    }
  }
}

/**
 * Send an API request to go-cqhttp
 */
export async function callGoCqhttpApi<T = Record<string, unknown>>(
  accountId: string,
  action: string,
  params?: Record<string, unknown>,
  timeoutMs: number = 5000
): Promise<T> {
  const rt = getGoCqhttpRuntime();
  const ws = rt.goCqhttp.connections.get(accountId);

  if (!ws || ws.readyState !== WebSocket.OPEN) {
    throw new Error(`[go-cqhttp:${accountId}] Not connected`);
  }

  const echo = `${action}_${Date.now()}_${Math.random().toString(36).slice(2)}`;

  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      rt.goCqhttp.pendingResponses.delete(echo);
      reject(new Error(`[go-cqhttp:${accountId}] API call timeout: ${action}`));
    }, timeoutMs);

    rt.goCqhttp.pendingResponses.set(echo, (resp) => {
      clearTimeout(timeout);
      if (resp.status === "ok" || resp.status === "async") {
        resolve(resp.data as T);
      } else {
        reject(new Error(`[go-cqhttp:${accountId}] API failed: ${resp.msg || resp.wording || "unknown error"}`));
      }
    });

    const request: GoCqhttpApiRequest = { action, params, echo };
    ws.send(JSON.stringify(request));
  });
}

/**
 * Register a message event handler
 */
export function onGoCqhttpMessage(
  handler: (event: GoCqhttpMessageEvent, accountId: string) => Promise<void>
): void {
  const rt = getGoCqhttpRuntime();
  rt.goCqhttp.messageHandlers.push(handler);
}

/**
 * Register a notice event handler
 */
export function onGoCqhttpNotice(
  handler: (event: GoCqhttpNoticeEvent, accountId: string) => Promise<void>
): void {
  const rt = getGoCqhttpRuntime();
  rt.goCqhttp.noticeHandlers.push(handler);
}

/**
 * Register a request event handler
 */
export function onGoCqhttpRequest(
  handler: (event: GoCqhttpRequestEvent, accountId: string) => Promise<void>
): void {
  const rt = getGoCqhttpRuntime();
  rt.goCqhttp.requestHandlers.push(handler);
}
