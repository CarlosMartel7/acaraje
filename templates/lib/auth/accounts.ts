import { ResolvedBetterAuth } from "../../../src/auth/validate";

export function accountActions(resolved: ResolvedBetterAuth) {
  return `"use server";
import { randomBytes, createHash } from "node:crypto";
import { z } from "zod";
import { auth } from "./better-auth";
import { requireAuth } from "./require-auth";
import { PANEL_ACCESS, hasPanelAccess } from "./access";

const roles: string[] | null = ${JSON.stringify(resolved.accessFieldValues)};
const usesUsername = ${resolved.config.signIn.identifiers.includes("username")};
const email = z.string().trim().email().transform(x => x.toLowerCase());
const profile = z.object({
  email,
  name: z.string().trim().min(1).max(200),
  role: z.string().trim().min(1).max(128).refine(value => !roles || roles.includes(value)),
});
const password = z.string().min(8).max(128);
const userId = z.string().min(1).max(256);
const invitationKey = (token: string) => "acaraje-invite-" + createHash("sha256").update(token).digest("hex");

export async function users(query: string, offset = 0) {
  await requireAuth();
  const { internalAdapter } = await auth.$context;
  const term = z.string().trim().max(200).parse(query);
  const rows = await internalAdapter.listUsers(25, z.number().int().nonnegative().parse(offset),
    { field: "email", direction: "asc" }, term ? [
      { field: "email", operator: "contains", value: term, connector: "OR" },
      { field: "name", operator: "contains", value: term, connector: "OR" }
    ] : []);
  return rows.map(user => ({
    id: String(user.id), name: user.name, email: user.email,
    role: String((user as Record<string, unknown>)[PANEL_ACCESS.field] ?? ""),
    allowed: hasPanelAccess(user)
  }));
}

export async function userLabel(id: string) {
  await requireAuth();
  const user = await (await auth.$context).internalAdapter.findUserById(userId.parse(id));
  return user ? user.name + " · " + user.email : "";
}

export async function sessions(id: string) {
  await requireAuth();
  const { internalAdapter } = await auth.$context;
  const rows = await internalAdapter.listSessions(userId.parse(id), { onlyActiveSessions: true });
  return rows.map(s => ({ id: String(s.id), device: s.userAgent, expires: s.expiresAt.toISOString() }));
}

export async function revoke(id: string, sessionId?: string) {
  await requireAuth();
  const { internalAdapter } = await auth.$context;
  userId.parse(id);
  if (sessionId === undefined) return internalAdapter.deleteUserSessions(id);
  const row = (await internalAdapter.listSessions(id)).find(s => String(s.id) === sessionId);
  if (row) await internalAdapter.deleteSession(row.token);
}

export async function remove(id: string) {
  const me = await requireAuth();
  if (userId.parse(id) === me.userId) throw new Error("Cannot delete your own account");
  const { internalAdapter } = await auth.$context;
  const target = await internalAdapter.findUserById(id);
  if (!target || String(target.id) === me.userId) throw new Error("Cannot delete this account");
  await internalAdapter.deleteUser(target.id);
}

async function create(data: z.infer<typeof profile>, form: FormData) {
  const secret = password.parse(form.get("password"));
  const username = usesUsername ? z.string().trim().regex(/^[a-zA-Z0-9_.]{3,30}$/).parse(form.get("username")).toLowerCase() : undefined;
  const ctx = await auth.$context;
  const store = ctx.internalAdapter;
  if (await store.findUserByEmail(data.email)) throw new Error("Email in use");
  const hash = await ctx.password.hash(secret);
  const user = await store.createUser({
    name: data.name, email: data.email, emailVerified: false,
    ...(username ? { username } : {}), [PANEL_ACCESS.field]: data.role,
  }, { method: "admin" });
  try {
    await store.linkAccount({ userId: user.id, providerId: "credential", accountId: String(user.id), password: hash });
  } catch (error) {
    await store.deleteUser(user.id);
    throw error;
  }
}

export async function save(form: FormData) {
  const me = await requireAuth();
  const data = profile.parse(Object.fromEntries(form));
  const store = (await auth.$context).internalAdapter;
  const id = form.get("id");
  if (id) {
    const current = await store.findUserById(userId.parse(id));
    if (!current || (String(current.id) === me.userId && !hasPanelAccess({ [PANEL_ACCESS.field]: data.role }))) {
      throw new Error("Cannot remove your own access");
    }
    await store.updateUser(current.id, {
      name: data.name, email: data.email, [PANEL_ACCESS.field]: data.role,
      ...(current.email !== data.email ? { emailVerified: false } : {}),
    });
    if (current.email !== data.email || (current as Record<string, unknown>)[PANEL_ACCESS.field] !== data.role) await store.deleteUserSessions(current.id);
  } else if (form.get("invite")) {
    if (await store.findUserByEmail(data.email)) throw new Error("Email in use");
    const token = randomBytes(32).toString("hex");
    await store.createVerificationValue({
      identifier: invitationKey(token), value: JSON.stringify({ ...data, issuer: me.userId }),
      expiresAt: new Date(Date.now() + 86400000),
    });
    return "/accept-invite#" + token;
  } else {
    await create(data, form);
  }
  return "";
}

export async function accept(form: FormData) {
  try {
    password.parse(form.get("password"));
    const token = z.string().regex(/^[a-f0-9]{64}$/).parse(form.get("token"));
    const store = (await auth.$context).internalAdapter;
    const record = await store.consumeVerificationValue(invitationKey(token));
    if (!record || record.expiresAt <= new Date()) return false;
    const data = profile.extend({ issuer: userId }).parse(JSON.parse(record.value));
    if (!hasPanelAccess(await store.findUserById(data.issuer))) return false;
    await create(data, form);
    return true;
  } catch {
    return false;
  }
}
`;
}

