import React, { Suspense } from "react";
import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { getSupabaseConnectionStatus } from "@/lib/supabase/config";
import { AppShell } from "@/components/app-shell";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "BidCommand • YURAPC Tender Intelligence",
  description:
    "Government tender intake, qualification, preparation, and rival intelligence for Yuratech Global Private Limited (YURAPC).",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  const supabaseStatus = getSupabaseConnectionStatus();

  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
      suppressHydrationWarning
    >
      <body className="min-h-full">
        <Suspense fallback={<div className="p-6 text-sm">Loading BidCommand...</div>}>
          <AppShell supabaseStatus={supabaseStatus}>{children}</AppShell>
        </Suspense>
      </body>
    </html>
  );
}
