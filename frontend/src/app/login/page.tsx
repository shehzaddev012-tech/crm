"use client";

import { useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, Building2, Eye, EyeOff, FolderCheck, Lock, Mail, ShieldCheck, Users } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { QRCodeSVG } from "qrcode.react";
import { Suspense, useState, type FormEvent } from "react";

import { Logo } from "@/components/layout/logo";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import { PageSkeleton } from "@/components/layout/page-skeleton";
import { FolderAnimation } from "@/features/auth/folder-animation";
import { SkylineArt } from "@/features/auth/skyline-art";
import { api, errorMessage, tokenStore } from "@/lib/api";
import { cn } from "@/lib/utils";

interface LoginResponse {
  status: "ok" | "mfa_required" | "mfa_setup";
  access_token?: string;
  mfa_token?: string;
  mfa_secret?: string;
  otpauth_url?: string;
}

const FEATURES = [
  { icon: Building2, label: "Track Properties" },
  { icon: Users, label: "Manage People" },
  { icon: FolderCheck, label: "Stay Organized" },
];

/** Taller, softer fields for the sign-in card; focus ring in the login's blue. */
const fieldInput =
  "h-11 rounded-lg border-slate-200 bg-white text-sm transition-[border-color,box-shadow] duration-200 placeholder:text-slate-400 hover:border-slate-300 focus:border-electric focus:ring-4 focus:ring-electric/15";

const primaryButton =
  "group h-11 w-full rounded-lg border-electric bg-electric text-sm font-semibold text-white shadow-[0_8px_20px_-8px_rgb(37_99_235/0.65)] transition-[background-color,box-shadow,transform] duration-200 hover:border-electric-deep hover:bg-electric-deep hover:shadow-[0_10px_24px_-8px_rgb(37_99_235/0.75)] active:scale-[0.99] disabled:shadow-none";

function ErrorBox({ message, tick }: { message: string; tick: number }) {
  return (
    <p
      key={tick}
      role="alert"
      className="motion-safe:animate-shake rounded-lg border border-negative/20 bg-negative-soft px-3 py-2 text-sm text-negative"
    >
      {message}
    </p>
  );
}

