/**
 * The Model Context Protocol, the part a server of tools needs: one JSON-RPC message in, one answer out (Streamable HTTP without a
 * session or a stream). Pure: what the tools do and who is asking come from outside.
 */
export type Tool = {
  name: string;
  title: string;
  description: string;
  /** JSON Schema of the arguments. */
  inputSchema: Record<string, unknown>;
  /** Changes something. The others only read. */
  writes?: boolean;
  /** What it changes can set off something outside the system, such as an automation that messages the customer. */
  reachesOut?: boolean;
};
/** A picture Claude looks at itself: base64, with a line that says what it is. */
export type Picture = { label: string; data: string; mimeType: string };
export type ToolResult = { text: string; pictures?: Picture[]; isError?: boolean };

export type Server = {
  instructions: string;
  tools: Tool[];
  call: (name: string, args: Record<string, unknown>) => Promise<ToolResult>;
};

const VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
export const ERRORS = { parse: -32700, request: -32600, method: -32601, params: -32602, internal: -32603 } as const;

type Message = { jsonrpc?: unknown; id?: unknown; method?: unknown; params?: unknown };
export const rpcError = (id: unknown, code: number, message: string) => ({ jsonrpc: "2.0" as const, id: id ?? null, error: { code, message } });

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** The answer to one message, or null when none is due (a notification, or an answer to something we never asked). */
export async function answer(server: Server, message: unknown): Promise<object | null> {
  if (!isObject(message) || (message as Message).jsonrpc !== "2.0") return rpcError(null, ERRORS.request, "Invalid Request");
  const { id, method } = message as Message;
  if (typeof method !== "string") return "result" in message || "error" in message ? null : rpcError(id, ERRORS.request, "Invalid Request");
  if (id === undefined || id === null) return null;
  const params = isObject(message.params) ? message.params : {};
  const ok = (result: unknown) => ({ jsonrpc: "2.0" as const, id, result });

  if (method === "initialize") {
    const asked = String(params.protocolVersion ?? "");
    return ok({
      protocolVersion: VERSIONS.includes(asked) ? asked : VERSIONS[0],
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: "novasales", title: "NovaSales", version: "1.0.0" },
      instructions: server.instructions,
    });
  }
  if (method === "ping") return ok({});
  if (method === "tools/list")
    return ok({
      tools: server.tools.map(({ writes, reachesOut, ...tool }) => ({
        ...tool,
        annotations: { title: tool.title, readOnlyHint: !writes, destructiveHint: false, idempotentHint: !writes, openWorldHint: !!reachesOut },
      })),
    });
  if (method === "tools/call") {
    const name = String(params.name ?? "");
    if (!server.tools.some((t) => t.name === name)) return rpcError(id, ERRORS.params, `Unknown tool: ${name.slice(0, 60)}`);
    const { text, pictures = [], isError } = await server.call(name, isObject(params.arguments) ? params.arguments : {});
    const shown = pictures.flatMap((p) => [{ type: "text", text: p.label }, { type: "image", data: p.data, mimeType: p.mimeType }]);
    return ok({ content: [{ type: "text", text }, ...shown], ...(isError ? { isError: true } : {}) });
  }
  return rpcError(id, ERRORS.method, `Method not found: ${method.slice(0, 60)}`);
}
