"use client";

import { useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, Building2, Eye, EyeOff, FolderCheck, LockKeyhole, Mail, ShieldCheck, Users } from "lucide-react";
import Image from "next/image";
import { useRouter, useSearchParams } from "next/navigation";
import { QRCodeSVG } from "qrcode.react";
import { Suspense, useState, type FormEvent, type ReactNode } from "react";

import { Logo } from "@/components/layout/logo";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PageSkeleton } from "@/components/layout/page-skeleton";
import { FolderAnimation } from "@/features/auth/folder-animation";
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

/** Tall, soft fields for the sign-in card, with the login's blue focus ring. */
const fieldInput =
  "h-12 rounded-xl border-slate-200 bg-slate-50/60 text-[15px] text-slate-900 shadow-[inset_0_1px_1px_rgb(15_23_42/0.03)] transition-[border-color,box-shadow,background-color] duration-200 placeholder:text-slate-400 hover:border-slate-300 hover:bg-white focus:border-electric/50 focus:bg-white focus:shadow-none focus:ring-[3px] focus:ring-electric/[0.08]";

const primaryButton =
  "group relative h-12 w-full overflow-hidden rounded-xl border-0 bg-gradient-to-b from-[rgb(59_130_246)] to-electric-deep text-[15px] font-semibold tracking-[-0.005em] text-white shadow-[0_1px_0_rgb(255_255_255/0.25)_inset,0_10px_24px_-10px_rgb(37_99_235/0.8),0_2px_4px_rgb(29_78_216/0.25)] transition-[box-shadow,transform,filter] duration-200 hover:brightness-110 hover:shadow-[0_1px_0_rgb(255_255_255/0.25)_inset,0_14px_30px_-10px_rgb(37_99_235/0.9),0_2px_4px_rgb(29_78_216/0.3)] active:translate-y-px active:brightness-95 disabled:shadow-none [&_svg]:size-[18px]";

function FieldLabel({ htmlFor, children }: { htmlFor: string; children: ReactNode }) {
  return (
    <label htmlFor={htmlFor} className="mb-2 block text-[13px] font-medium text-slate-700">
      {children}
    </label>
  );
}

