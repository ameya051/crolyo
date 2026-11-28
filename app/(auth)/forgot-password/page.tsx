"use client";

import Link from "next/link";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { requestPasswordReset, resetPasswordWithCode } from "@/app/actions/auth";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  forgotPasswordSchema,
  resetPasswordSchema,
  type ForgotPasswordValues,
  type ResetPasswordValues,
} from "@/lib/validations/auth";
import { clientLogger } from "@/lib/logger.client";
import posthog from "posthog-js";

// Matches Supabase's default minimum gap between reset emails on hosted projects.
const RESEND_COOLDOWN_SECONDS = 60;

const labelClass = "tracking-wide text-xs uppercase text-muted-foreground";
const fieldErrorClass = "text-xs text-red-600 dark:text-red-400 px-1";

function ErrorBanner({ message }: { message: string }) {
  return (
    <div className="mb-4 p-3 rounded-lg bg-red-500/10 border border-red-500/20 text-red-600 dark:text-red-400 text-sm text-center">
      {message}
    </div>
  );
}

function AuthCard({ title, subtitle, children }: { title: string; subtitle: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="w-full max-w-[400px] bg-card p-8 rounded-lg border border-border mx-auto">
      <div className="flex flex-col items-center text-center mb-8 relative z-10">
        <h1 className="font-display text-3xl font-medium tracking-[-0.02em] text-foreground">{title}</h1>
        <p className="text-sm text-muted-foreground mt-1">{subtitle}</p>
      </div>
      <div className="relative z-10">{children}</div>
    </div>
  );
}

