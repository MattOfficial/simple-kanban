import { NextResponse, type NextRequest } from "next/server";
import {
  agentHasRole,
  authenticateAgentRequest,
  type AuthenticatedAgent,
} from "@/lib/auth/agent-auth";
import type { ActorContext } from "@/lib/services/context";

export async function requireAgentApiAuth(
  request: NextRequest,
  requiredRole: "read" | "write" | "admin" = "read"
): Promise<
  | { ok: true; auth: AuthenticatedAgent; actor: ActorContext }
  | { ok: false; response: NextResponse }
> {
  const auth = await authenticateAgentRequest(request.headers.get("authorization"));
  if (!auth) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Unauthorized. Provide Authorization: Bearer sk_kb_..." },
        { status: 401 }
      ),
    };
  }

  if (!agentHasRole(auth.role, requiredRole)) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: `Forbidden. Requires "${requiredRole}" agent role.` },
        { status: 403 }
      ),
    };
  }

  const actor: ActorContext = {
    kind: "agent",
    agentId: auth.agent.id,
    agentName: auth.agent.name,
    role: auth.role,
  };

  return { ok: true, auth, actor };
}
