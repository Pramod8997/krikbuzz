import { useEffect, useState, type FormEvent } from "react";
import { X } from "lucide-react";
import { apiUrl, matchActions, type AuthUser } from "../store/matchStore.ts";

export function AuthModal({ onClose }: { onClose: () => void }) {
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  async function submitAuth(endpoint: string, payload: Record<string, string>) {
    setError(null);
    setLoading(true);
    try {
      const res = await fetch(apiUrl(endpoint), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as { token?: string; user?: AuthUser; message?: string; error?: string };
      if (!res.ok || !data.token || !data.user) {
        setError(data.message || data.error || "Authentication failed");
        return;
      }
      matchActions.setAuth(data.user, data.token);
      onClose();
    } catch {
      setError("Network error. Please retry.");
    } finally {
      setLoading(false);
    }
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (mode === "login") {
      void submitAuth("/api/auth/login", { email, password });
    } else {
      void submitAuth("/api/auth/signup", { email, password, name });
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-sm rounded-2xl border border-border-hairline bg-bg-surface p-5 shadow-2xl">
        <div className="flex items-center justify-between">
          <h2 id="auth-modal-title" className="text-lg font-semibold text-text-primary">
            {mode === "login" ? "Sign in to Krikbuzz" : "Create fan account"}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-lg text-text-secondary hover:bg-bg-elevated hover:text-text-primary focus-visible:outline-2 focus-visible:outline-accent-four"
            aria-label="Close sign in dialog"
          >
            <X size={18} strokeWidth={1.75} aria-hidden="true" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-3">
          {mode === "signup" && (
            <div>
              <label className="block text-xs font-medium text-text-secondary" htmlFor="auth-name">
                Display Name
              </label>
              <input
                id="auth-name"
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Aarav"
                className="mt-1 w-full rounded-xl border border-border-hairline bg-bg-canvas px-3 py-2.5 text-sm text-text-primary focus:border-accent-four focus:outline-none"
              />
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-text-secondary" htmlFor="auth-email">
              Email
            </label>
            <input
              id="auth-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="fan@krikbuzz.live"
              className="mt-1 w-full rounded-xl border border-border-hairline bg-bg-canvas px-3 py-2.5 text-sm text-text-primary focus:border-accent-four focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-text-secondary" htmlFor="auth-password">
              Password
            </label>
            <input
              id="auth-password"
              type="password"
              required
              minLength={6}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="Minimum 6 characters"
              className="mt-1 w-full rounded-xl border border-border-hairline bg-bg-canvas px-3 py-2.5 text-sm text-text-primary focus:border-accent-four focus:outline-none"
            />
          </div>

          {error && (
            <p role="alert" className="rounded-lg bg-accent-live/15 px-3 py-2 text-xs text-accent-live">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={loading}
            className="min-h-11 w-full rounded-xl bg-accent-six px-4 py-2.5 text-sm font-semibold text-[#041d0e] transition hover:opacity-90 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-accent-four"
          >
            {loading ? "Please wait..." : mode === "login" ? "Sign In" : "Create Fan Account"}
          </button>
        </form>

        <div className="mt-3 flex gap-2">
          <button
            type="button"
            disabled={loading}
            onClick={() => void submitAuth("/api/auth/login", { email: "fan@krikbuzz.live", password: "Fan@1234" })}
            className="min-h-10 flex-1 rounded-xl border border-border-hairline bg-bg-elevated px-2 py-2 text-xs font-medium text-text-primary hover:border-accent-four/40"
          >
            Demo Fan
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={() => void submitAuth("/api/auth/login", { email: "admin@krikbuzz.live", password: "Admin@1234" })}
            className="min-h-10 flex-1 rounded-xl border border-border-hairline bg-bg-elevated px-2 py-2 text-xs font-medium text-text-primary hover:border-accent-four/40"
          >
            Demo Admin
          </button>
        </div>

        <button
          type="button"
          onClick={() => {
            setMode(mode === "login" ? "signup" : "login");
            setError(null);
          }}
          className="mt-3 w-full py-1 text-center text-xs font-medium text-accent-four hover:underline"
        >
          {mode === "login" ? "Need an account? Sign up" : "Already registered? Sign in"}
        </button>
      </div>
    </div>
  );
}

export default AuthModal;
