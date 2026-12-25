"use client";

import React, { useState } from "react";
import Link from "next/link";
import { ArrowLeft, KeyRound, Lock, ShieldCheck } from "lucide-react";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { useBidCommandShell } from "@/components/app-shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

export default function LoginPage() {
  const { supabaseStatus } = useBidCommandShell();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setMessage(null);

    const supabase = createSupabaseBrowserClient();
    if (!supabase) {
      setError(
        "Supabase keys are not saved in .env.local yet. You can explore everything in Preview Mode right now, then paste your keys when ready."
      );
      return;
    }

    setSubmitting(true);
    const { error: authError } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
    });
    setSubmitting(false);

    if (authError) {
      setError(authError.message);
      return;
    }

    setMessage("Signed in successfully! Redirecting permissions from your Supabase profile...");
  };

  return (
    <div className="mx-auto flex max-w-md flex-col gap-5 py-6">
      <Link
        href="/"
        className="inline-flex items-center gap-1.5 text-sm font-medium text-[var(--brand-blue)] hover:underline"
      >
        <ArrowLeft className="h-4 w-4" />
        Back to Action Center
      </Link>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-[var(--brand-blue)]" />
            Sign In to BidCommand
          </CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="rounded-lg border border-[var(--status-go)]/30 bg-[var(--status-go-bg)] p-3 text-xs text-[var(--status-go)]">
            <div className="flex items-center gap-1.5 font-semibold">
              <ShieldCheck className="h-4 w-4 shrink-0" />
              <span>Security Promise (Rule #1 &amp; Rule #6)</span>
            </div>
            <p className="mt-1 leading-relaxed">
              This is your BidCommand workspace login only. BidCommand never asks for or stores
              GeM/CPPP portal passwords, OTPs, or DSC digital signature certificates.
            </p>
          </div>

          {!supabaseStatus.configured && (
            <Badge variant="fix">
              <Lock className="h-3.5 w-3.5" />
              <span>Preview Mode — Connect Supabase in .env.local to activate login</span>
            </Badge>
          )}

          <form onSubmit={handleSignIn} className="flex flex-col gap-3">
            <label className="flex flex-col gap-1 text-sm">
              <span className="font-medium">Work Email</span>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@yurapc.com"
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm"
              />
            </label>
            <label className="flex flex-col gap-1 text-sm">
              <span className="font-medium">BidCommand Password</span>
              <input
                type="password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm"
              />
            </label>

            {error && (
              <p role="alert" className="text-xs font-medium text-[var(--status-nogo)]">
                {error}
              </p>
            )}
            {message && (
              <p className="text-xs font-medium text-[var(--status-go)]">{message}</p>
            )}

            <Button type="submit" disabled={submitting}>
              {submitting ? "Signing in..." : "Sign In"}
            </Button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
