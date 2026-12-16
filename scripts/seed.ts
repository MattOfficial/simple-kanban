import fs from "node:fs";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";
import { INSTAGRAM_REEL_TEMPLATE_PRESET } from "../src/lib/publishing";

function loadLocalEnv() {
  for (const fname of [".env.local", ".env"]) {
    const full = path.join(process.cwd(), fname);
    if (!fs.existsSync(full)) continue;
    const raw = fs.readFileSync(full, "utf8");
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eq = trimmed.indexOf("=");
      if (eq === -1) continue;
      const key = trimmed.slice(0, eq).trim();
      const val = trimmed.slice(eq + 1).trim().replace(/^["']|["']$/g, "");
      if (!(key in process.env)) {
        process.env[key] = val;
      }
    }
  }
}

loadLocalEnv();

function assertServiceRoleKey(key: string) {
  if (key.startsWith("sb_publishable_")) {
    throw new Error(
      "SUPABASE_SERVICE_ROLE_KEY is set to a publishable key (sb_publishable_...). Replace it with the secret/service_role key."
    );
  }
  if (key.startsWith("eyJ")) {
    try {
      const payload = JSON.parse(
        Buffer.from(key.split(".")[1] || "", "base64url").toString("utf8")
      ) as { role?: string };
      if (payload.role && payload.role !== "service_role") {
        throw new Error(
          `SUPABASE_SERVICE_ROLE_KEY has JWT role "${payload.role}" instead of "service_role". Reveal and copy the service_role key from Supabase Dashboard -> Project Settings -> API Keys -> Legacy anon, service_role API keys.`
        );
      }
    } catch (err) {
      if (err instanceof Error && err.message.includes("SUPABASE_SERVICE_ROLE_KEY")) {
        throw err;
      }
    }
  }
}

async function main() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !serviceKey) {
    throw new Error("Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY in environment.");
  }

  assertServiceRoleKey(serviceKey);

  const admin = createClient(url, serviceKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });

  const ownerEmail = process.env.SEED_OWNER_EMAIL || "owner@example.com";
  const ownerPassword = process.env.SEED_OWNER_PASSWORD || "ChangeMe123!";
  const ownerName = process.env.SEED_OWNER_NAME || "Studio Owner";
  const ownerTgUsername =
    process.env.SEED_OWNER_TELEGRAM_USERNAME?.trim().replace(/^@+/, "") || null;

  const managerEmail = process.env.SEED_MANAGER_EMAIL || "manager@example.com";
  const managerPassword = process.env.SEED_MANAGER_PASSWORD || "ChangeMe123!";
  const managerName = process.env.SEED_MANAGER_NAME || "Insta Manager";
  const managerTgUsername =
    process.env.SEED_MANAGER_TELEGRAM_USERNAME?.trim().replace(/^@+/, "") || null;

  const groupName = process.env.SEED_GROUP_NAME || "YouTube & Instagram Studio";
  const boardName = process.env.SEED_BOARD_NAME || "Content Pipeline";

  async function ensureUser(
    email: string,
    password: string,
    displayName: string,
    telegramUsername: string | null
  ): Promise<string> {
    const { data: listData, error: listError } = await admin.auth.admin.listUsers({ perPage: 200 });
    if (listError) {
      throw new Error(`Failed listing users: ${listError.message}`);
    }
    const existing = listData?.users.find((u) => u.email?.toLowerCase() === email.toLowerCase());
    if (existing) {
      const upsertPayload: Record<string, unknown> = {
        id: existing.id,
        email,
        display_name: displayName,
      };
      if (telegramUsername) upsertPayload.telegram_username = telegramUsername;
      await admin.from("profiles").upsert(upsertPayload, { onConflict: "id" });
      console.log(`Found existing user: ${email}`);
      return existing.id;
    }

    const { data, error } = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
      user_metadata: {
        display_name: displayName,
        ...(telegramUsername ? { telegram_username: telegramUsername } : {}),
      },
    });

    if (error || !data.user) {
      throw new Error(`Failed creating user ${email}: ${error?.message}`);
    }

    // Ensure profile exists with exact display_name and optional telegram_username
    await admin.from("profiles").upsert(
      {
        id: data.user.id,
        email,
        display_name: displayName,
        ...(telegramUsername ? { telegram_username: telegramUsername } : {}),
      },
      { onConflict: "id" }
    );

    console.log(`Created user: ${email} (${displayName})`);
    return data.user.id;
  }

  const ownerId = await ensureUser(ownerEmail, ownerPassword, ownerName, ownerTgUsername);
  const managerId = await ensureUser(managerEmail, managerPassword, managerName, managerTgUsername);

  // Create initial group if not already created
  const { data: existingGroups } = await admin
    .from("groups")
    .select("*")
    .eq("name", groupName)
    .limit(1);

  let group = existingGroups?.[0];
  if (!group) {
    const slug =
      groupName
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "") +
      "-" +
      Math.random().toString(36).slice(2, 6);

    const { data: createdGroup, error } = await admin
      .from("groups")
      .insert({ name: groupName, slug, created_by: ownerId })
      .select("*")
      .single();

    if (error || !createdGroup) throw new Error(error?.message ?? "Failed to create group");
    group = createdGroup;
    console.log(`Created group: ${group.name}`);
  }

  // Add both users to group
  await admin.from("group_members").upsert(
    [
      { group_id: group.id, user_id: ownerId, role: "owner" },
      { group_id: group.id, user_id: managerId, role: "admin" },
    ],
    { onConflict: "group_id,user_id" }
  );

  // Create starter empty board (zero columns & swimlanes by default per user spec)
  const { data: existingBoards } = await admin
    .from("boards")
    .select("*")
    .eq("group_id", group.id);

  if (!existingBoards || existingBoards.length === 0) {
    const { data: board, error } = await admin
      .from("boards")
      .insert({
        group_id: group.id,
        name: boardName,
        description: "Configure your own columns and swimlanes, or connect an AI agent via MCP.",
        position: 1000,
      })
      .select("*")
      .single();
    if (error || !board) throw new Error(error?.message ?? "Failed to create board");

    await admin.from("card_templates").insert({
      board_id: board.id,
      name: INSTAGRAM_REEL_TEMPLATE_PRESET.name,
      default_description: INSTAGRAM_REEL_TEMPLATE_PRESET.default_description,
      default_label_ids: [],
      default_category_ids: [],
      default_copy_fields: INSTAGRAM_REEL_TEMPLATE_PRESET.default_copy_fields,
      default_checklists: INSTAGRAM_REEL_TEMPLATE_PRESET.default_checklists,
      default_fields: INSTAGRAM_REEL_TEMPLATE_PRESET.default_fields,
    });

    console.log(`Created empty starter board: ${board.name} (0 columns, Instagram Reel template ready)`);
  }

  console.log("Seed completed successfully.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
