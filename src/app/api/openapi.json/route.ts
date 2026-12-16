import { NextResponse } from "next/server";

export async function GET() {
  const baseUrl = (process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000").replace(/\/+$/, "");

  const spec = {
    openapi: "3.1.0",
    info: {
      title: "Simple Kanban Creator Board API",
      version: "1.0.0",
      description:
        "Manage boards, user-defined columns & swimlanes, cards, 1-click copy fields, checklists, links, and scheduled calendar posts.",
    },
    servers: [{ url: baseUrl }],
    security: [{ BearerAuth: [] }],
    components: {
      securitySchemes: {
        BearerAuth: {
          type: "http",
          scheme: "bearer",
          description: "Group-scoped AI agent token (sk_kb_...)",
        },
      },
    },
    paths: {
      "/api/v1/context": {
        get: {
          operationId: "getWorkspaceContext",
          summary: "Get boards, columns, swimlanes, labels, templates, members, and AI agents.",
          responses: { "200": { description: "Workspace context" } },
        },
      },
      "/api/v1/columns": {
        post: {
          operationId: "createColumn",
          summary: "Create a column on a board",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["boardId", "name"],
                  properties: {
                    boardId: { type: "string" },
                    name: { type: "string" },
                    color: { type: "string" },
                    isDoneColumn: { type: "boolean" },
                  },
                },
              },
            },
          },
          responses: { "201": { description: "Created column" } },
        },
      },
      "/api/v1/swimlanes": {
        post: {
          operationId: "createSwimlane",
          summary: "Create a custom swimlane on a board",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["boardId", "name"],
                  properties: {
                    boardId: { type: "string" },
                    name: { type: "string" },
                    color: { type: "string" },
                  },
                },
              },
            },
          },
          responses: { "201": { description: "Created swimlane" } },
        },
      },
      "/api/v1/cards": {
        get: {
          operationId: "searchCards",
          summary: "Search tickets by text, workflow status, assignedAgent, readyOnly, overdueOnly, updatedSince cursor, or slim mode",
          parameters: [
            { name: "query", in: "query", schema: { type: "string" } },
            { name: "column", in: "query", schema: { type: "string" } },
            { name: "swimlane", in: "query", schema: { type: "string" } },
            { name: "assignee", in: "query", schema: { type: "string" } },
            { name: "assignedAgent", in: "query", schema: { type: "string" } },
            { name: "label", in: "query", schema: { type: "string" } },
            { name: "status", in: "query", schema: { type: "string" } },
            { name: "readyOnly", in: "query", schema: { type: "boolean" } },
            { name: "overdueOnly", in: "query", schema: { type: "boolean" } },
            { name: "updatedSince", in: "query", schema: { type: "string" } },
            { name: "slim", in: "query", schema: { type: "boolean" } },
            { name: "scheduledFrom", in: "query", schema: { type: "string" } },
            { name: "scheduledTo", in: "query", schema: { type: "string" } },
            { name: "includeArchived", in: "query", schema: { type: "boolean" } },
          ],
          responses: { "200": { description: "Matching cards" } },
        },
        post: {
          operationId: "createCard",
          summary: "Create a card with copy fields, checklists, links, assignee, and schedule date",
          requestBody: {
            required: true,
            content: {
              "application/json": {
                schema: {
                  type: "object",
                  required: ["title", "column"],
                  properties: {
                    boardId: { type: "string" },
                    column: { type: "string", description: "Column ID or exact name" },
                    swimlane: { type: "string", description: "Optional swimlane ID or name" },
                    title: { type: "string" },
                    description: { type: "string" },
                    assignees: { type: "array", items: { type: "string" } },
                    labels: { type: "array", items: { type: "string" } },
                    scheduledAt: { type: "string" },
                    hasSpecificTime: { type: "boolean" },
                    isCompleted: { type: "boolean" },
                    coverImageUrl: { type: "string", description: "Hosted image URL or Markdown image link" },
                    showCoverPreview: { type: "boolean" },
                    copyFields: {
                      type: "array",
                      items: {
                        type: "object",
                        required: ["field_key", "label", "content"],
                        properties: {
                          field_key: { type: "string" },
                          label: { type: "string" },
                          content: { type: "string" },
                          field_type: { type: "string" },
                        },
                      },
                    },
                    checklists: {
                      type: "array",
                      items: {
                        type: "object",
                        properties: {
                          title: { type: "string" },
                          items: { type: "array", items: { type: "string" } },
                        },
                      },
                    },
                    links: {
                      type: "array",
                      items: {
                        type: "object",
                        properties: {
                          label: { type: "string" },
                          url: { type: "string" },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
          responses: { "201": { description: "Created card" } },
        },
      },
      "/api/v1/cards/{cardId}": {
        get: {
          operationId: "getCard",
          summary: "Get full card details including copy fields and checklists",
          parameters: [{ name: "cardId", in: "path", required: true, schema: { type: "string" } }],
          responses: { "200": { description: "Card details" } },
        },
        patch: {
          operationId: "updateCard",
          summary: "Update card properties, assignees, schedule date, or move column/swimlane",
          parameters: [{ name: "cardId", in: "path", required: true, schema: { type: "string" } }],
          responses: { "200": { description: "Updated card" } },
        },
      },
      "/api/v1/cards/{cardId}/move": {
        post: {
          operationId: "moveCard",
          summary: "Move a card to another board, column, and/or swimlane",
          parameters: [{ name: "cardId", in: "path", required: true, schema: { type: "string" } }],
          responses: { "200": { description: "Moved card" } },
        },
      },
      "/api/v1/cards/{cardId}/copy-fields": {
        put: {
          operationId: "upsertCopyFields",
          summary: "Create or update one or more 1-click copy blocks on a card",
          parameters: [{ name: "cardId", in: "path", required: true, schema: { type: "string" } }],
          responses: { "200": { description: "Updated copy fields" } },
        },
      },
      "/api/v1/cards/{cardId}/validate-artifacts": {
        post: {
          operationId: "validateArtifacts",
          summary: "Unauthenticated reachability check for card artifact URLs",
          parameters: [{ name: "cardId", in: "path", required: true, schema: { type: "string" } }],
          responses: { "200": { description: "Artifact validation results" } },
        },
      },
      "/api/v1/cards/{cardId}/claim": {
        post: {
          operationId: "claimCard",
          summary: "Acquire an exclusive claim lock on a card with expiry",
          parameters: [{ name: "cardId", in: "path", required: true, schema: { type: "string" } }],
          responses: { "200": { description: "Claimed card" } },
        },
      },
      "/api/v1/cards/{cardId}/release": {
        post: {
          operationId: "releaseCard",
          summary: "Release an active claim lock on a card",
          parameters: [{ name: "cardId", in: "path", required: true, schema: { type: "string" } }],
          responses: { "200": { description: "Released card" } },
        },
      },
      "/api/v1/cards/{cardId}/publish": {
        post: {
          operationId: "recordPublish",
          summary: "Idempotently record published_url, music licence, and move card to Published",
          parameters: [{ name: "cardId", in: "path", required: true, schema: { type: "string" } }],
          responses: { "200": { description: "Published card" } },
        },
      },
      "/api/v1/changes": {
        get: {
          operationId: "getCardChanges",
          summary: "Poll recent card events, updated cards, and overdue cards since a cursor",
          parameters: [
            { name: "since", in: "query", schema: { type: "string" } },
            { name: "status", in: "query", schema: { type: "string" } },
          ],
          responses: { "200": { description: "Change feed" } },
        },
      },
    },
  };

  return NextResponse.json(spec);
}