export const accountList = `"use client";
import { useEffect, useState } from "react";
import { users, userLabel } from "@/lib/auth/accounts";

export type UserRow = Awaited<ReturnType<typeof users>>[number];
export function UserList({ select, refresh = 0 }: { select: (row: UserRow) => void; refresh?: number }) {
  const [rows, setRows] = useState<UserRow[]>([]);
  const [offset, page] = useState(0);
  const [query, search] = useState("");
  const [state, status] = useState("Loading…");
  useEffect(() => {
    let active = true;
    status("Loading…");
    const timer = setTimeout(() => users(query, offset).then(data => {
      if (active) { setRows(data); status(data.length ? "" : "No accounts found."); }
    }).catch(() => { if (active) status("Could not load accounts."); }), 250);
    return () => { active = false; clearTimeout(timer); };
  }, [query, offset, refresh]);
  return <div className="grid gap-2">
    <input aria-label="Search accounts" className="rounded-md border bg-background p-2" placeholder="Search by name or email" value={query}
      onChange={e => { search(e.target.value); page(0); }} />
    <div className="max-h-96 overflow-auto divide-y">{state || rows.map(row =>
      <button type="button" key={row.id} onClick={() => select(row)} className="block w-full text-left hover:bg-muted p-3">
        <strong>{row.name}</strong> · {row.email}
        <span className="block text-xs text-muted-foreground">ID {row.id} · {row.role} {row.allowed && "· Panel access"}</span>
      </button>)}</div>
    <div className="flex justify-between">
      <button type="button" disabled={!offset} onClick={() => page(offset - 25)}>Previous</button>
      <button type="button" disabled={rows.length < 25} onClick={() => page(offset + 25)}>Next</button>
    </div>
  </div>;
}

export function UserPicker({ value, change }: { value: string; change: (id: string) => void }) {
  const [open, toggle] = useState(false);
  const [label, setLabel] = useState("");
  useEffect(() => {
    let active = true;
    setLabel("");
    if (value) userLabel(String(value)).then(name => { if (active) setLabel(name); }).catch(() => {});
    return () => { active = false; };
  }, [value]);
  return <div className="rounded-md border p-2">
    <button type="button" onClick={() => toggle(!open)}>{value ? label || value : "Select account"}</button>
    {value && <button className="ml-4" type="button" onClick={() => { change(""); setLabel(""); }}>Clear</button>}
    {open && <UserList select={row => { change(row.id); setLabel(row.email); toggle(false); }} />}
  </div>;
}

`;

