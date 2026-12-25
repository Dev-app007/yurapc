import { NextResponse } from "next/server";
import { getAuthenticatedProfile } from "@/lib/server-auth";

export async function GET() {
  const result = await getAuthenticatedProfile();
  if (!result.authenticated) {
    return NextResponse.json({ authenticated: false, reason: result.reason });
  }
  return NextResponse.json({
    authenticated: true,
    email: result.email,
    fullName: result.fullName,
    role: result.role,
  });
}
