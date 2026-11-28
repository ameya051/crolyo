"use server";

import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { logger } from "@/lib/logger";
import { hasRecentRecoverySession } from "@/lib/auth/recovery";
import {
  signInSchema,
  signUpSchema,
  forgotPasswordSchema,
  resetPasswordSchema,
  type SignInValues,
  type SignUpValues,
  type ForgotPasswordValues,
  type ResetPasswordValues,
  type AuthActionResult,
} from "@/lib/validations/auth";

export async function signInWithGoogle() {
  logger.info("auth.google_sign_in.started");
  const supabase = await createClient();

  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: "google",
    options: {
      redirectTo: `${process.env.NEXT_PUBLIC_SITE_URL}/api/auth/callback`,
    },
  });

  if (error) {
    logger.warn("auth.google_sign_in.failed", { provider: "google", errorCode: error.code });
    redirect("/signin?error=oauth");
  }

  if (data.url) {
    logger.info("auth.google_sign_in.redirecting", { provider: "google" });
    redirect(data.url);
  }

  logger.warn("auth.google_sign_in.missing_redirect_url", { provider: "google" });
}

export async function signInWithEmail(
  data: SignInValues
): Promise<AuthActionResult> {
  logger.info("auth.email_sign_in.started");
  const validated = signInSchema.safeParse(data);
  if (!validated.success) {
    logger.warn("auth.email_sign_in.validation_failed");
    return { error: "Invalid email or password." };
  }

  const supabase = await createClient();
  const { error } = await supabase.auth.signInWithPassword({
    email: validated.data.email,
    password: validated.data.password,
  });

  if (error) {
    logger.warn("auth.email_sign_in.failed", { errorCode: error.code });
    return { error: "Invalid email or password." };
  }

  logger.info("auth.email_sign_in.succeeded");
  redirect("/overview");
}

export async function signUpWithEmail(
  data: SignUpValues
): Promise<AuthActionResult> {
  logger.info("auth.email_sign_up.started");
  const validated = signUpSchema.safeParse(data);
  if (!validated.success) {
    logger.warn("auth.email_sign_up.validation_failed");
    return { error: "Please check your input and try again." };
  }

  const { firstName, lastName, email, password } = validated.data;

  const supabase = await createClient();
  const { error } = await supabase.auth.signUp({
    email,
    password,
    options: {
      data: { name: `${firstName} ${lastName}` },
      emailRedirectTo: `${process.env.NEXT_PUBLIC_SITE_URL}/api/auth/callback`,
    },
  });

  if (error) {
    logger.warn("auth.email_sign_up.failed", { errorCode: error.code });
    return { error: error.message };
  }

  logger.info("auth.email_sign_up.succeeded");
  return { success: true };
}

export async function requestPasswordReset(
  data: ForgotPasswordValues
): Promise<AuthActionResult> {
  logger.info("auth.password_reset_request.started");
  const validated = forgotPasswordSchema.safeParse(data);
  if (!validated.success) {
    logger.warn("auth.password_reset_request.validation_failed");
    return { error: "Please enter a valid email." };
  }

  const supabase = await createClient();
  // The reset email carries a 6-digit code ({{ .Token }}), not a link.
  const { error } = await supabase.auth.resetPasswordForEmail(validated.data.email);

  if (error) {
    logger.warn("auth.password_reset_request.failed", { errorCode: error.code });
    if (error.code === "over_email_send_rate_limit") {
      return { error: "Too many requests. Please try again later." };
    }
    // Any other failure still reports success so the form can't be used to
    // check which emails have accounts.
  } else {
    logger.info("auth.password_reset_request.succeeded");
  }

  return { success: true };
}

export async function resetPasswordWithCode(
  data: ResetPasswordValues
): Promise<AuthActionResult> {
  logger.info("auth.password_reset.started");
  const validated = resetPasswordSchema.safeParse(data);
  if (!validated.success) {
    logger.warn("auth.password_reset.validation_failed");
    return { error: "Please check your input and try again." };
  }

  const { email, code, password } = validated.data;
  const supabase = await createClient();

  // The code works once. If an earlier submit from this browser already used it
  // and then failed at updateUser, the recovery session it created still counts.
  const { error: verifyError } = await supabase.auth.verifyOtp({
    email,
    token: code,
    type: "recovery",
  });
  if (verifyError) {
    logger.warn("auth.password_reset.code_invalid", { errorCode: verifyError.code });
    if (!(await hasRecentRecoverySession(supabase, email))) {
      if (verifyError.code === "over_request_rate_limit") {
        return { error: "Too many attempts. Please wait a few minutes and try again." };
      }
      return { error: "That code is invalid or has expired. Check the email or send a new code." };
    }
  }

  const { error } = await supabase.auth.updateUser({ password });

  if (error) {
    logger.warn("auth.password_reset.failed", { errorCode: error.code });
    if (error.code === "same_password") {
      return { error: "New password must be different from your current one." };
    }
    if (error.code === "weak_password") {
      return { error: error.message };
    }
    return { error: "Couldn't update your password. Please try again." };
  }

  const { error: signOutError } = await supabase.auth.signOut({ scope: "others" });
  if (signOutError) {
    logger.warn("auth.password_reset.sign_out_others_failed", { errorCode: signOutError.code });
  }

  logger.info("auth.password_reset.succeeded");
  redirect("/overview");
}

export async function signOut() {
  logger.info("auth.sign_out.started");
  const supabase = await createClient();
  const { error } = await supabase.auth.signOut();
  if (error) {
    logger.error("auth.sign_out.failed", error, { errorCode: error.code });
    return;
  }
  logger.info("auth.sign_out.succeeded");
  redirect("/signin");
}
