import { getErrorMessage } from "@/lib/errors";
import { sendPasswordResetEmail } from "@/services/email.service";
import { NextResponse } from "next/server";

export async function POST(request: Request) {
  try {
    const { email } = await request.json();

    if (!email) {
      return NextResponse.json({ error: "Email is required." }, { status: 400 });
    }

    const data = await sendPasswordResetEmail(email);

    return NextResponse.json({
      status: "success",
      message: "Password reset request sent.",
      data,
    });
  } catch (error: unknown) {
    return NextResponse.json(
      { error: getErrorMessage(error, "Internal server error") },
      { status: 500 }
    );
  }
}

