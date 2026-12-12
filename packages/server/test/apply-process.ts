// Run by apply.test.ts in several processes at once.
import { openDatabase } from "../src/db/open.ts"
import { applySchema } from "../src/migrate/apply.ts"
import { blogSchema } from "./fixtures.ts"

const db = openDatabase(process.argv[2]!)
await applySchema(db, blogSchema, { source: "file" })
await db.close()
console.log("applied")
