import { createFileRoute } from "@tanstack/react-router";

// Nothing is pushed from here, so there is no stream to open (GET) and no session to end (DELETE).
const notAllowed = async () => new Response("Method not allowed", { status: 405, headers: { allow: "POST" } });

/** Where Claude connects (Settings ← التكاملات ← كلود makes the key). */
export const Route = createFileRoute("/api/mcp")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const { handleMcp } = await import("@/modules/mcp/server.server");
        return handleMcp(request);
      },
      GET: notAllowed,
      DELETE: notAllowed,
    },
  },
});
