# Milestone 3: Auth and Tokens Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every request to powcket is made by a known user or API token with the right permission, so a server can safely be reached from other computers.

**Architecture:** An `Auth` service owns users, sessions, invites and API tokens in four system tables. One middleware turns a request into an `Access` value, and every route names the permission it needs. The command line creates tokens and invites directly in the database, and can pull schemas from a running server.

**Tech Stack:** As milestone 2. No new dependencies: `node:crypto` for scrypt and SHA-256, `hono/cookie`, `hono/cors`.

**Spec:** `docs/superpowers/specs/2026-12-12-powcket-v1-design.md`

## Global Constraints

- All constraints from the earlier plans still apply, except "loopback only", which this milestone ends.
- Passwords use scrypt. Sessions are HttpOnly cookies with origin checks, and login is rate limited.
- First run prints a one-time setup code in the terminal.
- **Owner:** everything. **Editor:** content and media only.
- API tokens are stored hashed, with three scopes: read published, read drafts, write.
- Every API route is tested against every role and token scope.
- Codes, tokens, passwords and session ids are never logged or stored in readable form. Each is shown once, when created.

## Decisions this plan adds to the spec

- **Published content needs a token too.** The spec has a "read published" scope, so nothing but `/api/health` and the login routes is open.
- **Scopes are levels:** `read`, then `drafts`, then `write`. Each includes the ones before it. Tokens never manage users or other tokens.
- **Setup codes and invites are the same thing:** a code that creates one account. A setup code makes an owner and only works while there are no users. Invites last 7 days.
- **No admin yet, so the command line fills in:** `powcket token` and `powcket invite` work on the database directly. `powcket invite --role owner` is also the way back in after losing the only owner's password, since powcket sends no email.
- **Pulling by address needs the `drafts` scope,** rather than an owner token as milestone 2 expected. Pulling only reads, and this keeps the spec's three scopes. Reading the current schema needs only `read`, so a website's own token is enough for `powcket types`.
- **The check on the `Host` header goes away.** It protected a server without authentication. Cookies and tokens aren't sent to another domain that points here.
- **Tokens outlive the user who created them,** so removing a colleague doesn't take the website down.
- **Content can be read from any website's browser code (CORS `*`),** but only with a token, never with a cookie.

## Permissions

| Permission | Routes | `read` | `drafts` | `write` | Editor | Owner |
|---|---|---|---|---|---|---|
| `read` | Published reads, `GET /api/schema` | ✓ | ✓ | ✓ | ✓ | ✓ |
| `drafts` | Reads with `stage: "draft"`, `GET /api/schema/revisions` | | ✓ | ✓ | ✓ | ✓ |
| `write` | Create, update, delete, publish, unpublish | | | ✓ | ✓ | ✓ |
| `account` | `PATCH /api/auth/me` | | | | ✓ | ✓ |
| `manage` | Users, invites, tokens | | | | | ✓ |

No valid credentials gives 401 `unauthorized`, and a missing permission gives 403 `forbidden`. Both come before anything that would reveal whether a name or entry exists.

## Review Focus

1. A server behind an HTTPS proxy: login works, the cookie is `Secure`, and one visitor's failed logins don't block everyone. Tested in Tasks 3 and 4.
2. A user who is removed or becomes an editor while logged in: it applies to their next request. Tested in Task 3.
3. The only owner forgets their password: `powcket invite --role owner` gets them back in. Tested in Task 5.
4. A `read` token asking for drafts by any route: gets 403, not an empty list that looks like missing content. Tested in Task 3.
5. A milestone 2 database with content: starts, keeps everything, and prints a setup code. Tested in Task 4.

## File Structure

```
packages/server/src/
  auth/secrets.ts      random codes and tokens, SHA-256, scrypt
  auth/tables.ts       createAuthTables
  auth/auth.ts         createAuth: users, sessions, invites, tokens
  auth/permissions.ts  Access, Permission, can
  auth/limiter.ts      createLimiter
  api/access.ts        middleware: credentials, origin check, permission
  api/auth.ts          login, accounts, users, invites, tokens
  api/content.ts       content routes, moved out of app.ts
  api/schema.ts        current schema and revisions
  api/app.ts           puts the routes together          (modify)
  errors.ts, server.ts, index.ts                         (modify)
  migrate/pull.ts      mergeRevisions, apart from reading the database (modify)
  cli.ts, cli/{start,dev,pull,output}.ts                 (modify)
  cli/{token,invite,types,remote}.ts
packages/server/test/access.ts                           shared helper
```

---

### Task 1: Secrets and permissions