export function accountsPage(resolved: ResolvedBetterAuth) {
  return `"use client";
import { useState } from "react";
import { UserList, type UserRow } from "@/components/user-list";
import { sessions, revoke, remove, save } from "@/lib/auth/accounts";

const roles: string[] = ${JSON.stringify(resolved.accessFieldValues ?? resolved.config.access.allowedValues)};
const input = "block w-full rounded-md border p-2 bg-background";
const button = "rounded-md border px-3 py-2 hover:bg-muted";
export default function Accounts() {
  const [row, select] = useState<UserRow>();
  const [invite, inviting] = useState(false);
  const [active, show] = useState<Awaited<ReturnType<typeof sessions>>>([]);
  const [message, report] = useState("");
  const [revision, refresh] = useState(0);
  const [busy, wait] = useState(false);
  async function run(task: () => Promise<void>) {
    wait(true); report("");
    try { await task(); } catch { report("Could not complete the action. Check account details, access and linked records."); }
    finally { wait(false); }
  }
  function reset() { select(undefined); inviting(false); show([]); refresh(x => x+1); }
  return <main className="mx-auto max-w-6xl p-6 space-y-5">
    <h1 className="text-2xl font-semibold">Accounts</h1>
    <fieldset disabled={busy} className="grid gap-6 md:grid-cols-2 text-sm">
      <section className="space-y-4">
        <div className="flex gap-2">
          <button className={button} onClick={() => { reset(); report(""); }}>New account</button>
          <button className={button} onClick={() => { reset(); inviting(true); report(""); }}>Invite</button>
        </div>
        <UserList refresh={revision} select={user => run(async () => {
          select(user); inviting(false); show([]); show(await sessions(user.id));
        })} />
      </section>
      <section className="rounded-xl border bg-card p-5 space-y-4">
        <form className="grid gap-3" key={JSON.stringify([row?.id,invite,revision])} onSubmit={e => {
          e.preventDefault();
          const data = new FormData(e.currentTarget);
          void run(async () => { const link = await save(data); reset(); report(link ? "One-time invitation (24 hours): " + location.origin + link : "Account saved."); });
        }}>
          <h2 className="font-semibold">{row ? "Edit account" : invite ? "Invite by link" : "Create account"}</h2>
          {row && <input type="hidden" name="id" value={row.id} />}
          {invite && <input type="hidden" name="invite" value="yes" />}
          <label>Name<input className={input} required name="name" defaultValue={row?.name} /></label>
          <label>Email<input className={input} required type="email" name="email" defaultValue={row?.email} /></label>
          <label>Role<input className={input} required name="role" list="roles" defaultValue={row?.role} /></label>
          <datalist id="roles">{roles.map(value => <option key={value} value={value} />)}</datalist>
          {!row && !invite && <>${usernameField(resolved)}
            <label>Password<input className={input} type="password" autoComplete="new-password" required minLength={8} name="password" /></label></>}
          <button className="rounded-md bg-primary text-primary-foreground p-2">{invite ? "Generate invitation" : "Save account"}</button>
        </form>
        <p role="status" className="break-all">{message}</p>
        {row && <>
          <button className="text-destructive" onClick={() => confirm("Delete this account and its sessions?") && run(async () => {
            await remove(row.id); reset(); report("Account deleted.");
          })}>Delete account</button>
          <h2 className="font-semibold">Active sessions ({active.length})</h2>
          {active.map(s => <div key={s.id} className="border-t py-2">{s.device || "Unknown device"} · Expires {new Date(s.expires).toLocaleString()}
            <button className={button} onClick={() => run(async () => { await revoke(row.id, s.id); show(await sessions(row.id)); })}>Revoke</button>
          </div>)}
          {!!active.length && <button className={button} onClick={() => run(async () => { await revoke(row.id); show([]); })}>Revoke all sessions</button>}
        </>}
      </section>
    </fieldset>
  </main>;
}
`;
}

function usernameField(resolved: ResolvedBetterAuth) {
  return resolved.config.signIn.identifiers.includes("username")
    ? '<label>Username<input className={input} required name="username" pattern="[a-zA-Z0-9_.]{3,30}" /></label>' : "";
}

export function enrollmentPage(resolved: ResolvedBetterAuth, invite: boolean) {
  return `// Acaraje registration
"use client";
import { useState } from "react";
import { accept } from "@/lib/auth/accounts";
const input = "block w-full rounded-md border bg-background p-2";
export default function Enrollment() {
  const [message, report] = useState("");
  return <form className="mx-auto max-w-md my-16 grid gap-4 p-6 border rounded-xl" onSubmit={async e => {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    report("Creating account…");
    try {
      ${invite ? `form.set("token", location.hash.slice(1));
      const ok = await accept(form);` : `const ok = (await fetch("/api/auth/sign-up/email", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(Object.fromEntries(form))
      })).ok;`}
      report(ok ? "Account created. Panel access requires approval." : "Unable to create account. Check your details or request a new invitation.");
    } catch { report("Unable to create account."); }
  }}>
    <h1 className="text-xl font-semibold">${invite ? "Accept invitation" : "Register"}</h1>
    ${invite ? "" : '<label>Name<input className={input} required name="name" /></label><label>Email<input className={input} required name="email" type="email" /></label>'}
    ${usernameField(resolved)}
    <label>Password<input className={input} type="password" name="password" required minLength={8} autoComplete="new-password" /></label>
    <button className="rounded-md bg-primary text-primary-foreground p-2">Create account</button>
    <p role="status">{message}</p>
  </form>;
}
`;
}
