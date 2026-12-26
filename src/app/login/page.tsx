"use client";

import React, { useState } from "react";
import Link from "next/link";
import { ArrowLeft, CheckCircle2, KeyRound, Lock, Mail, ShieldCheck } from "lucide-react";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";
import { useBidCommandShell } from "@/components/app-shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

export default function LoginPage() {
  const { supabaseStatus, liveUser, refreshLiveUser } = useBidCommandShell();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleMagicLink = async () => {
    setError(null);
    setMessage(null);
    const supabase = createSupabaseBrowserClient();
    if (!supabase) {
      setError("Supabase is not configured in .env.local.");
      return;
    }

    setSubmitting(true);
    const { error: otpError } = await supabase.auth.signInWithOtp({
      email: email.trim(),
      options: {
        emailRedirectTo: `${window.location.origin}/auth/callback`,
      },
    });
    setSubmitting(false);

    if (otpError) {
      setError(otpError.message);
      return;
    }

    setMessage(
      `Sign-in link sent to ${email.trim()}. Open that email and click the link to sign right in!`
    );
  };

  const handlePasswordSignIn = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setMessage(null);

    const supabase = createSupabaseBrowserClient();
    if (!supabase) {
      setError("Supabase is not configured in .env.local.");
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

    refreshLiveUser();
    setMessage("Signed in successfully! Live Supabase database locks are now active.");
  };

  const handleSignOut = async () => {
    const supabase = createSupabaseBrowserClient();
    if (!supabase) return;
    await supabase.auth.signOut();
    refreshLiveUser();
    setMessage("Signed out cleanly.");
  };

  return (
    <div className="mx-auto flex max-w-md flex-col gap-5 py-8">
      <div className="flex items-center justify-between">
        <Link
          href="/"
          className="inline-flex items-center gap-1.5 text-sm font-medium text-[var(--brand-blue)] hover:underline"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to Action Center
        </Link>
        <div className="flex items-center gap-2">
          <div className="flex h-7 w-7 items-center justify-center rounded-lg border-2 border-[#e5a910] bg-[#0f172a] text-xs font-extrabold">
            <span className="text-[#4c8df6]">Y</span>
            <span className="text-[#f5c518]">P</span>
          </div>
          <span className="text-xs font-semibold text-[var(--text-secondary)]">YURAPC</span>
        </div>
      </div>

      <Card className="animate-surface-in shadow-[var(--shadow-elevated)]">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-lg font-bold">
            <KeyRound className="h-4 w-4 text-[var(--brand-blue)]" />
            <span className="text-gradient-brand">Sign In to BidCommand</span>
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

          {liveUser ? (
            <div className="flex flex-col gap-3 rounded-lg border border-[var(--status-go)]/30 bg-[var(--bg-canvas)] p-4">
              <Badge variant={liveUser.devDirectAccess ? "gold" : "go"}>
                <CheckCircle2 className="h-3.5 w-3.5" />
                <span>
                  {liveUser.devDirectAccess
                    ? `Direct Local Access Active: ${liveUser.email}`
                    : `Signed In: ${liveUser.email}`}
                </span>
              </Badge>
              <p className="text-sm text-[var(--text-secondary)]">
                {liveUser.devDirectAccess
                  ? "Email sign-in is skipped in local development right now. You can jump straight into Tender Intake or Admin."
                  : (
                    <>
                      Active database role:{" "}
                      <strong className="text-[var(--text-primary)]">{liveUser.role}</strong>
                    </>
                  )}
              </p>
              <div className="flex gap-2">
                <Link href="/workspace/intake">
                  <Button size="sm">Open Tender Intake</Button>
                </Link>
                {!liveUser.devDirectAccess && (
                  <Button size="sm" variant="secondary" onClick={handleSignOut}>
                    Sign Out
                  </Button>
                )}
              </div>
            </div>
          ) : (
            <>
              {!supabaseStatus.configured && (
                <Badge variant="fix">
                  <Lock className="h-3.5 w-3.5" />
                  <span>Preview Mode — Connect Supabase in .env.local to activate login</span>
                </Badge>
              )}

              <div className="flex flex-col gap-3">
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

                <Button
                  type="button"
                  disabled={submitting || !email.trim()}
                  onClick={handleMagicLink}
                >
                  <Mail className="h-4 w-4" />
                  <span>{submitting ? "Sending..." : "Send 1-Click Sign-In Link to Email"}</span>
                </Button>
              </div>

              <div className="relative my-1 flex items-center">
                <div className="flex-grow border-t border-[var(--border-subtle)]" />
                <span className="mx-3 shrink text-xs text-[var(--text-secondary)]">
                  or use password if set
                </span>
                <div className="flex-grow border-t border-[var(--border-subtle)]" />
              </div>

              <form onSubmit={handlePasswordSignIn} className="flex flex-col gap-3">
                <label className="flex flex-col gap-1 text-sm">
                  <span className="font-medium">Password (optional)</span>
                  <input
                    type="password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-sm"
                  />
                </label>

                <Button type="submit" variant="secondary" disabled={submitting}>
                  Sign In with Password
                </Button>
              </form>
            </>
          )}

          {error && (
            <p role="alert" className="text-xs font-medium text-[var(--status-nogo)]">
              {error}
            </p>
          )}
          {message && (
            <p className="text-xs font-medium text-[var(--status-go)]">{message}</p>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
