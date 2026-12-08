import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getUploadsStorage } from "@/lib/storage";

// Эндпоинт публичный: наружу отдаём только общий статус, подробности пишем в лог.
export async function GET() {
  const postgresOk = await prisma
    .$queryRaw`SELECT 1 AS ok`
    .then(() => true)
    .catch(() => false);

  const storage = getUploadsStorage();
  const storageOk = storage
    ? await storage
        .list({ prefix: "recordings/" })
        .then(() => true)
        .catch(() => false)
    : false;

  const ok = postgresOk && storageOk;
  if (!ok) {
    console.error("Health check failed:", {
      postgres: postgresOk ? "connected" : "error",
      objectStorage: storageOk ? "connected" : "error",
      branch: process.env.NEON_BRANCH ?? null,
    });
  }

  return NextResponse.json({ ok }, { status: ok ? 200 : 503 });
}
