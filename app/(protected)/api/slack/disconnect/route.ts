import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { decrypt } from "@/lib/encryption";
import { isDeadTokenError, uninstallSlackApp } from "@/lib/api/slackApi";
import { requireUser } from "@/lib/auth/route-guard";
import { logger } from "@/lib/logger";
import { isUuid } from "@/lib/widget";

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
    .select("id")
    .eq("id", connectionId)
    .maybeSingle();
  if (ownedError || !owned) {
    logger.warn("slack.disconnect.connection_unavailable", { connectionId, errorCode: ownedError?.code });
    return NextResponse.json({ error: "Slack workspace not found." }, { status: 404 });
  }

  const admin = createAdminClient();
  const removeFailed = () =>
    NextResponse.json({ error: "Could not remove the workspace. Please try again." }, { status: 500 });

  // Slack installs an app once per workspace, so uninstalling would also cut off any other
  // Crolyo account connected to it. The database decides which case this is, and blocks new
  // connections to the workspace while we uninstall.
  const { data: removal, error: removalError } = await admin.rpc("begin_slack_connection_removal", {
    p_connection_id: connectionId,
  });
  if (removalError) {
    logger.error("slack.disconnect.begin_failed", removalError, { connectionId, errorCode: removalError.code });
    return removeFailed();
  }
  if (removal === "busy") {
    logger.warn("slack.disconnect.already_in_progress", { connectionId });
    return NextResponse.json(
      { error: "This workspace is already being removed. Try again in a minute." },
      { status: 409 }
    );
  }
  if (removal !== "uninstall") {
    // "removed" (other accounts still use the workspace) or "missing" (a parallel request won).
    logger.info("slack.disconnect.uninstall_skipped", { connectionId, removal });
    return NextResponse.json({ success: true });
  }

  const releaseHold = async () => {
    const { error } = await admin.from("slack_connections").update({ removing_until: null }).eq("id", connectionId);
    // Not fatal: the hold expires on its own.
    if (error) logger.error("slack.disconnect.release_failed", error, { connectionId, errorCode: error.code });
  };

  const { data: connection, error: tokenError } = await admin
    .from("slack_connections")
    .select("bot_token")
    .eq("id", connectionId)
    .single();
  if (tokenError) {
    logger.error("slack.disconnect.load_failed", tokenError, { connectionId, errorCode: tokenError.code });
    await releaseHold();
    return removeFailed();
  }

  let token: string | null = null;
  try {
    token = decrypt(connection.bot_token as string);
  } catch {
    logger.warn("slack.disconnect.token_decrypt_failed", { connectionId });
  }

  if (token) {
    try {
      const result = await uninstallSlackApp(token);
      if (!result.ok && !isDeadTokenError(result.error)) {
        logger.warn("slack.disconnect.uninstall_rejected", { connectionId, slackError: result.error });
        await releaseHold();
        return NextResponse.json({ error: "Failed to uninstall the Slack app. Try again." }, { status: 502 });
      }
    } catch {
      // Slack may still be processing the request, so let the hold expire instead of releasing it.
      logger.error("slack.disconnect.uninstall_failed", undefined, { connectionId });
      return NextResponse.json(
        { error: "Slack did not respond. Try again in a minute." },
        { status: 502 }
      );
    }
  }

  // A trigger clears the channel and threads of everything that used this workspace.
  const { error: deleteError } = await admin.from("slack_connections").delete().eq("id", connectionId);
  if (deleteError) {
    logger.error("slack.disconnect.db_delete_failed", deleteError, { connectionId, errorCode: deleteError.code });
    return removeFailed();
  }

  logger.info("slack.disconnect.succeeded", { connectionId });
  return NextResponse.json({ success: true });
}
