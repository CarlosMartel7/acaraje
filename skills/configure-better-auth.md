# Configure Better Auth

**Use this skill when** a developer wants panel sign-in through Better Auth, with accounts stored
in their own database, either on its own or when [`first-run-setup.md`](first-run-setup.md) calls
it. For public sign-up, use [`public-registration.md`](public-registration.md) instead.

Better Auth (`AUTH.config.mode` `"better-auth"`) is set up through `acaraje-design.json` before
`npx acaraje init`. `init` checks the design against the schema and the live database, offers to create
the first administrator, and generates the sign-in. The README's "Better Auth (optional)" section
documents every rule this guide relies on.

## What must stay true

1. **You ask before every change.** Writing the `AUTH` section, editing the schema, and running a
   migration are three separate decisions. A migration names the database it changes, never its
   credentials.
2. **Panel access is explicit.** Only accounts whose access field holds exactly one of the
   allowed values can use the panel. Never pick a rule that admits every account.
3. **Credentials stay with Better Auth.** The four mapped models (user, session, account and
   verification) stay out of the panel's CRUD, seeding, field mappings and graphs. Password
   hashes, session tokens and verification values are never shown, exported or copied.
4. **Passwords stay out of the conversation.** The developer types the first administrator's
   password into `init`'s hidden prompt.

## Know the limits first

Check these before proposing anything, and say plainly when one applies:

- **New projects only.** There is no supported way to move an existing panel from the `.env`
  account, or from another identity system, to Better Auth.
- **Existing Better Auth panels.** Run `npx acaraje auth sync`
  locally to review changes after editing the design. Apply any required migrations separately.
  Review local customizations before confirming file replacement.
- **Supported setups:** Prisma or raw SQL, on PostgreSQL, MySQL or SQLite, with REST or tRPC;
  `scrypt` password hashing only; ids of one kind (text, UUID or auto-increment) in all four
  models; Node.js 20.12 or later.
- **Nothing is created in the database by Acaraje.** Missing tables or columns stop `init` with
  the list; the developer's own migration adds them.

Use Data → Accounts to manage users, invitations and sessions.

## Steps

### 1. Inspect

1. Read the schema for a user, session, account and verification model (Prisma) or table (SQL),
   whatever their names, and for a field that can decide panel access, such as `role`.
2. For each, note how it maps to Better Auth's fields (README, "Better Auth (optional)"): the user
   model needs a unique `email` even when people sign in with a username, a unique `username` if
   that is an identifier, and the session a unique `token`. Fields Better Auth may leave empty
   must be optional, and other required columns need a default.
3. The access field must be a text or enum field of the user model, outside Better Auth's own
   fields. For an enum, the allowed values must be among its values.
4. Check `.env`: `init` reads `DATABASE_URL` from it to check the database. Confirm it is set
   without printing it.

### 2. Propose the configuration

Explain, then show the `AUTH` section you'd write:

- **Sign-in identifiers:** `["email"]`, `["username"]` or both.
- **Model and field mappings:** only the names that differ from Better Auth's (`User`, `email`,
  `emailVerified`, ...). Everything left out uses the standard name.
- **Panel access:** `access.field` and `access.allowedValues`. Say who gains admin access: every
  account, existing ones included, whose field holds one of those values exactly (case matters).
  If the database is reachable and the developer agrees, a read-only count of the accounts that
  would qualify makes this concrete.
- **What stays out of the panel:** the four mapped models get no record pages, CRUD API, lookups,
  stats or seeding. A business field that references the user model shows as a plain value, and
  seeding can't fill a required reference to the user model.

```json
"AUTH": {
  "config": {
    "mode": "better-auth",
    "signIn": { "identifiers": ["email"] },
    "models": { "user": { "model": "Member" } },
    "access": { "field": "role", "allowedValues": ["ADMIN"] }
  }
}
```

### 3. Schema and migration, if something is missing

If a model or field is missing, propose the smallest schema change that adds it and ask before
editing the schema. Applying it to the database is a separate question: name the migration
(`npx prisma migrate dev`, `npx prisma db push`, or the project's own SQL migration) and the
database it changes, and run it only once the developer agrees. Never let a migration drop or
rewrite existing data without saying so first.

### 4. Apply

After approval, add the `AUTH` section to `acaraje-design.json` (keeping everything else). From
[`first-run-setup.md`](first-run-setup.md), return there. On its own, the developer continues with
`npx acaraje init`, answering **Yes** to the design file (see [`run-acaraje.md`](run-acaraje.md),
stage 2).

`init` then lists every mismatch with the schema, checks the database through Better Auth, and
offers to create an administrator (skip for existing users or run `npx acaraje auth create-admin` later): the email, the username if it is an identifier, the password
twice, and the access value if there is more than one.

## Verify

Once the panel exists, run each check once and report what passed and what couldn't run:

1. `npx tsx scripts/acaraje-auth.ts check` confirms that the database matches the configuration.
2. While `npm run dev` runs, signing in at `/login` as the first administrator opens the panel.
3. A request to a panel API without a session answers 401, and a panel page redirects to
   `/login`.
4. If the developer provides a test account without an allowed value, signing in with it is
   refused (403), and the panel stays closed to it.

Then point to [`verify-generated-panel.md`](verify-generated-panel.md) for the rest of the panel.
