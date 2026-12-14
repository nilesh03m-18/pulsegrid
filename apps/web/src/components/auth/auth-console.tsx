"use client";

import { Activity, AlertTriangle, ArrowRight, KeyRound, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { getErrorMessage, loginUser, registerUser } from "../../lib/api-client";
import { useAuth } from "../../lib/auth-context";
import { DEMO_CREDENTIALS } from "../../lib/config";

export interface AuthConsoleProps {
  readonly mode: "login" | "register";
}

export function AuthConsole({ mode }: AuthConsoleProps): ReactNode {
  const router = useRouter();
  const { status, setAuthenticatedUser } = useAuth();

  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [demoSubmitting, setDemoSubmitting] = useState(false);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  useEffect(() => {
    if (status === "authenticated") {
      router.replace("/dashboard");
    }
  }, [status, router]);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    setErrorCode(null);
    setErrorMessage(null);

    const normalizedEmail = email.trim();
    if (normalizedEmail.length === 0 || !normalizedEmail.includes("@")) {
      setErrorCode("INPUT_INVALID");
      setErrorMessage("Enter a valid operator email address.");
      return;
    }

    if (mode === "register" && password.length < 8) {
      setErrorCode("INPUT_INVALID");
      setErrorMessage("Password must be at least 8 characters long.");
      return;
    }

    if (password.length === 0) {
      setErrorCode("INPUT_INVALID");
      setErrorMessage("Password is required.");
      return;
    }

    setSubmitting(true);
    try {
      const result =
        mode === "login"
          ? await loginUser({ email: normalizedEmail, password })
          : await registerUser({ email: normalizedEmail, password });
      setAuthenticatedUser(result.user);
      router.push("/dashboard");
    } catch (error) {
      const parsed = getErrorMessage(error);
      setErrorCode(parsed.code);
      setErrorMessage(parsed.message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleDemoLogin = async (): Promise<void> => {
    setErrorCode(null);
    setErrorMessage(null);
    setDemoSubmitting(true);

    try {
      const result = await loginUser({
        email: DEMO_CREDENTIALS.email,
        password: DEMO_CREDENTIALS.password,
      });
      setAuthenticatedUser(result.user);
      router.push("/dashboard");
    } catch (error) {
      const parsed = getErrorMessage(error);
      setErrorCode(parsed.code);
      setErrorMessage(parsed.message);
    } finally {
      setDemoSubmitting(false);
    }
  };

  const isBusy = submitting || demoSubmitting;

  return (
    <div className="instrument-grid flex min-h-screen flex-col items-center justify-center bg-[#0B0D0F] px-4 py-10">
      <div className="w-full max-w-md rounded-[4px] border border-[#232830] bg-[#121519]">
        <div className="flex items-center justify-between border-b border-[#232830] px-5 py-4">
          <div className="flex items-center gap-2.5">
            <span className="flex h-6 w-6 items-center justify-center rounded-[2px] border border-[#FF5500]/50 bg-[#FF5500]/15 text-[#FF5500]">
              <Activity className="h-3.5 w-3.5" strokeWidth={2} />
            </span>
            <div>
              <div className="text-xs font-semibold tracking-[0.2em] text-zinc-100 uppercase">
                PULSEGRID
              </div>
              <div className="text-[10px] tracking-widest text-zinc-500 uppercase">
                {mode === "login" ? "OPERATOR ACCESS" : "REGISTER OPERATOR"}
              </div>
            </div>
          </div>

          <span className="inline-flex items-center gap-1.5 rounded-[2px] border border-[#232830] bg-[#171B21] px-2 py-0.5 font-mono text-[10px] text-zinc-400 uppercase">
            <ShieldCheck className="h-3 w-3 text-[#10B981]" strokeWidth={1.75} />
            TLS / COOKIE
          </span>
        </div>

        <div className="p-5">
          {mode === "login" ? (
            <div className="mb-5 rounded-[2px] border border-[#232830] bg-[#171B21] p-3.5">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-medium tracking-widest text-zinc-400 uppercase">
                  SEEDED TELEMETRY SANDBOX
                </span>
                <span className="font-mono text-[10px] text-zinc-500">
                  48H MULTI-REGION
                </span>
              </div>
              <p className="mt-1 font-mono text-[11px] text-zinc-300">
                {DEMO_CREDENTIALS.email}
              </p>
              <button
                type="button"
                disabled={isBusy}
                onClick={() => {
                  void handleDemoLogin();
                }}
                className="mt-3 flex w-full items-center justify-center gap-2 rounded-[2px] border border-[#FF5500] bg-[#FF5500] px-3 py-2 text-xs font-semibold tracking-widest text-[#0B0D0F] uppercase transition-colors hover:bg-[#FF6A1F] active:translate-y-px disabled:cursor-not-allowed disabled:opacity-60"
              >
                <KeyRound className="h-3.5 w-3.5" strokeWidth={2} />
                {demoSubmitting ? "AUTHENTICATING..." : "ONE-CLICK DEMO ACCESS"}
              </button>
            </div>
          ) : null}

          <form
            onSubmit={(event) => {
              void handleSubmit(event);
            }}
            className="space-y-4"
            noValidate
          >
            <div>
              <label
                htmlFor="auth-email"
                className="block text-[10px] font-medium tracking-widest text-zinc-400 uppercase"
              >
                OPERATOR EMAIL
              </label>
              <input
                id="auth-email"
                name="email"
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="operator@pulsegrid.dev"
                className="mt-1.5 w-full rounded-[2px] border border-[#232830] bg-[#0B0D0F] px-3 py-2 font-mono text-xs text-zinc-100 placeholder:text-zinc-600 focus:border-[#FF5500] focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="auth-password"
                className="block text-[10px] font-medium tracking-widest text-zinc-400 uppercase"
              >
                PASSWORD
              </label>
              <input
                id="auth-password"
                name="password"
                type="password"
                autoComplete={
                  mode === "login" ? "current-password" : "new-password"
                }
                required
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                placeholder={
                  mode === "register" ? "Minimum 8 characters" : "••••••••••••"
                }
                className="mt-1.5 w-full rounded-[2px] border border-[#232830] bg-[#0B0D0F] px-3 py-2 font-mono text-xs text-zinc-100 placeholder:text-zinc-600 focus:border-[#FF5500] focus:outline-none"
              />
            </div>

            {errorMessage !== null ? (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-[2px] border border-[#EF4444]/40 bg-[#EF4444]/10 px-3 py-2 text-xs text-[#EF4444]"
              >
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={2} />
                <div>
                  {errorCode !== null ? (
                    <span className="mr-1.5 font-mono text-[10px] font-semibold uppercase">
                      [{errorCode}]
                    </span>
                  ) : null}
                  <span>{errorMessage}</span>
                </div>
              </div>
            ) : null}

            <button
              type="submit"
              disabled={isBusy}
              className="flex w-full items-center justify-center gap-2 rounded-[2px] border border-[#232830] bg-[#171B21] px-3 py-2 text-xs font-semibold tracking-widest text-zinc-100 uppercase transition-colors hover:border-zinc-500 hover:bg-[#1E232B] active:translate-y-px disabled:cursor-not-allowed disabled:opacity-60"
            >
              <span>
                {submitting
                  ? mode === "login"
                    ? "SIGNING IN..."
                    : "PROVISIONING..."
                  : mode === "login"
                    ? "SIGN IN WITH CREDENTIALS"
                    : "CREATE OPERATOR ACCOUNT"}
              </span>
              <ArrowRight className="h-3.5 w-3.5" strokeWidth={1.75} />
            </button>
          </form>

          <div className="mt-5 flex flex-wrap items-center justify-between gap-2 border-t border-[#232830] pt-4 text-[11px] text-zinc-400">
            {mode === "login" ? (
              <Link
                href="/register"
                className="tracking-wider uppercase hover:text-zinc-200"
              >
                CREATE NEW ACCOUNT
              </Link>
            ) : (
              <Link
                href="/login"
                className="tracking-wider uppercase hover:text-zinc-200"
              >
                RETURN TO LOGIN
              </Link>
            )}

            <Link
              href="/status/github-api"
              className="font-mono text-[11px] text-zinc-400 hover:text-[#FF5500]"
            >
              PUBLIC STATUS DEMO →
            </Link>
          </div>
        </div>
      </div>
    </div>
  );
}
