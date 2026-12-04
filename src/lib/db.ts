import { parseEnv } from "@neon/env";
import { PrismaClient } from "@prisma/client";
import neonConfig from "../../neon.js";

let prisma: PrismaClient | null = null;

export function getPrisma(): PrismaClient {
  if (!prisma) {
    const { postgres } = parseEnv(neonConfig, ["DATABASE_URL"]);
    prisma = new PrismaClient({
      datasources: {
        db: { url: postgres.databaseUrl },
      },
    });
  }
  return prisma;
}

export async function disconnectPrisma(): Promise<void> {
  if (prisma) {
    await prisma.$disconnect();
    prisma = null;
  }
}
