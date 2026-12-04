// Loads DATABASE_URL from .env for Prisma CLI commands
import "dotenv/config";
import { defineConfig } from "prisma/config";

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
  },
  datasource: {
    // process.env (not env()) so `prisma generate` works without DATABASE_URL at build time
    url: process.env.DATABASE_URL ?? "",
  },
});
