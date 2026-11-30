import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema";

declare global {
  // eslint-disable-next-line no-var
  var __glowleafPool: Pool | undefined;
}

function getPool() {
  if (!process.env.DATABASE_URL) {
    throw new Error("DATABASE_URL is not set");
  }
  if (!global.__glowleafPool) {
    global.__glowleafPool = new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: process.env.DATABASE_URL.includes("localhost")
        ? false
        : { rejectUnauthorized: false },
    });
  }
  return global.__glowleafPool;
}

type DbType = ReturnType<typeof drizzle<typeof schema>>;
let _db: DbType | undefined;

function getDb(): DbType {
  if (!_db) {
    _db = drizzle(getPool(), { schema });
  }
  return _db;
}

export const db: DbType = new Proxy({} as DbType, {
  get(_target, prop, receiver) {
    return Reflect.get(getDb() as object, prop, receiver);
  },
});

