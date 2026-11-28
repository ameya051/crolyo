import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { DashboardShell } from "@/components/dashboard/dashboard-shell";

export default async function ProtectedLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/signin");
  }

  const avatarUrl = (user.user_metadata?.avatar_url as string | undefined) ?? null;
  const fullName =
    (user.user_metadata?.full_name as string | undefined) ||
    (user.user_metadata?.name as string | undefined) ||
    user.email?.split("@")[0] ||
    "You";
  const email = user.email ?? "";

  const profile = { id: user.id, avatarUrl, fullName, email } as const;
  return <DashboardShell user={profile}>{children}</DashboardShell>;
}
