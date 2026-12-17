import { code, imp } from "ts-poet";

const useRouter = imp("useRouter@next/navigation")
const useSearchParams = imp("useSearchParams@next/navigation")
const useState = imp("useState@react")
const useForm = imp("useForm@@tanstack/react-form")
const z = imp("z@zod")
const Shrimp = imp("Shrimp@lucide-react")
const Button = imp("Button@@/components/ui/button")
const Input = imp("Input@@/components/ui/input")
const acarajePath = imp("acarajePath@@/lib/acaraje-routes")

// What the form asks for: the .env admin's username, or the identifiers a Better Auth panel signs
// in with. The field keeps the name `username` in both, and is posted as the API expects it.
export type LoginField = {
  registration?: boolean;
  // The JSON key /api/auth/login reads.
  key: "username" | "identifier";
  label: string;
  placeholder: string;
  autoComplete: string;
  type: "text" | "email";
};

const ENV_FIELD: LoginField = { key: "username", label: "Username", placeholder: "admin", autoComplete: "username", type: "text" };

export function betterAuthLoginField(identifiers: readonly ("email" | "username")[]): LoginField {
  if (identifiers.length > 1) {
    const label = identifiers[0] === "email" ? "Email or username" : "Username or email";
    return { key: "identifier", label, placeholder: "you@example.com", autoComplete: "username", type: "text" };
  }
  return identifiers[0] === "email"
    ? { key: "identifier", label: "Email", placeholder: "you@example.com", autoComplete: "email", type: "email" }
    : { key: "identifier", label: "Username", placeholder: "admin", autoComplete: "username", type: "text" };
}

export const writeLoginForm = (field: LoginField = ENV_FIELD) => code`
const loginSchema = ${z}.object({
  username: ${z}.string().min(1, "${field.label} is required"),
  password: ${z}.string().min(1, "Password is required"),
});

export function LoginForm() {
  const router = ${useRouter}();
  const searchParams = ${useSearchParams}();
  const [error, setError] = ${useState}<string | null>(${
    field.key === "identifier"
      ? `searchParams.get("error") === "access-denied" ? "This account doesn't have access to the panel." : null`
      : "null"
  });

  const form = ${useForm}({
    defaultValues: { username: "", password: "" },
    validators: { onSubmit: loginSchema },
    onSubmit: async ({ value }) => {
      setError(null);
      try {
        const res = await fetch("/api/auth/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(${field.key === "username" ? "value" : "{ identifier: value.username, password: value.password }"}),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          setError(typeof data.error === "string" ? data.error : "Login failed");
          return;
        }
        const next = searchParams.get("next");
        const dest = next && next.startsWith(${acarajePath}("/")) && !next.startsWith("//") ? next : ${acarajePath}("/dashboard");
        router.replace(dest);
        router.refresh();
      } catch {
        setError("Network error — try again");
      }
    },
  });

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        e.stopPropagation();
        form.handleSubmit();
      }}
      className="w-full max-w-[400px] rounded-xl border border-border bg-card px-[34px] py-9 shadow-2xl shadow-black/40"
    >
      <div className="mb-7 flex flex-col items-center gap-3 text-center">
        <span className="flex h-[52px] w-[52px] items-center justify-center rounded-[14px] bg-primary text-primary-foreground">
          <${Shrimp} className="h-7 w-7" />
        </span>
        <h1 className="text-2xl font-bold tracking-tight">Acaraje</h1>
        <p className="text-[10px] font-medium tracking-[0.14em] text-muted-foreground">SIGN IN TO CONTINUE</p>
      </div>

      <div className="space-y-[18px]">
        <form.Field name="username">
          {(field) => (
            <div>
              <label htmlFor="username" className="mb-2 block text-xs font-medium text-foreground/75">
                ${field.label}
              </label>
              <${Input}
                id="username"
                name="username"
                type="${field.type}"
                autoComplete="${field.autoComplete}"
                placeholder="${field.placeholder}"
                className="h-11"
                value={field.state.value}
                onChange={(e) => field.handleChange(e.target.value)}
              />
            </div>
          )}
        </form.Field>

        <form.Field name="password">
          {(field) => (
            <div>
              <label htmlFor="password" className="mb-2 block text-xs font-medium text-foreground/75">
                Password
              </label>
              <${Input}
                id="password"
                name="password"
                type="password"
                autoComplete="current-password"
                placeholder="••••••••"
                className="h-11"
                value={field.state.value}
                onChange={(e) => field.handleChange(e.target.value)}
              />
            </div>
          )}
        </form.Field>
      </div>

      {error && (
        <p role="alert" className="mt-[18px] rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-red-400">
          {error}
        </p>
      )}

      <form.Subscribe selector={(state) => state.isSubmitting}>
        {(isSubmitting) => (
          <${Button} type="submit" size="lg" className="mt-[26px] w-full text-[13px]" disabled={isSubmitting}>
            {isSubmitting ? "Signing in…" : "Sign in"}
          </${Button}>
        )}
      </form.Subscribe>

      ${field.registration ? '<a className="mt-4 block text-center text-sm underline" href="/register">Create account</a>' : ""}
    </form>
  );
}
`.toString({ prefix: '"use client";' });

export default writeLoginForm;