**Files:** Create `auth/{secrets,permissions,limiter}.ts`. Test: `packages/server/test/secrets.test.ts`.

**Interfaces (produces):**
```ts
function newToken(): string                    // "powcket_" + 32 random bytes in base64url
function newSessionId(): string                // 32 random bytes in base64url
function newCode(): string                     // 20 characters from "ABCDEFGHJKMNPQRSTVWXYZ0123456789", as XXXXX-XXXXX-XXXXX-XXXXX
function normalizeCode(text: string): string   // uppercase, without spaces and dashes
function hashSecret(secret: string): string    // SHA-256, hex
function hashPassword(password: string): Promise<string>                  // "scrypt$14$8$5$<salt>$<hash>"
function verifyPassword(password: string, stored: string | undefined): Promise<boolean>

type Role = "owner" | "editor"
type Scope = "read" | "drafts" | "write"
type Permission = "read" | "drafts" | "write" | "account" | "manage"
type Access = { kind: "user"; id: string; role: Role } | { kind: "token"; id: string; scope: Scope }
function can(access: Access, permission: Permission): boolean

type Limiter = { take(key: string, limit: number): boolean; clear(key: string): void }
function createLimiter(options?: { windowMs?: number; maxKeys?: number; now?: () => number }): Limiter   // 15 minutes, 10,000 keys
```

**Rules:**
- scrypt uses N=2^14, r=8, p=5, a 16-byte salt and a 32-byte hash. That takes 16 MB per login, which fits the memory budget, where the more common N=2^17 takes 128 MB. The parameters are stored, so they can be raised later.
- Passwords are normalised with NFKC, and hashes are compared with `timingSafeEqual`.
- `verifyPassword` with `undefined` does the same work and returns false, so response time doesn't reveal which emails exist.
- `take` counts an attempt before the work happens, so parallel guesses can't get past it. A full limiter drops the oldest keys.

- [ ] **Step 1: Write the failing tests**

```ts
test("tokens and codes have the documented form and don't repeat")
test("a code typed in lowercase, with or without dashes, is the same code")
test("a password verifies, a wrong one doesn't, and equal passwords hash differently")
test("composed and decomposed accents are the same password")
test("verifying without a stored hash still runs scrypt, and is false")
test.each(table)("%s can do exactly what the table says")      // all 5 kinds of access x 5 permissions, written out
test("the limiter refuses after the limit, and allows again after the window")
test("the limiter never holds more than maxKeys")
```

- [ ] **Step 2: Run** `pnpm vitest run secrets`. Expected: FAIL, modules not found.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `pnpm check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(server): add secrets, permissions and rate limits`

---

### Task 2: The auth service

**Files:** Create `auth/{tables,auth}.ts`. Modify `errors.ts`. Test: `packages/server/test/auth.test.ts`.

**Interfaces (produces):**
```ts
// errors.ts gains: unauthorized 401, forbidden 403, rate_limited 429
type User = { id: string; email: string; name: string; role: Role; createdAt: string }
type Invite = { id: string; role: Role; createdAt: string; expiresAt: string }
type Token = { id: string; name: string; scope: Scope; ending: string; createdAt: string; lastUsedAt: string | null }
type NewAccount = { code: string; email: string; name: string; password: string }

function createAuthTables(db: Db): Promise<void>            // safe to repeat, and from several processes
function createAuth(db: Db, options?: { now?: () => Date }): Auth
interface Auth {
  needsSetup(): Promise<boolean>
  createSetupCode(): Promise<string | null>                 // null once a user exists
  join(input: NewAccount): Promise<{ user: User; session: string }>
  login(email: string, password: string): Promise<{ user: User; session: string } | null>
  logout(session: string): Promise<void>
  userForSession(session: string): Promise<User | null>
  updateAccount(userId: string, session: string, change: { name?: string; password?: string; currentPassword?: string }): Promise<User>
  listUsers(): Promise<User[]>
  setRole(userId: string, role: Role): Promise<User>
  removeUser(userId: string): Promise<void>
  createInvite(role: Role): Promise<{ invite: Invite; code: string }>
  listInvites(): Promise<Invite[]>                          // without setup codes and expired ones
  removeInvite(id: string): Promise<void>
  createToken(input: { name: string; scope: Scope }): Promise<{ token: Token; secret: string }>
  listTokens(): Promise<Token[]>
  removeToken(id: string): Promise<void>
  accessForToken(secret: string): Promise<Access | null>
}
```

