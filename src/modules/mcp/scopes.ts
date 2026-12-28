/** What a key made for Claude may do. They live beside the REST scopes but open nothing there, and the REST ones open nothing here. */
export const MCP_READ = "mcp:read";
/** Notes, tasks, moving a ticket, and campaigns as drafts. Nothing here deletes, or sends a campaign. */
export const MCP_WRITE = "mcp:write";
/** Every organization in the system; only a super admin's key, and only while they are one. */
export const MCP_ALL = "mcp:all_orgs";
export const isMcpKey = (scopes: string[] | null | undefined) => (scopes ?? []).includes(MCP_READ);
export const KEY_DAYS = [30, 90, 180, 365] as const;
