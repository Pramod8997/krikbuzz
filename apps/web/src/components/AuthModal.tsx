import { useState, type FormEvent } from "react";
import { matchActions, type AuthUser } from "../store/matchStore.ts";

export function AuthModal({ onClose }: { onClose: () => void }) {
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function submitAuth(endpoint: string, payload: Record<string, string>) {
    setError(null);
    setLoading(true);
    try {
      const res = await fetch(endpoint, {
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
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-modal-title"
    >
      <div className="w-full max-w-sm rounded-2xl border border-white/10 bg-[#131822] p-5 shadow-2xl">
        <div className="flex items-center justify-between">
          <h2 id="auth-modal-title" className="text-lg font-semibold text-white">
            {mode === "login" ? "Sign in to Krikbuzz" : "Create fan account"}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="min-h-11 min-w-11 rounded-lg text-slate-400 hover:bg-white/5 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#38BDF8]"
            aria-label="Close sign in dialog"
          >
            ✕
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-4 space-y-3">
          {mode === "signup" && (
            <div>
              <label className="block text-xs font-medium text-slate-300" htmlFor="auth-name">
                Display Name
              </label>
              <input
                id="auth-name"
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Aarav"
                className="mt-1 w-full rounded-xl border border-white/10 bg-[#0A0D12] px-3 py-2.5 text-sm text-white focus:border-[#38BDF8] focus:outline-none"
              />
            </div>
          )}

          <div>
            <label className="block text-xs font-medium text-slate-300" htmlFor="auth-email">
              Email
            </label>
            <input
              id="auth-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="fan@krikbuzz.live"
              className="mt-1 w-full rounded-xl border border-white/10 bg-[#0A0D12] px-3 py-2.5 text-sm text-white focus:border-[#38BDF8] focus:outline-none"
            />
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300" htmlFor="auth-password">
              Password
            </label>
            <input
              id="auth-password"
              type="password"
              required
              minLength={6}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••"
              className="mt-1 w-full rounded-xl border border-white/10 bg-[#0A0D12] px-3 py-2.5 text-sm text-white focus:border-[#38BDF8] focus:outline-none"
            />
          </div>

          {error && (
            <p role="alert" className="rounded-lg bg-[#F43F5E]/15 px-3 py-2 text-xs text-[#FDA4AF]">
              {error}
            </p>
          )}

          <button
            type="submit"
            disabled={loading}
            className="min-h-11 w-full rounded-xl bg-[#22C55E] px-4 py-2.5 text-sm font-semibold text-[#052E16] hover:bg-[#16A34A] disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#38BDF8]"
          >
            {loading ? "Please wait..." : mode === "login" ? "Sign In" : "Create Fan Account"}
          </button>
        </form>

        <div className="mt-3 flex gap-2">
          <button
            type="button"
            disabled={loading}
            onClick={() => void submitAuth("/api/auth/login", { email: "fan@krikbuzz.live", password: "Fan@1234" })}
            className="min-h-11 flex-1 rounded-xl border border-white/10 bg-white/5 px-2 py-2 text-xs font-medium text-slate-200 hover:bg-white/10"
          >
            Demo Fan
          </button>
          <button
            type="button"
            disabled={loading}
            onClick={() => void submitAuth("/api/auth/login", { email: "admin@krikbuzz.live", password: "Admin@1234" })}
            className="min-h-11 flex-1 rounded-xl border border-white/10 bg-white/5 px-2 py-2 text-xs font-medium text-slate-200 hover:bg-white/10"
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
          className="mt-3 w-full py-1 text-center text-xs text-[#38BDF8] hover:underline"
        >
          {mode === "login" ? "Need an account? Sign up" : "Already registered? Sign in"}
        </button>
      </div>
    </div>
  );
}