**Rules:**
- Tables `_users`, `_sessions`, `_invites`, `_tokens`. Emails are trimmed, lowercased and unique. Every secret column holds `hashSecret` or `hashPassword` output and is unique.
- Email: one `@` with text on both sides, up to 254 characters. Name: 1 to 100. Password: 10 to 200. Problems are `invalid` with one issue per field.
- Hash the password before opening a transaction, because SQLite has a single connection.
- `join` runs under the lock from `lockSchema`. A wrong, used or expired code is `forbidden` with one shared message. A taken email is `conflict` and leaves the code usable. The first account deletes every setup code.
- Setup codes don't expire, and every server start adds one, so several instances each print a code that works.
- Sessions last 30 days, and are extended at most once a day when used. Changing a password needs the current one and ends the user's other sessions.
- The last owner can't be removed or become an editor: `conflict`. Checked under the same lock.
- `lastUsedAt` is written at most once an hour. `ending` is the token's last 4 characters.

- [ ] **Step 1: Write the failing tests** (inside `describeEachDb`)

```ts
test("the setup code makes the first owner, works once, and is null after that")
test("setup codes from two starts both work, but only one account can use them")
test("an invite makes an account with its role, once")
test("an expired, used or made-up code gives the same error")
test("a taken email is a conflict, and the invite still works afterwards")
test("reports every problem with a new account at once")
test("login ignores the case of the email, and returns null for a wrong password or an unknown email")
test("a session ends after logout, after 30 days, and when its user is removed")
test("using a session extends it")
test("changing a password needs the current one, and ends other sessions but not this one")
test("the last owner can't be removed or become an editor, also when two owners leave at once")
test("a token gives its scope until it is removed, and outlives whoever created it")
test("no table contains a readable secret")                  // dump(db) has no code, token, session or password
test("creating the tables twice keeps what is in them")
```

- [ ] **Step 2: Run** `pnpm vitest run auth`. Expected: FAIL, `auth.ts` not found.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `pnpm check`. Expected: PASS on both databases.
- [ ] **Step 5: Commit** `feat(server): add users, sessions, invites and tokens`

---

### Task 3: Permissions on every route

**Files:** Create `api/{access,auth,content,schema}.ts`, `packages/server/test/access.ts`. Modify `api/app.ts`, the existing API, SDK and quickstart tests. Test: `packages/server/test/permissions.test.ts`, `packages/server/test/auth-api.test.ts`.

**Interfaces (produces):**
```ts
type AppOptions = {
  db: Db; store: Store; def: SchemaDef; schema: ParsedSchema; auth: Auth
  limiter: Limiter                                  // shared by the apps before and after a reload
  publicUrl?: string | undefined                    // the address people use, such as https://cms.example.com
  trustProxy?: boolean | undefined
}
function createApp(options: AppOptions): Hono
// test/access.ts
function openApp(db: Db, def: SchemaDef): Promise<{ app: Hono; auth: Auth; store: Store; tokens: Record<Scope, string>; cookies: Record<Role, string> }>
```

| Route | Body | Answers with |
|---|---|---|
| `GET /api/auth` (open) | | `{ needsSetup, user }`, where `user` is null if not logged in |
| `POST /api/auth/join` (open) | `NewAccount` | The user, 201, and the cookie |
| `POST /api/auth/login` (open) | `{ email, password }` | The user and the cookie, or 401 |
| `POST /api/auth/logout` (open) | | `null`, and clears the cookie |
| `PATCH /api/auth/me` | `{ name?, password?, currentPassword? }` | The user |
| `GET /api/users`, `PATCH` and `DELETE /api/users/:id` | `{ role }` | Users, a user, `null` |
| `GET` and `POST /api/invites`, `DELETE /api/invites/:id` | `{ role }` | Invites, `{ invite, code }`, `null` |
| `GET` and `POST /api/tokens`, `DELETE /api/tokens/:id` | `{ name, scope }` | Tokens, `{ token, secret }`, `null` |
| `GET /api/schema` | | The current `SchemaDef` |
| `GET /api/schema/revisions` | | `Revision[]`, oldest first |

**Rules:**
- An `Authorization` header always decides, even if it is wrong. The cookie only counts without one.
- Cookie `powcket_session`: `HttpOnly`, `SameSite=Lax`, `Path=/`, 30 days, and `Secure` when `publicUrl` is https.
- For any request that isn't GET or HEAD and has no `Authorization` header: an `Origin` that is present must be `publicUrl`'s origin, or match the request's own `Host` if `publicUrl` isn't set. With a cookie, a missing `Origin` is refused too. Both give `forbidden`.
- Every route registers its permission together with its handler, so a route can't exist without one. Unknown addresses under `/api` need credentials before they answer 404.
- A query whose `stage` is anything but missing or `"published"` needs `drafts`.
- Login and join allow 10 tries per address and email, and 100 per address, in 15 minutes. Then 429 with `Retry-After`. A successful login clears the first counter. The address is the connection's, or the last `X-Forwarded-For` value with `trustProxy`.
- Draft reads and everything outside `/api/content` and `/api/singletons` send `Cache-Control: no-store`. Published reads send `Vary: Authorization, Cookie`.
- `/api/content` and `/api/singletons` answer preflight requests without credentials and allow any origin, with the headers `authorization` and `content-type`. They never send `Access-Control-Allow-Credentials`.

