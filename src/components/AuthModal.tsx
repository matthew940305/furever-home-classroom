import { useEffect, useState, type FormEvent } from 'react';
import { X } from 'lucide-react';
import type { AuthState } from '../types';
import { apiFetch, readJsonSafe, setSessionToken } from '../lib/api';

interface AuthModalProps {
  open: boolean;
  initialTab?: 'adopter' | 'register' | 'staff';
  onClose: () => void;
  onAuthenticated: (auth: AuthState) => void;
}

export function AuthModal({
  open,
  initialTab = 'adopter',
  onClose,
  onAuthenticated,
}: AuthModalProps) {
  const [tab, setTab] = useState<'adopter' | 'register' | 'staff'>(initialTab);
  const [email, setEmail] = useState('adopter001@example.invalid');
  const [staffCode, setStaffCode] = useState('STAFF-2026');
  const [staffName, setStaffName] = useState('Shelter Coordinator');

  useEffect(() => {
    if (open) {
      setTab(initialTab);
      setError(null);
    }
  }, [open, initialTab]);

  useEffect(() => {
    if (!open) return;
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  const [regName, setRegName] = useState('');
  const [regPhone, setRegPhone] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [regAddress, setRegAddress] = useState('');
  const [regHousing, setRegHousing] = useState<'house' | 'apartment' | 'other'>('apartment');
  const [regYard, setRegYard] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  async function handleAdopterLogin(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const res = await apiFetch('/api/auth/login-adopter', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email }),
      });
      const data = await readJsonSafe<AuthState & { token?: string; error?: string }>(res);
      if (!res.ok || !data) throw new Error(data?.error || 'Sign-in failed');
      if (data.token) setSessionToken(data.token);
      onAuthenticated({ role: data.role, adopter: data.adopter });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleQuickAdopter(adopterId: number) {
    setSubmitting(true);
    setError(null);
    try {
      const res = await apiFetch('/api/auth/login-adopter', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ adopter_id: adopterId }),
      });
      const data = await readJsonSafe<AuthState & { token?: string; error?: string }>(res);
      if (!res.ok || !data) throw new Error(data?.error || 'Sign-in failed');
      if (data.token) setSessionToken(data.token);
      onAuthenticated({ role: data.role, adopter: data.adopter });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleRegister(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const res = await apiFetch('/api/auth/register-adopter', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: regName,
          phone: regPhone,
          email: regEmail,
          address: regAddress,
          housing_type: regHousing,
          has_yard: regYard,
        }),
      });
      const data = await readJsonSafe<AuthState & { token?: string; error?: string }>(res);
      if (!res.ok || !data) throw new Error(data?.error || 'Registration failed');
      if (data.token) setSessionToken(data.token);
      setRegName('');
      setRegPhone('');
      setRegEmail('');
      setRegAddress('');
      setRegHousing('apartment');
      setRegYard(false);
      onAuthenticated({ role: data.role, adopter: data.adopter });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Registration failed');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleStaffLogin(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const res = await apiFetch('/api/auth/login-staff', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ staffCode, staffName }),
      });
      const data = await readJsonSafe<AuthState & { token?: string; error?: string }>(res);
      if (!res.ok || !data) throw new Error(data?.error || 'Staff sign-in failed');
      if (data.token) setSessionToken(data.token);
      onAuthenticated({ role: data.role, staffName: data.staffName });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Staff sign-in failed');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/50 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-lg rounded-xl border border-slate-200 bg-white p-6 shadow-xl">
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-4">
          <div>
            <h2 id="auth-modal-title" className="text-lg font-semibold text-slate-900">
              Account Sign In
            </h2>
            <p className="mt-1 text-sm text-slate-500">
              Sign in as an adopter to apply and track statuses, or as staff to review applications.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-700 transition-colors"
            aria-label="Close sign-in dialog"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mt-4 flex items-center gap-1 rounded-lg bg-slate-100 p-1">
          <button
            type="button"
            onClick={() => {
              setTab('adopter');
              setError(null);
            }}
            className={`flex-1 whitespace-nowrap rounded-md px-3 py-2 text-xs font-medium transition-colors ${
              tab === 'adopter'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Adopter Sign In
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('register');
              setError(null);
            }}
            className={`flex-1 whitespace-nowrap rounded-md px-3 py-2 text-xs font-medium transition-colors ${
              tab === 'register'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            New Adopter
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('staff');
              setError(null);
            }}
            className={`flex-1 whitespace-nowrap rounded-md px-3 py-2 text-xs font-medium transition-colors ${
              tab === 'staff'
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Staff Access
          </button>
        </div>

        {error && (
          <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm text-red-700">
            {error}
          </div>
        )}

        {tab === 'adopter' && (
          <form onSubmit={handleAdopterLogin} className="mt-5 space-y-4">
            <div>
              <label htmlFor="adopter-email" className="block text-sm font-medium text-slate-700">
                Registered Email
              </label>
              <input
                id="adopter-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="adopter001@example.invalid"
                className="mt-1.5 w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/20"
              />
            </div>

            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <p className="text-xs font-medium text-slate-600">
                Quick test accounts from seeded adopter records:
              </p>
              <div className="mt-2 flex flex-wrap gap-2">
                {[1, 2, 41].map((id) => (
                  <button
                    key={id}
                    type="button"
                    disabled={submitting}
                    onClick={() => handleQuickAdopter(id)}
                    className="rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:border-teal-600 hover:text-teal-700 transition-colors whitespace-nowrap"
                  >
                    Adopter #{String(id).padStart(3, '0')}
                  </button>
                ))}
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full rounded-lg bg-teal-700 px-4 py-2.5 text-sm font-medium text-white hover:bg-teal-800 disabled:opacity-50 transition-colors"
            >
              {submitting ? 'Signing in...' : 'Sign In as Adopter'}
            </button>
          </form>
        )}

        {tab === 'register' && (
          <form onSubmit={handleRegister} className="mt-5 space-y-3.5">
            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-medium text-slate-700">Full Name</label>
                <input
                  type="text"
                  required
                  value={regName}
                  onChange={(e) => setRegName(e.target.value)}
                  placeholder="Lin Mei-Hua"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-teal-600 focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-700">Phone</label>
                <input
                  type="text"
                  required
                  value={regPhone}
                  onChange={(e) => setRegPhone(e.target.value)}
                  placeholder="0912-345-678"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-teal-600 focus:outline-none"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">Email Address</label>
              <input
                type="email"
                required
                value={regEmail}
                onChange={(e) => setRegEmail(e.target.value)}
                placeholder="meihua@example.com"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-teal-600 focus:outline-none"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-700">Residential Address</label>
              <input
                type="text"
                required
                value={regAddress}
                onChange={(e) => setRegAddress(e.target.value)}
                placeholder="No. 100, Section 2, Ren'ai Rd, Taipei"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm focus:border-teal-600 focus:outline-none"
              />
            </div>

            <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 items-center">
              <div>
                <label className="block text-xs font-medium text-slate-700">Housing Type</label>
                <select
                  value={regHousing}
                  onChange={(e) => setRegHousing(e.target.value as 'house' | 'apartment' | 'other')}
                  className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-teal-600 focus:outline-none"
                >
                  <option value="apartment">Apartment</option>
                  <option value="house">House</option>
                  <option value="other">Other</option>
                </select>
              </div>
              <label className="mt-4 flex items-center gap-2 text-sm text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={regYard}
                  onChange={(e) => setRegYard(e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-teal-700 focus:ring-teal-600"
                />
                <span>Has fenced yard</span>
              </label>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full rounded-lg bg-teal-700 px-4 py-2.5 text-sm font-medium text-white hover:bg-teal-800 disabled:opacity-50 transition-colors"
            >
              {submitting ? 'Creating Account...' : 'Create Adopter Account'}
            </button>
          </form>
        )}

        {tab === 'staff' && (
          <form onSubmit={handleStaffLogin} className="mt-5 space-y-4">
            <div>
              <label htmlFor="staff-name" className="block text-sm font-medium text-slate-700">
                Staff Display Name
              </label>
              <input
                id="staff-name"
                type="text"
                required
                value={staffName}
                onChange={(e) => setStaffName(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="staff-code" className="block text-sm font-medium text-slate-700">
                Authorization Code
              </label>
              <input
                id="staff-code"
                type="password"
                required
                value={staffCode}
                onChange={(e) => setStaffCode(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm font-mono text-slate-900 focus:border-teal-600 focus:outline-none"
              />
              <p className="mt-1 text-xs text-slate-500">
                Demo staff authorization code: <code className="font-mono text-slate-700">STAFF-2026</code>
              </p>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-medium text-white hover:bg-slate-800 disabled:opacity-50 transition-colors"
            >
              {submitting ? 'Verifying...' : 'Sign In as Shelter Staff'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
