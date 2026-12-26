"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertCircle, Lock } from "lucide-react";
import { api, ApiError } from "@/lib/api";

export default function LoginPage() {
  const router = useRouter();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    // If already signed in, redirect straight to the Register
    api
      .getMe()
      .then(() => router.replace("/"))
      .catch(() => {});
  }, [router]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (submitting) return;
    if (!username.trim() || !password) {
      setError("Please enter both username and password.");
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      await api.login(username.trim(), password);
      router.replace("/");
    } catch (err) {
      if (err instanceof ApiError) {
        setError(err.message);
      } else {
        setError("Unable to sign in right now. Please try again.");
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#f8fafc] flex flex-col justify-center items-center px-4 py-12">
      <div className="w-full max-w-[400px]">
        {/* Brand */}
        <div className="flex items-center justify-center gap-2.5 mb-6">
          <img
            src="/logo.png?v=4"
            alt="Grips Carrier"
            className="w-9 h-9 rounded-lg object-cover shadow-xs shrink-0"
          />
          <span className="text-xl font-semibold text-[#111827] tracking-tight">
            Grips Carrier
          </span>
        </div>

        {/* Card */}
        <div className="bg-white border border-[#e2e4e8] rounded-lg p-6 sm:p-7 shadow-xs">
          <div className="flex items-center gap-2 mb-1">
            <Lock className="w-4 h-4 text-[#525866]" />
            <h1 className="text-lg font-semibold text-[#1a1d20]">Sign in</h1>
          </div>
          <p className="text-sm text-[#525866] mb-5">
            Enter your authorized account credentials to access the private vehicle register.
          </p>

          {error && (
            <div
              role="alert"
              className="mb-4 flex items-start gap-2 p-3 rounded-md border border-[#fecaca] bg-[#fef2f2] text-sm text-[#b91c1c]"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label
                htmlFor="login-username"
                className="block text-sm font-medium text-[#1a1d20] mb-1"
              >
                Username
              </label>
              <input
                id="login-username"
                type="text"
                autoComplete="username"
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                className="input-control"
                placeholder="owner"
              />
            </div>

            <div>
              <label
                htmlFor="login-password"
                className="block text-sm font-medium text-[#1a1d20] mb-1"
              >
                Password
              </label>
              <input
                id="login-password"
                type="password"
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="input-control"
                placeholder="Enter password"
              />
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="btn-primary w-full py-2.5 text-sm mt-2"
            >
              {submitting ? "Signing in…" : "Sign in"}
            </button>
          </form>
        </div>

        <p className="mt-4 text-center text-xs text-[#6b7280]">
          Private register — no public registration.
        </p>
      </div>
    </div>
  );
}