- [ ] **Step 1: Write the failing tests**

```ts
// permissions.test.ts
test("every route is in the permission table")                // app.routes against the test's own list, so new routes must be added
test.each(routes)("%s %s answers each kind of access correctly")   // nobody, read, drafts, write, editor, owner -> 401, 403 or allowed
test("a read token can't reach drafts")                       // q, /query, /count, /query/count, singletons -> 403 each
test("published reads never include a draft's values, also through include and where")
test("without credentials, existing and unknown names give the same 401")
test("a wrong token is refused even with a valid cookie")
// auth-api.test.ts
test("set up, log in, invite an editor, and log out over HTTP")
test("a removed user, and an owner who became an editor, lose access on the next request")
test("cookie requests from another origin or without one are refused, and reading still works")
test("behind an https proxy the cookie is Secure and the public origin is accepted")
test("the 11th try for an email is refused, even with the right password, and others can still log in")
test("with trustProxy visitors are counted apart, and without it X-Forwarded-For is ignored")
test("browsers on other websites can read content with a token, and never with a cookie")
test("drafts and accounts are never cached")
test("no answer contains a password hash, or a secret after it was first shown")
```

- [ ] **Step 2: Run** `pnpm vitest run permissions auth-api`. Expected: FAIL.
- [ ] **Step 3: Implement.** Move the content routes first, without changing them. Existing API tests use the `write` token from `openApp`, and SDK tests pass it as `token`.
- [ ] **Step 4: Run** `pnpm check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(server): require permission for every route`

---

### Task 4: Starting a server other computers can reach

**Files:** Modify `server.ts`, `index.ts`, `cli.ts`, `cli/{start,dev}.ts`, `examples/quickstart/main.ts`. Test: `packages/server/test/{api,cli,dev,quickstart}.test.ts`.

**Interfaces (produces):**
```ts
// ServerOptions gains: publicUrl?: string; trustProxy?: boolean
// RunningServer gains:
setupCode: string | null
auth: Auth
// examples/quickstart/main.ts
function run(options: { url: string; token: string }): Promise<...>       // the result stays the same
```

| Option for `dev` and `start` | Environment | Default |
|---|---|---|
| `--host <address>` | `POWCKET_HOST` | `127.0.0.1` |
| `--public-url <address>` | `POWCKET_PUBLIC_URL` | None |
| `--trust-proxy` | `POWCKET_TRUST_PROXY=1` | Off |

**Rules:**
- `startServer` applies the schema, then creates the auth tables, then listens. `LOCAL_HOSTS` and the `Host` check are removed.
- `publicUrl` must be an http or https address without a path. Otherwise starting fails, and the command line exits with 2.
- `reload` keeps the same `Auth` and `Limiter`. The outer app passes `c.env` on, because the connection's address is in it.
- While there are no users, `start` and `dev` print:
```
No one has an account yet. Use this code to create the owner:
  XXXXX-XXXXX-XXXXX-XXXXX
```
- Listening beyond this computer without an https `publicUrl` prints: `Passwords and tokens can be read along the way without HTTPS. Put powcket behind an HTTPS proxy and set --public-url.`
- The quickstart creates a `write` token through `server.auth`, and removes it when done.

- [ ] **Step 1: Write the failing tests**

```ts
// api.test.ts (replaces the two tests about hosts)
test("listens on other addresses, and still refuses requests without credentials")
test("a reload keeps sessions, tokens and login limits")
test("a database from milestone 2 keeps its content and gets a setup code")
test("rejects a public url that isn't one")
// cli.test.ts and dev.test.ts
test("start and dev print a setup code until someone has an account")
test("warns when listening beyond this computer without https")
test("options win over the environment")
```

- [ ] **Step 2: Run** `pnpm vitest run api cli dev quickstart`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `pnpm check`, then `node examples/quickstart/main.ts`. Expected: PASS, and the same result as before.
- [ ] **Step 5: Commit** `feat(server): accept connections from other computers`

---

### Task 5: `powcket token` and `powcket invite`