function LoginForm() {
  const router = useRouter();
  const search = useSearchParams();
  const qc = useQueryClient();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [code, setCode] = useState("");
  const [step, setStep] = useState<LoginResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [errorTick, setErrorTick] = useState(0);
  const [busy, setBusy] = useState(false);

  const fail = (message: string) => {
    setError(message);
    setErrorTick((t) => t + 1);
  };

  const finish = (token: string) => {
    tokenStore.set(token);
    qc.clear();
    const next = search.get("next");
    router.replace(next && next.startsWith("/") && !next.startsWith("//") ? next : "/");
  };

  const submitCredentials = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await api.post<LoginResponse>("/auth/login", { email, password });
      if (res.status === "ok" && res.access_token) finish(res.access_token);
      else setStep(res);
    } catch (err) {
      fail(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const submitCode = async (e: FormEvent) => {
    e.preventDefault();
    if (!step?.mfa_token) return;
    setBusy(true);
    setError(null);
    try {
      const res = await api.post<LoginResponse>("/auth/mfa/verify", { mfa_token: step.mfa_token, code });
      if (res.access_token) finish(res.access_token);
    } catch (err) {
      fail(errorMessage(err));
      setCode("");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid min-h-screen lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
      {/* Brand panel */}
      <aside className="relative hidden overflow-hidden bg-navy text-white lg:flex lg:flex-col">
        <div aria-hidden className="pointer-events-none absolute inset-0">
          <div className="motion-safe:animate-drift absolute -left-32 -top-40 size-[520px] rounded-full bg-[radial-gradient(closest-side,rgb(37_99_235/0.28),transparent)]" />
          <div className="motion-safe:animate-drift absolute -right-40 top-1/3 size-[460px] rounded-full bg-[radial-gradient(closest-side,rgb(96_165_250/0.14),transparent)] [animation-delay:-9s]" />
          <div className="absolute inset-0 bg-[linear-gradient(rgb(255_255_255/0.025)_1px,transparent_1px),linear-gradient(90deg,rgb(255_255_255/0.025)_1px,transparent_1px)] bg-[size:48px_48px] [mask-image:radial-gradient(ellipse_at_top_left,black,transparent_70%)]" />
        </div>

        <div className="relative z-10 flex flex-1 flex-col px-12 pt-12 xl:px-16 xl:pt-14">
          <div className="motion-safe:animate-rise">
            <Logo className="h-[30px] w-auto" />
          </div>

          <div className="mt-16 max-w-[30rem] xl:mt-20">
            <h2 className="motion-safe:animate-rise font-display text-[40px] font-semibold leading-[1.1] tracking-tight [animation-delay:80ms] xl:text-[46px]">
              One file for every{" "}
              <span className="bg-gradient-to-r from-electric-light via-[rgb(59_130_246)] to-electric bg-clip-text text-transparent">property</span>{" "}
              we touch.
            </h2>
            <p className="motion-safe:animate-rise mt-5 max-w-sm text-[15px] leading-relaxed text-white/60 [animation-delay:160ms]">
              Terms, people, files and email history in one place, with the next step always in front of the person who owns it.
            </p>

            <ul className="motion-safe:animate-rise mt-9 flex flex-wrap gap-2.5 [animation-delay:240ms]">
              {FEATURES.map(({ icon: Icon, label }) => (
                <li
                  key={label}
                  className="flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.04] py-1.5 pl-1.5 pr-3.5 text-[13px] font-medium text-white/80 backdrop-blur-sm transition-colors hover:border-electric-light/40 hover:bg-white/[0.07]"
                >
                  <span className="flex size-6 items-center justify-center rounded-full bg-electric/20 text-electric-light">
                    <Icon className="size-3.5" />
                  </span>
                  {label}
                </li>
              ))}
            </ul>
          </div>
        </div>

        <div aria-hidden className="motion-safe:animate-rise relative mt-8 [animation-delay:320ms]">
          <SkylineArt className="block h-auto max-h-[38vh] w-full" />
        </div>

        <p className="relative z-10 px-12 pb-8 pt-2 text-xs text-white/40 xl:px-16">EquitiFy Assets · Private workspace</p>
      </aside>

      {/* Sign-in panel */}
      <main className="relative flex flex-col overflow-hidden bg-[rgb(248_250_252)]">
        <div aria-hidden className="pointer-events-none absolute inset-0">
          <div className="motion-safe:animate-drift absolute -right-24 -top-32 size-[480px] rounded-full bg-[radial-gradient(closest-side,rgb(37_99_235/0.10),transparent)]" />
          <div className="motion-safe:animate-drift absolute -bottom-40 -left-24 size-[520px] rounded-full bg-[radial-gradient(closest-side,rgb(96_165_250/0.12),transparent)] [animation-delay:-7s]" />
        </div>

        {/* Compact brand bar below lg */}
        <header className="relative z-10 flex items-center justify-center bg-navy px-4 py-4 lg:hidden">
          <Logo />
        </header>

        <div className="relative z-10 flex flex-1 items-center justify-center px-4 py-10 sm:px-6">
          <div className="w-full max-w-[400px]">
            <div className="motion-safe:animate-rise rounded-2xl border border-slate-200/80 bg-white p-6 shadow-[0_1px_2px_rgb(15_23_42/0.04),0_20px_48px_-16px_rgb(15_23_42/0.18)] sm:p-8">
              {!step ? (
                <form onSubmit={submitCredentials} className="space-y-4">
                  <FolderAnimation className="mx-auto -mt-2 h-24 w-28 sm:h-28 sm:w-32" />
                  <div className="text-center">
                    <h1 className="font-display text-2xl font-semibold tracking-tight text-slate-900">Sign in</h1>
                    <p className="mt-1 text-sm text-slate-500">Use your company account to continue.</p>
                  </div>
                  <Field label="Email" htmlFor="email">
                    <Input
                      id="email"
                      type="email"
                      autoComplete="email"
                      autoFocus
                      required
                      placeholder="you@company.com"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      leading={<Mail className="size-4 text-slate-400" />}
                      inputClassName={cn(fieldInput, "pl-9")}
                    />
                  </Field>
                  <Field label="Password" htmlFor="password">
                    <Input
                      id="password"
                      type={showPassword ? "text" : "password"}
                      autoComplete="current-password"
                      required
                      placeholder="••••••••"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      leading={<Lock className="size-4 text-slate-400" />}
                      trailing={
                        <button
                          type="button"
                          onClick={() => setShowPassword((s) => !s)}
                          aria-label={showPassword ? "Hide password" : "Show password"}
                          aria-pressed={showPassword}
                          className="relative flex size-7 items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-electric/40"
                        >
                          <Eye className={cn("absolute size-4 transition-all duration-200", showPassword ? "scale-50 opacity-0" : "scale-100 opacity-100")} />
                          <EyeOff className={cn("absolute size-4 transition-all duration-200", showPassword ? "scale-100 opacity-100" : "scale-50 opacity-0")} />
                        </button>
                      }
                      inputClassName={cn(fieldInput, "pl-9 pr-11")}
                    />
                  </Field>
                  {error && <ErrorBox message={error} tick={errorTick} />}
                  <Button type="submit" variant="primary" className={cn(primaryButton, "mt-2")} loading={busy}>
                    Continue
                    {!busy && <ArrowRight className="transition-transform duration-200 group-hover:translate-x-0.5" />}
                  </Button>
                </form>
              ) : (
                <form onSubmit={submitCode} className="motion-safe:animate-rise space-y-4">
                  <button
                    type="button"
                    onClick={() => { setStep(null); setCode(""); setError(null); }}
                    className="flex items-center gap-1 text-xs text-slate-500 transition-colors hover:text-slate-900"
                  >
                    <ArrowLeft className="size-3.5" /> Back
                  </button>
                  <div className="flex items-start gap-3">
                    <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-electric/10 text-electric">
                      <ShieldCheck className="size-5" />
                    </span>
                    <div>
                      <h1 className="text-base font-semibold tracking-tight text-slate-900">
                        {step.status === "mfa_setup" ? "Set up two-factor authentication" : "Two-factor authentication"}
                      </h1>
                      <p className="mt-0.5 text-sm text-slate-500">
                        {step.status === "mfa_setup"
                          ? "Scan this code with your authenticator app, then enter the 6-digit code."
                          : "Enter the 6-digit code from your authenticator app."}
                      </p>
                    </div>
                  </div>
                  {step.status === "mfa_setup" && step.otpauth_url && (
                    <div className="flex flex-col items-center gap-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
                      <div className="rounded-md bg-white p-2">
                        <QRCodeSVG value={step.otpauth_url} size={148} />
                      </div>
                      <p className="text-center text-xs text-slate-500">
                        Can’t scan? Enter this key manually
                        <br />
                        <code className="mt-1 inline-block select-all font-mono text-xs tracking-wider text-slate-900">{step.mfa_secret}</code>
                      </p>
                    </div>
                  )}
                  <Input
                    autoFocus
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    aria-label="Authentication code"
                    maxLength={6}
                    placeholder="000000"
                    value={code}
                    onChange={(e) => setCode(e.target.value.replace(/\D/g, ""))}
                    className={cn(fieldInput, "text-center font-mono text-lg tracking-[0.5em]")}
                  />
                  {error && <ErrorBox message={error} tick={errorTick} />}
                  <Button type="submit" variant="primary" className={primaryButton} loading={busy} disabled={code.length !== 6}>
                    Verify and sign in
                    {!busy && <ArrowRight className="transition-transform duration-200 group-hover:translate-x-0.5" />}
                  </Button>
                </form>
              )}
            </div>
            <p className="motion-safe:animate-rise mt-6 flex items-center justify-center gap-1.5 text-xs text-slate-500 [animation-delay:120ms]">
              <ShieldCheck className="size-3.5" /> Access is monitored and audited.
            </p>
          </div>
        </div>
      </main>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <LoginForm />
    </Suspense>
  );
}