function RequestCodeStep({ onSent }: { onSent: (email: string) => void }) {
  const [authError, setAuthError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<ForgotPasswordValues>({ resolver: zodResolver(forgotPasswordSchema) });

  const onSubmit = async (data: ForgotPasswordValues) => {
    clientLogger.info("ui.auth.password_reset_request.submitted");
    setAuthError(null);
    const result = await requestPasswordReset(data);
    if ("error" in result) {
      clientLogger.warn("ui.auth.password_reset_request.failed");
      setAuthError(result.error);
      return;
    }
    posthog.capture("password_reset_requested");
    onSent(data.email);
  };

  return (
    <AuthCard title="Reset your password" subtitle="Enter your email and we'll send you a 6-digit code.">
      {authError && <ErrorBanner message={authError} />}

      <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor="email" className={labelClass}>Email</Label>
          <Input
            id="email"
            type="email"
            autoComplete="email"
            placeholder="you@example.com"
            className="h-10 px-3"
            {...register("email")}
          />
          {errors.email && <p className={fieldErrorClass}>{errors.email.message}</p>}
        </div>

        <Button type="submit" disabled={isSubmitting} className="mt-6 h-10 w-full">
          {isSubmitting ? "Sending..." : "Send code"}
        </Button>
      </form>

      <p className="text-sm text-muted-foreground text-center mt-6">
        Remembered it?{" "}
        <Link href="/signin" className="text-foreground font-semibold hover:underline">
          Back to login
        </Link>
      </p>
    </AuthCard>
  );
}

function ResetStep({
  email,
  fromLink,
  onChangeEmail,
}: {
  email: string;
  fromLink: boolean;
  onChangeEmail: () => void;
}) {
  const [authError, setAuthError] = useState<string | null>(null);
  const [cooldown, setCooldown] = useState(fromLink ? 0 : RESEND_COOLDOWN_SECONDS);
  const [resending, setResending] = useState(false);
  const [resent, setResent] = useState(false);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<ResetPasswordValues>({
    resolver: zodResolver(resetPasswordSchema),
    // email isn't a visible field; it rides along from step 1.
    defaultValues: { email },
  });

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = window.setTimeout(() => setCooldown((s) => s - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [cooldown]);

  const onSubmit = async (data: ResetPasswordValues) => {
    clientLogger.info("ui.auth.password_reset.submitted");
    setAuthError(null);
    // Redirects to /overview on success, so only failures come back.
    const result = await resetPasswordWithCode(data);
    if (result && "error" in result) {
      clientLogger.warn("ui.auth.password_reset.failed");
      setAuthError(result.error);
    }
  };

  const resend = async () => {
    clientLogger.info("ui.auth.password_reset_request.resent");
    setAuthError(null);
    setResending(true);
    const result = await requestPasswordReset({ email });
    setResending(false);
    if ("error" in result) {
      setAuthError(result.error);
      return;
    }
    setResent(true);
    setCooldown(RESEND_COOLDOWN_SECONDS);
  };

  return (
    <AuthCard
      title={fromLink ? "Choose a new password" : "Check your email"}
      subtitle={
        fromLink ? (
          <>
            Enter the 6-digit code we sent to <span className="text-foreground font-medium">{email}</span>.
          </>
        ) : (
          <>
            If an account exists for <span className="text-foreground font-medium">{email}</span>, we&apos;ve sent
            a 6-digit code. It expires in 1 hour.
          </>
        )
      }
    >
      {authError && <ErrorBanner message={authError} />}

      <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
        <div className="space-y-2">
          <Label htmlFor="code" className={labelClass}>Code</Label>
          <Input
            id="code"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            placeholder="123456"
            className="h-10 px-3 tracking-[0.3em]"
            {...register("code")}
          />
          {errors.code && <p className={fieldErrorClass}>{errors.code.message}</p>}
        </div>

        <div className="space-y-2">
          <Label htmlFor="password" className={labelClass}>New password</Label>
          <Input
            id="password"
            type="password"
            autoComplete="new-password"
            placeholder="••••••••"
            className="h-10 px-3"
            {...register("password")}
          />
          {errors.password && <p className={fieldErrorClass}>{errors.password.message}</p>}
        </div>

        <div className="space-y-2">
          <Label htmlFor="confirmPassword" className={labelClass}>Confirm password</Label>
          <Input
            id="confirmPassword"
            type="password"
            autoComplete="new-password"
            placeholder="••••••••"
            className="h-10 px-3"
            {...register("confirmPassword")}
          />
          {errors.confirmPassword && <p className={fieldErrorClass}>{errors.confirmPassword.message}</p>}
        </div>

        <p className="text-xs text-muted-foreground px-1">This will sign you out on your other devices.</p>

        <Button type="submit" disabled={isSubmitting} className="h-10 w-full">
          {isSubmitting ? "Updating..." : "Update password"}
        </Button>
      </form>

      <div className="mt-6 flex items-center justify-between text-sm">
        <button
          type="button"
          onClick={onChangeEmail}
          className="text-muted-foreground hover:text-foreground transition-colors"
        >
          Use a different email
        </button>
        <button
          type="button"
          onClick={resend}
          disabled={cooldown > 0 || resending}
          className="font-semibold text-foreground hover:underline disabled:no-underline disabled:text-muted-foreground disabled:cursor-not-allowed"
        >
          {resending ? "Sending..." : cooldown > 0 ? `Resend in ${cooldown}s` : resent ? "Resend again" : "Resend code"}
        </button>
      </div>
    </AuthCard>
  );
}

/**
 * The reset email's button links here with ?email=, which opens the code step
 * directly. Emails can't contain spaces, so a "+" that arrived unencoded and
 * was decoded as a space is turned back into "+".
 */
function emailFromLink(raw: string | null): string | null {
  if (!raw) return null;
  const parsed = forgotPasswordSchema.safeParse({ email: raw.trim().replace(/ /g, "+") });
  return parsed.success ? parsed.data.email : null;
}

function ForgotPasswordFlow() {
  const searchParams = useSearchParams();
  const [email, setEmail] = useState<string | null>(() => emailFromLink(searchParams.get("email")));
  // Opened from the email: the code was sent a while ago, so resending isn't held back.
  const [fromLink, setFromLink] = useState(() => email !== null);

  return email ? (
    <ResetStep
      email={email}
      fromLink={fromLink}
      onChangeEmail={() => {
        setFromLink(false);
        setEmail(null);
      }}
    />
  ) : (
    <RequestCodeStep onSent={setEmail} />
  );
}

export default function ForgotPasswordPage() {
  return (
    <Suspense>
      <ForgotPasswordFlow />
    </Suspense>
  );
}
