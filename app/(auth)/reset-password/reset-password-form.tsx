"use client";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { resetPassword } from "@/app/actions/auth";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  resetPasswordSchema,
  type ResetPasswordValues,
} from "@/lib/validations/auth";
import { clientLogger } from "@/lib/logger.client";

export function ResetPasswordForm() {
  const [authError, setAuthError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<ResetPasswordValues>({
    resolver: zodResolver(resetPasswordSchema),
  });

  const onSubmit = async (data: ResetPasswordValues) => {
    clientLogger.info("ui.auth.password_reset.submitted");
    setAuthError(null);
    const result = await resetPassword(data);
    if (result && "error" in result) {
      clientLogger.warn("ui.auth.password_reset.failed");
      setAuthError(result.error);
    }
  };

  return (
    <div className="w-full max-w-[400px] bg-card p-8 rounded-lg border border-border mx-auto">
      <div className="flex flex-col items-center text-center mb-8 relative z-10">
        <h1 className="font-display text-3xl font-medium tracking-[-0.02em] text-foreground">
          Choose a new password
        </h1>
        <p className="text-sm text-muted-foreground mt-1">
          This will sign you out on your other devices.
        </p>
      </div>

      <div className="relative z-10">
        {authError && (
          <div className="mb-4 p-3 rounded-lg bg-red-500/10 border border-red-500/20 text-red-600 dark:text-red-400 text-sm text-center">
            {authError}
          </div>
        )}

        <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="password" className="tracking-wide text-xs uppercase text-muted-foreground">New password</Label>
            <Input
              id="password"
              type="password"
              autoComplete="new-password"
              placeholder="••••••••"
              className="h-10 px-3"
              {...register("password")}
            />
            {errors.password && (
              <p className="text-xs text-red-600 dark:text-red-400 px-1">{errors.password.message}</p>
            )}
          </div>

          <div className="space-y-2">
            <Label htmlFor="confirmPassword" className="tracking-wide text-xs uppercase text-muted-foreground">Confirm password</Label>
            <Input
              id="confirmPassword"
              type="password"
              autoComplete="new-password"
              placeholder="••••••••"
              className="h-10 px-3"
              {...register("confirmPassword")}
            />
            {errors.confirmPassword && (
              <p className="text-xs text-red-600 dark:text-red-400 px-1">{errors.confirmPassword.message}</p>
            )}
          </div>

          <Button type="submit" disabled={isSubmitting} className="mt-6 h-10 w-full">
            {isSubmitting ? "Updating..." : "Update password"}
          </Button>
        </form>
      </div>
    </div>
  );
}
