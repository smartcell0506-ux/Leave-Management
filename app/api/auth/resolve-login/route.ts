import { NextResponse } from 'next/server';

export async function POST() {
  return NextResponse.json(
    { error: 'Deprecated endpoint. Please use /api/auth/login.' },
    { status: 410 }
  );
}