function ErrorBox({ message, tick }: { message: string; tick: number }) {
  return (
    <p
      key={tick}
      role="alert"
      className="motion-safe:animate-shake rounded-xl border border-negative/20 bg-negative-soft px-3.5 py-2.5 text-sm text-negative"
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
    <div className="grid min-h-screen bg-navy lg:grid-cols-[minmax(0,23fr)_minmax(0,27fr)]">
      {/* ── Brand panel ─────────────────────────────────────────────── */}
      <aside className="relative hidden overflow-hidden bg-navy text-white lg:flex lg:flex-col">
        {/* Architectural photograph, blended into the navy */}
        <div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 h-[66%] [mask-image:linear-gradient(to_bottom,transparent,black_32%)]">
          <Image
            src="/brand/login-tower.jpg"
            alt=""
            fill
            sizes="(min-width: 1024px) 46vw, 1px"
            className="motion-safe:animate-[fade-in_1.2s_ease-out_both] object-cover object-[50%_22%] contrast-[1.05] saturate-[1.05]"
          />
          {/* Blue-hour grade, top fade into the panel, side vignette, footer shade */}
          <div className="absolute inset-0 bg-[rgb(10_20_48/0.35)] mix-blend-multiply" />
          <div className="absolute inset-0 bg-[radial-gradient(ellipse_70%_55%_at_55%_70%,rgb(37_99_235/0.22),transparent_70%)] mix-blend-screen" />
          <div className="absolute inset-0 bg-gradient-to-b from-navy/60 via-transparent via-40% to-transparent" />
          <div className="absolute inset-0 bg-[linear-gradient(90deg,rgb(7_12_24/0.55),transparent_28%,transparent_72%,rgb(7_12_24/0.45))]" />
          <div className="absolute inset-x-0 bottom-0 h-44 bg-gradient-to-t from-navy via-navy/70 to-transparent" />
        </div>
        {/* Ambient light */}
        <div aria-hidden className="pointer-events-none absolute inset-0">
          <div className="motion-safe:animate-drift absolute -left-40 -top-48 size-[620px] rounded-full bg-[radial-gradient(closest-side,rgb(37_99_235/0.30),transparent)]" />
          <div className="motion-safe:animate-drift absolute -right-48 top-[18%] size-[480px] rounded-full bg-[radial-gradient(closest-side,rgb(96_165_250/0.12),transparent)] [animation-delay:-9s]" />
          <div className="absolute inset-0 bg-[linear-gradient(rgb(255_255_255/0.03)_1px,transparent_1px),linear-gradient(90deg,rgb(255_255_255/0.03)_1px,transparent_1px)] bg-[size:56px_56px] [mask-image:radial-gradient(ellipse_60%_45%_at_15%_10%,black,transparent)]" />
        </div>

        <div className="relative z-10 flex flex-1 flex-col px-12 pb-10 pt-11 xl:px-16 xl:pt-14 2xl:px-20">
          <div className="motion-safe:animate-rise">
            <Logo className="h-[30px] w-auto xl:h-[34px]" />
          </div>

          <div className="mt-[9vh] max-w-[34rem]">
            <h2 className="motion-safe:animate-rise font-display text-[44px] font-semibold leading-[1.06] tracking-[-0.025em] [animation-delay:80ms] xl:text-[54px] 2xl:text-[60px]">
              One file for every
              <br />
              <span className="bg-gradient-to-r from-[rgb(125_178_255)] via-[rgb(59_130_246)] to-[rgb(37_99_235)] bg-clip-text text-transparent">property</span> we touch.
            </h2>
            <p className="motion-safe:animate-rise mt-6 max-w-[26rem] text-base leading-relaxed text-white/65 [animation-delay:160ms] xl:text-[17px]">
              Terms, people, files and email history in one place, with the next step always in front of the person who owns it.
            </p>

            <ul className="motion-safe:animate-rise mt-10 flex flex-wrap gap-3 [animation-delay:240ms]">
              {FEATURES.map(({ icon: Icon, label }) => (
                <li
                  key={label}
                  className="flex items-center gap-2.5 rounded-full border border-white/10 bg-white/[0.05] py-2 pl-2 pr-4 text-sm font-medium text-white/85 shadow-[inset_0_1px_0_rgb(255_255_255/0.06)] backdrop-blur-md transition-colors duration-200 hover:border-electric-light/40 hover:bg-white/[0.08]"
                >
                  <span className="flex size-7 items-center justify-center rounded-full bg-gradient-to-b from-electric/40 to-electric/15 text-[rgb(147_197_253)] ring-1 ring-inset ring-electric-light/25">
                    <Icon className="size-[15px]" strokeWidth={2} />
                  </span>
                  {label}
                </li>
              ))}
            </ul>
          </div>

          <p className="mt-auto text-xs tracking-wide text-white/45">EquitiFy Assets · Private workspace</p>
        </div>
      </aside>

      {/* ── Sign-in panel ───────────────────────────────────────────── */}
      <main className="relative flex flex-col overflow-hidden bg-[rgb(247_249_252)]">
        <div aria-hidden className="pointer-events-none absolute inset-0">
          {/* Soft light */}
          <div className="motion-safe:animate-drift absolute -right-32 -top-40 size-[620px] rounded-full bg-[radial-gradient(closest-side,rgb(37_99_235/0.11),transparent)]" />
          <div className="motion-safe:animate-drift absolute -bottom-56 -left-40 size-[640px] rounded-full bg-[radial-gradient(closest-side,rgb(96_165_250/0.14),transparent)] [animation-delay:-7s]" />
          {/* Large curved shapes */}
          <div className="absolute -right-[22rem] top-1/2 size-[44rem] -translate-y-1/2 rounded-full border border-electric/[0.07]" />
          <div className="absolute -right-[16rem] top-1/2 size-[32rem] -translate-y-1/2 rounded-full border border-electric/[0.06]" />
          <div className="absolute -bottom-[26rem] -left-[10rem] size-[40rem] rounded-full border border-electric/[0.06]" />
          {/* Dotted patterns */}
          <div className="absolute right-10 top-10 h-40 w-56 bg-[radial-gradient(rgb(37_99_235/0.22)_1.2px,transparent_1.4px)] bg-[size:16px_16px] [mask-image:radial-gradient(ellipse_at_top_right,black,transparent_75%)]" />
          <div className="absolute bottom-10 left-10 h-36 w-48 bg-[radial-gradient(rgb(37_99_235/0.18)_1.2px,transparent_1.4px)] bg-[size:16px_16px] [mask-image:radial-gradient(ellipse_at_bottom_left,black,transparent_75%)]" />
        </div>

        {/* Compact brand bar below lg */}
        <header className="relative z-10 flex items-center justify-center bg-navy px-4 py-4 lg:hidden">
          <Logo />
        </header>

        <div className="relative z-10 flex flex-1 items-center justify-center px-4 py-8 sm:px-8 sm:py-12">
          <div className="w-full max-w-[468px]">
            <div className="motion-safe:animate-rise relative rounded-[22px] border border-slate-200/70 bg-white/95 px-6 pb-7 pt-5 shadow-[0_0_0_1px_rgb(255_255_255/0.6)_inset,0_1px_2px_rgb(15_23_42/0.04),0_8px_16px_-8px_rgb(15_23_42/0.08),0_32px_64px_-24px_rgb(30_58_138/0.22)] backdrop-blur-sm sm:px-10 sm:pb-10 sm:pt-6">
              {!step ? (
                <form onSubmit={submitCredentials} className="space-y-5">
                  <div>
                    <div className="relative mx-auto w-fit">
                      <div aria-hidden className="motion-safe:animate-drift absolute inset-[-12%] rounded-full bg-[radial-gradient(closest-side,rgb(96_165_250/0.22),rgb(96_165_250/0.08)_55%,transparent)]" />
                      <FolderAnimation className="relative h-[150px] w-[184px] sm:h-[176px] sm:w-[216px]" />
                    </div>
                    <div className="mt-1 text-center">
                      <h1 className="font-display text-[28px] font-semibold leading-tight tracking-[-0.02em] text-slate-900">Sign in</h1>
                      <p className="mt-1.5 text-[15px] text-slate-500">Use your company account to continue.</p>
                    </div>
                  </div>
                  <div className="space-y-4 pt-1">
                    <div>
                      <FieldLabel htmlFor="email">Email</FieldLabel>
                      <Input
                        id="email"
                        type="email"
                        autoComplete="email"
                        autoFocus
                        required
                        placeholder="you@company.com"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        leading={<Mail className="ml-1 size-[18px] text-slate-400" strokeWidth={1.75} />}
                        inputClassName={cn(fieldInput, "pl-11")}
                      />
                    </div>
                    <div>
                      <FieldLabel htmlFor="password">Password</FieldLabel>
                      <Input
                        id="password"
                        type={showPassword ? "text" : "password"}
                        autoComplete="current-password"
                        required
                        placeholder="Enter your password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        leading={<LockKeyhole className="ml-1 size-[18px] text-slate-400" strokeWidth={1.75} />}
                        trailing={
                          <button
                            type="button"
                            onClick={() => setShowPassword((s) => !s)}
                            aria-label={showPassword ? "Hide password" : "Show password"}
                            aria-pressed={showPassword}
                            className="relative -mr-0.5 flex size-8 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-electric/40"
                          >
                            <Eye strokeWidth={1.75} className={cn("absolute size-[18px] transition-all duration-200", showPassword ? "rotate-12 scale-50 opacity-0" : "scale-100 opacity-100")} />
                            <EyeOff strokeWidth={1.75} className={cn("absolute size-[18px] transition-all duration-200", showPassword ? "scale-100 opacity-100" : "-rotate-12 scale-50 opacity-0")} />
                          </button>
                        }
                        inputClassName={cn(fieldInput, "pl-11 pr-12")}
                      />
                    </div>
                  </div>
                  {error && <ErrorBox message={error} tick={errorTick} />}
                  <Button type="submit" variant="primary" className={cn(primaryButton, "mt-1")} loading={busy}>
                    <span>Continue</span>
                    {!busy && <ArrowRight strokeWidth={2.25} className="transition-transform duration-200 ease-out group-hover:translate-x-1" />}
                  </Button>
                </form>
              ) : (
                <form onSubmit={submitCode} className="motion-safe:animate-rise space-y-5 pt-4">
                  <button
                    type="button"
                    onClick={() => { setStep(null); setCode(""); setError(null); }}
                    className="flex items-center gap-1 text-[13px] text-slate-500 transition-colors hover:text-slate-900"
                  >
                    <ArrowLeft className="size-3.5" /> Back
                  </button>
                  <div className="flex items-start gap-3.5">
                    <span className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-electric/10 text-electric ring-1 ring-inset ring-electric/15">
                      <ShieldCheck className="size-5" />
                    </span>
                    <div>
                      <h1 className="text-lg font-semibold tracking-tight text-slate-900">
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
                    <div className="flex flex-col items-center gap-3 rounded-2xl border border-slate-200 bg-slate-50 p-4">
                      <div className="rounded-lg bg-white p-2 shadow-sm">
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
                    <span>Verify and sign in</span>
                    {!busy && <ArrowRight strokeWidth={2.25} className="transition-transform duration-200 ease-out group-hover:translate-x-1" />}
                  </Button>
                </form>
              )}
            </div>
            <p className="motion-safe:animate-rise mt-7 flex items-center justify-center gap-1.5 text-[13px] text-slate-500 [animation-delay:120ms]">
              <ShieldCheck className="size-4 text-slate-400" strokeWidth={1.75} /> Access is monitored and audited.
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
