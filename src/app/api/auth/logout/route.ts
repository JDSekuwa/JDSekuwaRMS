import { getErrorMessage } from "@/lib/errors";
import { createClient } from "@/lib/supabase";
import { NextResponse } from "next/server";

export async function POST() {
  try {
    const supabase = await createClient();
    const { error } = await supabase.auth.signOut();

    if (error) {
      return NextResponse.json({ error: getErrorMessage(error) }, { status: 400 });
    }

    return NextResponse.json({ success: true, message: "Logged out successfully." });
  } catch (error: unknown) {
    return NextResponse.json(
      { error: getErrorMessage(error, "Internal server error") },
      { status: 500 }
    );
  }
}
