'use client';

import React, { useState, useEffect, Suspense } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useToast } from '../../context/ToastContext';
import { apiRequest } from '../../utils/api';

function ForgotPasswordContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { success: toastSuccess, error: toastError } = useToast();

  const [step, setStep] = useState<'request' | 'reset' | 'done'>('request');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);

  // Auto-populate if user opened the direct reset link from their email
  useEffect(() => {
    const emailParam = searchParams.get('email');
    const codeParam = searchParams.get('code');
    if (emailParam) {
      setEmail(emailParam);
    }
    if (emailParam && codeParam) {
      setCode(codeParam);
      setStep('reset');
    }
  }, [searchParams]);

  const handleRequestCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email.trim()) {
      toastError('Please enter your registered email address.');
      return;
    }

    setIsLoading(true);
    try {
      const res = await apiRequest<{ message: string; emailSent?: boolean }>('auth/forgot-password', {
        method: 'POST',
        body: JSON.stringify({ email: email.trim() }),
      });
      toastSuccess(res?.message || 'Verification code sent to your email.');
      setStep('reset');
    } catch (err) {
      toastError((err as Error).message || 'Could not send reset code.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleResendCode = async () => {
    if (!email.trim() || isLoading) return;
    setIsLoading(true);
    try {
      const res = await apiRequest<{ message: string }>('auth/forgot-password', {
        method: 'POST',
        body: JSON.stringify({ email: email.trim() }),
      });
      toastSuccess(res?.message || 'A new verification code has been sent.');
    } catch (err) {
      toastError((err as Error).message || 'Failed to resend code.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanedCode = code.trim();

    if (!cleanedCode || cleanedCode.length !== 6) {
      toastError('Please enter the 6-digit verification code sent to your email.');
      return;
    }
    if (newPassword.length < 8) {
      toastError('New password must be at least 8 characters long.');
      return;
    }
    if (newPassword !== confirmPassword) {
      toastError('Passwords do not match.');
      return;
    }

    setIsLoading(true);
    try {
      const res = await apiRequest<{ message: string }>('auth/reset-password', {
        method: 'POST',
        body: JSON.stringify({
          email: email.trim(),
          code: cleanedCode,
          newPassword,
        }),
      });
      toastSuccess(res?.message || 'Password reset successfully!');
      setStep('done');
    } catch (err) {
      toastError((err as Error).message || 'Failed to reset password.');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="flex-1 flex w-full min-h-screen antialiased bg-[#f8f9fa] text-neutral-900">
      {/* Left Panel: Brand Presence */}
      <div
        className="hidden md:flex flex-col justify-between w-1/2 relative overflow-hidden p-10 lg:p-14 text-white"
        style={{
          background:
            'linear-gradient(145deg, rgb(22, 36, 30) 0%, rgb(31, 51, 43) 40%, rgb(45, 74, 62) 85%, rgb(56, 91, 77) 100%)',
        }}
      >
        <div
          className="absolute inset-0 z-0 opacity-15 pointer-events-none"
          style={{
            backgroundImage: 'radial-gradient(#adcebe 1px, transparent 1px)',
            backgroundSize: '28px 28px',
          }}
        />
        <div
          className="absolute -top-32 -left-32 w-96 h-96 rounded-full blur-3xl opacity-30 pointer-events-none"
          style={{ background: '#3d6354' }}
        />
        <div
          className="absolute -bottom-24 -right-24 w-80 h-80 rounded-full blur-3xl opacity-20 pointer-events-none"
          style={{ background: '#adcebe' }}
        />
        <div className="absolute inset-0 z-0 bg-gradient-to-b from-[#16241e]/70 via-transparent to-[#1f332b]/85 pointer-events-none" />

        <div className="relative z-10 flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-white/10 backdrop-blur-md border border-white/20 text-[#adcebe] shadow-sm">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path strokeLinecap="round" strokeLinejoin="round" d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
            </svg>
          </div>
          <span className="text-xl font-bold tracking-tight">ProctorAI</span>
        </div>

        <div className="relative z-10 max-w-md space-y-4">
          <span className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/10 border border-white/15 text-xs font-medium text-[#d4e8de]">
            Account Recovery
          </span>
          <h1 className="text-3xl lg:text-4xl font-extrabold leading-tight tracking-tight">
            Securely regain access to your assessment portal.
          </h1>
          <p className="text-sm text-[#c7ddd2] leading-relaxed">
            We&apos;ll email a time-limited 6-digit verification code to confirm your identity before updating your password.
          </p>
        </div>

        <div className="relative z-10 text-xs text-[#9cb8aa]">
          Protected with bcrypt hashing &amp; 15-minute single-use recovery codes.
        </div>
      </div>

      {/* Right Panel: Recovery Card */}
      <div className="flex-1 flex flex-col justify-center items-center p-6 sm:p-10">
        <div className="w-full max-w-[440px] bg-white rounded-2xl border border-[#ccdcd5]/70 shadow-[0_18px_40px_-15px_rgba(22,51,40,0.12)] p-7 sm:p-9 space-y-6">
          <div className="space-y-2">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border border-[#ccdcd5] bg-[#e9f0ec] text-[#2d4a3e] text-[11px] font-semibold tracking-wide uppercase w-fit">
              Password Recovery
            </span>
            <h2 className="text-2xl sm:text-[28px] font-bold text-[#163328] tracking-tight leading-tight">
              {step === 'request' && 'Forgot password?'}
              {step === 'reset' && 'Enter verification code'}
              {step === 'done' && 'Password updated'}
            </h2>
            <p className="text-sm text-[#59605d]">
              {step === 'request' && 'Enter your account email and we will send you a 6-digit reset code.'}
              {step === 'reset' && `Enter the 6-digit code sent to ${email} and choose a new password.`}
              {step === 'done' && 'Your password has been changed successfully. You can now sign in.'}
            </p>
          </div>

          {step === 'request' && (
            <form className="flex flex-col gap-5" onSubmit={handleRequestCode}>
              <div className="flex flex-col gap-1.5">
                <label className="text-xs font-semibold uppercase tracking-wider text-[#2d4a3e]" htmlFor="email">
                  Email Address
                </label>
                <div className="relative">
                  <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#727974] pointer-events-none flex items-center">
                    <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        strokeWidth="1.75"
                        d="M16 12a4 4 0 10-8 0 4 4 0 008 0zm0 0v1.5a2.5 2.5 0 005 0V12a9 9 0 10-9 9m4.5-1.206a8.959 8.959 0 01-4.5 1.206"
                      />
                    </svg>
                  </span>
                  <input
                    id="email"
                    type="email"
                    autoComplete="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="name@company.com"
                    className="w-full h-11 pl-10 pr-3.5 bg-white border border-[#ccdcd5] rounded-lg text-sm text-[#163328] placeholder:text-[#727974]/70 transition-all focus:outline-none focus:border-[#2d4a3e] focus:ring-2 focus:ring-[#2d4a3e]/20"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={isLoading}
                className="w-full h-11 flex items-center justify-center bg-[#2d4a3e] hover:bg-[#1f332b] text-white text-sm font-semibold rounded-lg shadow-[0px_4px_12px_rgba(45,74,62,0.25)] transition-all cursor-pointer disabled:opacity-70 disabled:cursor-not-allowed"
              >
                {isLoading ? 'Sending Reset Code...' : 'Send Reset Code'}
              </button>
            </form>
          )}

          {step === 'reset' && (
            <form className="flex flex-col gap-4" onSubmit={handleResetPassword}>
              <div className="flex flex-col gap-1.5">
                <div className="flex justify-between items-center">
                  <label className="text-xs font-semibold uppercase tracking-wider text-[#2d4a3e]" htmlFor="code">
                    6-Digit Verification Code
                  </label>
                  <button
                    type="button"
                    onClick={handleResendCode}
                    disabled={isLoading}
                    className="text-xs text-[#2d4a3e] hover:underline font-medium cursor-pointer disabled:opacity-50"
                  >
                    Resend code
                  </button>
                </div>
                <input
                  id="code"
                  type="text"
                  inputMode="numeric"
                  maxLength={6}
                  required
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                  placeholder="123456"
                  className="w-full h-11 px-3.5 text-center font-mono text-lg tracking-[0.35em] bg-white border border-[#ccdcd5] rounded-lg text-[#163328] placeholder:text-[#727974]/50 transition-all focus:outline-none focus:border-[#2d4a3e] focus:ring-2 focus:ring-[#2d4a3e]/20"
                />
              </div>

              <div className="flex flex-col gap-1.5">
                <label className="text-xs font-semibold uppercase tracking-wider text-[#2d4a3e]" htmlFor="newPassword">
                  New Password
                </label>
                <div className="relative">
                  <input
                    id="newPassword"
                    type={showNewPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    required
                    minLength={8}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Minimum 8 characters"
                    className="w-full h-11 pl-3.5 pr-10 bg-white border border-[#ccdcd5] rounded-lg text-sm text-[#163328] placeholder:text-[#727974]/70 transition-all focus:outline-none focus:border-[#2d4a3e] focus:ring-2 focus:ring-[#2d4a3e]/20"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPassword(!showNewPassword)}
                    className="absolute inset-y-0 right-0 flex items-center pr-3 text-[#727974] hover:text-[#163328]"
                    aria-label={showNewPassword ? 'Hide password' : 'Show password'}
                  >
                    <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.75} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.75} d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
                    </svg>
                  </button>
                </div>
              </div>

              <div className="flex flex-col gap-1.5">
                <label className="text-xs font-semibold uppercase tracking-wider text-[#2d4a3e]" htmlFor="confirmPassword">
                  Confirm New Password
                </label>
                <div className="relative">
                  <input
                    id="confirmPassword"
                    type={showConfirmPassword ? 'text' : 'password'}
                    autoComplete="new-password"
                    required
                    minLength={8}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Re-enter new password"
                    className="w-full h-11 pl-3.5 pr-10 bg-white border border-[#ccdcd5] rounded-lg text-sm text-[#163328] placeholder:text-[#727974]/70 transition-all focus:outline-none focus:border-[#2d4a3e] focus:ring-2 focus:ring-[#2d4a3e]/20"
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                    className="absolute inset-y-0 right-0 flex items-center pr-3 text-[#727974] hover:text-[#163328]"
                    aria-label={showConfirmPassword ? 'Hide password' : 'Show password'}
                  >
                    <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.75} d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.75} d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z" />
                    </svg>
                  </button>
                </div>
              </div>

              <div className="pt-2 flex flex-col gap-2.5">
                <button
                  type="submit"
                  disabled={isLoading}
                  className="w-full h-11 flex items-center justify-center bg-[#2d4a3e] hover:bg-[#1f332b] text-white text-sm font-semibold rounded-lg shadow-[0px_4px_12px_rgba(45,74,62,0.25)] transition-all cursor-pointer disabled:opacity-70 disabled:cursor-not-allowed"
                >
                  {isLoading ? 'Resetting Password...' : 'Reset Password'}
                </button>
                <button
                  type="button"
                  onClick={() => setStep('request')}
                  className="text-xs text-[#59605d] hover:text-[#163328] text-center py-1 cursor-pointer"
                >
                  Use a different email address
                </button>
              </div>
            </form>
          )}

          {step === 'done' && (
            <div className="space-y-4">
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">
                Your password for <strong>{email}</strong> has been updated.
              </div>
              <button
                type="button"
                onClick={() => router.push('/login')}
                className="w-full h-11 flex items-center justify-center bg-[#2d4a3e] hover:bg-[#1f332b] text-white text-sm font-semibold rounded-lg shadow-[0px_4px_12px_rgba(45,74,62,0.25)] transition-all cursor-pointer"
              >
                Continue to Sign In
              </button>
            </div>
          )}

          <div className="text-center pt-4 border-t border-[#ccdcd5]/40 flex flex-col gap-1.5">
            <p className="text-sm text-[#59605d]">
              Remember your password?{' '}
              <Link href="/login" className="font-semibold text-[#2d4a3e] hover:underline">
                Sign in
              </Link>
            </p>
            <p className="text-xs text-[#727974]">
              Candidate?{' '}
              <Link href="/candidate/login" className="font-medium text-[#2d4a3e] hover:underline">
                Go to Candidate Portal Login
              </Link>
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function ForgotPasswordPage() {
  return (
    <Suspense
      fallback={
        <div className="flex-1 flex items-center justify-center min-h-screen bg-[#f8f9fa] text-sm text-[#59605d]">
          Loading password recovery...
        </div>
      }
    >
      <ForgotPasswordContent />
    </Suspense>
  );
}
