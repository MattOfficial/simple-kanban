import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { NextResponse, type NextRequest } from "next/server";
import { authenticateAgentRequest } from "@/lib/auth/agent-auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { createKanbanMcpServer } from "@/lib/mcp/server";

export const dynamic = "force-dynamic";

async function handleMcpRequest(request: NextRequest) {
  const auth = await authenticateAgentRequest(request.headers.get("authorization"));
  if (!auth) {
    return NextResponse.json(
      {
        jsonrpc: "2.0",
        error: { code: -32001, message: "Unauthorized. Provide Authorization: Bearer sk_kb_..." },
        id: null,
      },
      { status: 401 }
    );
  }

  const db = createAdminClient();
  const server = createKanbanMcpServer(db, auth);
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });

  await server.connect(transport);
  try {
    return await transport.handleRequest(request);
  } finally {
    await server.close();
  }
}

export async function POST(request: NextRequest) {
  return handleMcpRequest(request);
}

export async function GET() {
  return NextResponse.json(
    {
      name: "simple-kanban-mcp",
      transport: "streamable-http",
      stateless: true,
      message: "Send MCP JSON-RPC requests via HTTP POST with Authorization: Bearer sk_kb_...",
    },
    { status: 200 }
  );
}

export async function DELETE() {
  return NextResponse.json({ ok: true }, { status: 200 });
}
