"use client";

import Link from "next/link";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { requestPasswordReset } from "@/app/actions/auth";
import { useSearchParams } from "next/navigation";
import { useState, Suspense } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  forgotPasswordSchema,
  type ForgotPasswordValues,
} from "@/lib/validations/auth";
import { clientLogger } from "@/lib/logger.client";

function ForgotPasswordForm() {
  const searchParams = useSearchParams();
  const urlError = searchParams.get("error");
  const [authError, setAuthError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<ForgotPasswordValues>({
    resolver: zodResolver(forgotPasswordSchema),
  });

  const onSubmit = async (data: ForgotPasswordValues) => {
    clientLogger.info("ui.auth.password_reset_request.submitted");
    setAuthError(null);
    const result = await requestPasswordReset(data);
    if (result && "error" in result) {
      clientLogger.warn("ui.auth.password_reset_request.failed");
      setAuthError(result.error);
    } else {
      setSuccess(true);
    }
  };

  if (success) {
    return (
      <div className="w-full max-w-[400px] bg-card p-8 rounded-lg border border-border mx-auto">
        <div className="flex flex-col items-center text-center relative z-10">
          <h1 className="font-display text-3xl font-medium tracking-[-0.02em] text-foreground">
            Check your email
          </h1>
          <p className="text-sm text-muted-foreground mt-2">
            If an account exists for that email, we&apos;ve sent a link to
            reset your password. It expires in 1 hour.
          </p>
          <Link
            href="/signin"
            className="text-sm text-foreground font-semibold hover:underline mt-6"
          >
            Back to login
          </Link>
        </div>
      </div>
    );
  }

  const bannerError =
    authError ||
    (urlError === "expired"
      ? "That reset link is invalid or has expired. Please request a new one."
      : null);

  return (
    <div className="w-full max-w-[400px] bg-card p-8 rounded-lg border border-border mx-auto">
      <div className="flex flex-col items-center text-center mb-8 relative z-10">
        <h1 className="font-display text-3xl font-medium tracking-[-0.02em] text-foreground">
          Reset your password
        </h1>
        <p className="text-sm text-muted-foreground mt-1">
          Enter your email and we&apos;ll send you a reset link.
        </p>
      </div>

      <div className="relative z-10">
        {bannerError && (
          <div className="mb-4 p-3 rounded-lg bg-red-500/10 border border-red-500/20 text-red-600 dark:text-red-400 text-sm text-center">
            {bannerError}
          </div>
        )}

        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="email" className="tracking-wide text-xs uppercase text-muted-foreground">Email</Label>
            <Input
              id="email"
              type="email"
              placeholder="you@example.com"
              className="h-10 px-3"
              {...register("email")}
            />
            {errors.email && (
              <p className="text-xs text-red-600 dark:text-red-400 px-1">{errors.email.message}</p>
            )}
          </div>

          <Button type="submit" disabled={isSubmitting} className="mt-6 h-10 w-full">
            {isSubmitting ? "Sending..." : "Send reset link"}
          </Button>
        </form>

        <p className="text-sm text-muted-foreground text-center mt-6">
          Remembered it?{" "}
          <Link href="/signin" className="text-foreground font-semibold hover:underline">
            Back to login
          </Link>
        </p>
      </div>
    </div>
  );
}

export default function ForgotPasswordPage() {
  return (
    <Suspense>
      <ForgotPasswordForm />
    </Suspense>
  );
}
