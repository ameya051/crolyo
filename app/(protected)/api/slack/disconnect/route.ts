import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { decrypt } from "@/lib/encryption";
import { uninstallSlackApp } from "@/lib/api/slackApi";
import { requireUser } from "@/lib/auth/route-guard";
import { logger } from "@/lib/logger";
import { isUuid } from "@/lib/widget";

/** Slack's answers when the app is already gone from the workspace. */
const ALREADY_UNINSTALLED = new Set(["not_authed", "invalid_auth", "account_inactive", "token_revoked"]);

/**
 * Removes a workspace from the user's account, disconnecting every site that uses it. Unlinking a
 * single site doesn't come here: see unlinkSlack in lib/api/sitesApi.ts.
 */
export async function DELETE(request: Request) {
  const connectionId = new URL(request.url).searchParams.get("connection_id");
  if (!isUuid(connectionId)) {
    return NextResponse.json({ error: "Missing connection_id parameter." }, { status: 400 });
  }

  const auth = await requireUser();
  if (!auth.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  // RLS limits this to the signed-in owner; everything after it uses the service role.
  const supabase = await createClient();
  const { data: owned, error: ownedError } = await supabase
    .from("slack_connections")
    .select("id, workspace_id")
    .eq("id", connectionId)
    .maybeSingle();
  if (ownedError || !owned) {
    logger.warn("slack.disconnect.connection_unavailable", { connectionId, errorCode: ownedError?.code });
    return NextResponse.json({ error: "Slack workspace not found." }, { status: 404 });
  }

  const admin = createAdminClient();
  const [connection, others] = await Promise.all([
    admin.from("slack_connections").select("bot_token").eq("id", connectionId).single(),
    admin
      .from("slack_connections")
      .select("id", { count: "exact", head: true })
      .eq("workspace_id", owned.workspace_id)
      .neq("id", connectionId),
  ]);
  if (connection.error || others.error) {
    logger.error("slack.disconnect.load_failed", connection.error ?? others.error, { connectionId });
    return NextResponse.json({ error: "Could not remove the workspace. Please try again." }, { status: 500 });
  }

  // Slack installs an app once per workspace, so uninstalling would also cut off any other
  // Crolyo account connected to it.
  if ((others.count ?? 0) > 0) {
    logger.info("slack.disconnect.uninstall_skipped_shared", { connectionId });
  } else {
    let token: string | null = null;
    try {
      token = decrypt(connection.data.bot_token as string);
    } catch {
      logger.warn("slack.disconnect.token_decrypt_failed", { connectionId });
    }

    if (token) {
      const failed = () =>
        NextResponse.json({ error: "Failed to uninstall the Slack app. Try again." }, { status: 502 });
      try {
        const result = await uninstallSlackApp(token);
        if (!result.ok && !ALREADY_UNINSTALLED.has(result.error ?? "")) {
          logger.warn("slack.disconnect.uninstall_rejected", { connectionId, slackError: result.error });
          return failed();
        }
      } catch {
        logger.error("slack.disconnect.uninstall_failed", undefined, { connectionId });
        return failed();
      }
    }
  }

  // A trigger clears the channel and threads of everything that used this workspace.
  const { error: deleteError } = await admin.from("slack_connections").delete().eq("id", connectionId);
  if (deleteError) {
    logger.error("slack.disconnect.db_delete_failed", deleteError, { connectionId, errorCode: deleteError.code });
    return NextResponse.json({ error: "Could not remove the workspace. Please try again." }, { status: 500 });
  }

  logger.info("slack.disconnect.succeeded", { connectionId });
  return NextResponse.json({ success: true });
}