**Files:** Create `cli/{token,invite}.ts`. Modify `cli.ts`. Test: `packages/server/test/cli.test.ts`.

| Command | Does |
|---|---|
| `token create <name> [--scope read\|drafts\|write]` | Prints a new token once. Default scope: `read` |
| `token list` | Name, scope, ending, created and last used. Never the token |
| `token remove <id>` | Removes it. Exit code 1 if it doesn't exist |
| `invite [--role owner\|editor]` | Prints a code that creates an account. Default role: `editor` |

**Rules:**
- They use `--database` and `DATABASE_URL` like the other commands, and need no schema file.
- A SQLite file that doesn't exist is an error, and isn't created. Auth tables that don't exist yet are created.
- `token create` prints only the token to `io.out`, and the explanation to `io.error`, so `TOKEN=$(powcket token create site)` works.
- `Command` gains `positionals?: number`. Commands without it still refuse extra words.

- [ ] **Step 1: Write the failing tests**

```ts
test("a token made on the command line works over HTTP until it is removed")
test("token create prints nothing but the token to standard output")
test("token list never shows a token")
test("an owner who lost their password gets back in with an invite")     // join, then remove the old account
test("a mistyped database path is reported, and nothing is created")
test("unknown scopes, roles and subcommands exit 2")
```

- [ ] **Step 2: Run** `pnpm vitest run cli`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `pnpm check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(server): add token and invite commands`

---

### Task 6: Pull and types from a running server

**Files:** Create `cli/{remote,types}.ts`. Modify `migrate/pull.ts`, `cli/pull.ts`, `cli.ts`. Test: `packages/server/test/{pull,cli}.test.ts`.

**Interfaces (produces):**
```ts
function mergeRevisions(revisions: Revision[], local: SchemaDef, prefer?: "live" | "local"): PullResult | null   // pullSchema uses it
function fetchSchema(url: string, token: string): Promise<SchemaDef>
function fetchRevisions(url: string, token: string): Promise<Revision[]>
```

**Rules:**
- `powcket pull --url <address>` does what `pull` does, through the server. Using it with `--database` exits with 2. A `DATABASE_URL` in the environment is ignored.
- `powcket types --url <address> [--schema <path>]` writes the server's schema as a schema file that starts with ``// Written by `powcket types`. Changes here are overwritten.`` It replaces a file that starts with that line, and refuses to touch any other.
- The token comes from `POWCKET_TOKEN` only, because options end up in shell history. Without it: exit 1, naming the variable and the scope that is needed.
- Answers are checked with `parseSchema` before anything is written, because the result becomes a code file. Redirects aren't followed, so the token can't end up at another address.
- 401, 403, an answer that isn't from powcket, and a server that can't be reached each give one clear message without the token.

- [ ] **Step 1: Write the failing tests**, with a real server

```ts
test("pulling by address gives the same file as pulling from the database")
test("types writes a file that loads, and updates it later")
test("types leaves a file it didn't write alone")
test("pull needs the drafts scope, and types only read")
test("each problem with the address or token gives one clear message")   // none, wrong, read-only, not powcket, refused, redirect
test("an answer that isn't a valid schema is never written")
```

- [ ] **Step 2: Run** `pnpm vitest run pull cli`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `pnpm check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(server): pull and fetch types from a running server`

---

### Task 7: Try it for real, and document it

**Files:** Modify `README.md`, `docs/measurements.md`, the spec, `.github/workflows/ci.yml` if the quickstart step needs it.

- [ ] **Step 1: Run the real command line** in a temporary copy of the quickstart: start `powcket dev`, create the owner with the printed code using `curl`, log in, create a `write` token, use it through the SDK, then run `types` and `pull` by address from another folder. Expected: every step works with only what the terminal printed. Fix anything found by adding a failing test to the owning task's test file first.
- [ ] **Step 2: Measure** startup and idle memory with the method in `docs/measurements.md`, and memory after 10 logins at once. Expected: under 1 second and 128 MB when idle.
- [ ] **Step 3: Document** in the README: the setup code, tokens and scopes, roles, hosting behind an HTTPS proxy, regaining access, and that websites now need a token. Remove "The server has no authentication yet".
- [ ] **Step 4: Update the spec** with "Decisions this plan adds to the spec" and the permission table.
- [ ] **Step 5: Run** `pnpm check`. Expected: PASS.
- [ ] **Step 6: Commit** `docs: describe accounts and tokens`

## Left for later milestones

- Screens for login, team and tokens, and links for invites (4)
- Unlocking production, owner only (5)
- Signed preview tokens (7)
- Expiry dates for tokens, and two-factor login: not in v1
