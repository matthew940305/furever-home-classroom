import { useEffect, useState, type FormEvent } from 'react';
import { Lock, CheckCircle2, XCircle, RotateCcw, Search } from 'lucide-react';
import type { Animal, AuthState, StaffApplication } from '../types';
import { apiFetch, readJsonSafe } from '../lib/api';
import { todayInTaipei } from '../lib/date';

interface StaffConsoleProps {
  auth: AuthState;
  refreshToken: number;
  onRequireStaffSignIn: () => void;
  onSelectAnimal: (animalId: number) => void;
  onDatabaseChanged: () => void;
}

interface StaffStatsResponse {
  summary: {
    shelter_count: number;
    animal_count: number;
    available_count: number;
    adopted_count: number;
    adopter_count: number;
    application_count: number;
    pending_count: number;
    approved_count: number;
    rejected_count: number;
    adoption_count: number;
    medical_record_count: number;
  };
  longestWaiting: Array<{
    animal_id: number;
    name: string;
    species: string;
    breed: string;
    intake_date: string;
    shelter_name: string;
    days_in_shelter: number;
  }>;
  noApplicationsCount: number;
}

interface StaffAdopterRow {
  adopter_id: number;
  name: string;
  phone: string;
  email: string;
  address: string;
  housing_type: string;
  has_yard: boolean;
  application_count: number;
}

export function StaffConsole({
  auth,
  refreshToken,
  onRequireStaffSignIn,
  onSelectAnimal,
  onDatabaseChanged,
}: StaffConsoleProps) {
  const [subTab, setSubTab] = useState<'queue' | 'animals' | 'adopters'>('queue');
  const [statusFilter, setStatusFilter] = useState<'pending' | 'approved' | 'rejected' | 'all'>('pending');
  const [applications, setApplications] = useState<StaffApplication[]>([]);
  const [selectedApp, setSelectedApp] = useState<StaffApplication | null>(null);
  const [stats, setStats] = useState<StaffStatsResponse | null>(null);
  const [adopters, setAdopters] = useState<StaffAdopterRow[]>([]);

  // Complete adoption form
  const [feeInput, setFeeInput] = useState('200.00');
  const [adoptionDateInput, setAdoptionDateInput] = useState(todayInTaipei);
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Staff animal search (includes adopted + available)
  const [animalSearch, setAnimalSearch] = useState('');
  const [animalStatusFilter, setAnimalStatusFilter] = useState<'all' | 'available' | 'adopted'>('all');
  const [staffAnimals, setStaffAnimals] = useState<Animal[]>([]);

  const [loadingQueue, setLoadingQueue] = useState(false);

  async function loadStaffData(preserveMessage = false) {
    if (auth.role !== 'staff') {
      setStats(null);
      setApplications([]);
      setSelectedApp(null);
      return;
    }
    setLoadingQueue(true);
    if (!preserveMessage) {
      setActionError(null);
    }
    try {
      const [statsRes, appsRes] = await Promise.all([
        apiFetch('/api/staff/stats'),
        apiFetch(`/api/staff/applications?status=${encodeURIComponent(statusFilter)}`),
      ]);
      const statsJson = await readJsonSafe<StaffStatsResponse & { error?: string }>(statsRes);
      const appsJson = await readJsonSafe<StaffApplication[] & { error?: string }>(appsRes);

      if (!statsRes.ok) {
        setActionError((statsJson as { error?: string } | null)?.error || 'Failed to load staff statistics.');
      } else if (statsJson) {
        setStats(statsJson);
      }

      if (!appsRes.ok) {
        setActionError((appsJson as { error?: string } | null)?.error || 'Failed to load application queue.');
        setApplications([]);
        setSelectedApp(null);
      } else {
        const list = Array.isArray(appsJson) ? appsJson : [];
        setApplications(list);
        setSelectedApp((prev) => {
          if (prev) {
            const match = list.find((a) => a.application_id === prev.application_id);
            if (match) return match;
          }
          return list[0] || null;
        });
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to load staff data.');
    } finally {
      setLoadingQueue(false);
    }
  }

  useEffect(() => {
    if (auth.role !== 'staff') {
      setActionError(null);
      setActionMsg(null);
    }
    loadStaffData(true);
  }, [auth.role, statusFilter, refreshToken]);

  useEffect(() => {
    if (auth.role !== 'staff' || subTab !== 'adopters') return;
    apiFetch('/api/staff/adopters')
      .then(async (res) => {
        const json = await readJsonSafe<StaffAdopterRow[] & { error?: string }>(res);
        if (!res.ok) throw new Error((json as { error?: string } | null)?.error || 'Failed to load adopters.');
        return Array.isArray(json) ? json : [];
      })
      .then(setAdopters)
      .catch((err) => {
        setActionError(err instanceof Error ? err.message : 'Failed to load adopters.');
      });
  }, [auth.role, subTab, refreshToken]);

  useEffect(() => {
    if (auth.role !== 'staff' || subTab !== 'animals') return;
    const params = new URLSearchParams({
      status: animalStatusFilter,
      page: '1',
      pageSize: '25',
      sort: 'longest_waiting',
    });
    if (animalSearch.trim()) params.set('q', animalSearch.trim());
    apiFetch(`/api/animals?${params.toString()}`)
      .then(async (res) => {
        const json = await readJsonSafe<{ items?: Animal[]; error?: string }>(res);
        if (!res.ok) throw new Error(json?.error || 'Failed to load animals.');
        return json?.items || [];
      })
      .then((items) => setStaffAnimals(items))
      .catch((err) => {
        setActionError(err instanceof Error ? err.message : 'Failed to load animals.');
      });
  }, [auth.role, subTab, animalSearch, animalStatusFilter, refreshToken]);

  if (auth.role !== 'staff') {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-10 text-center max-w-xl mx-auto mt-8">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-slate-100 text-slate-700">
          <Lock className="h-5 w-5" />
        </div>
        <h2 className="mt-4 text-lg font-semibold text-slate-900">
          Authorized Shelter Staff Access Required
        </h2>
        <p className="mt-1.5 text-sm text-slate-600">
          Adopter contact details, application approvals, adoption completion transactions, and
          internal medical notes are restricted to authorized shelter staff.
        </p>
        <button
          type="button"
          onClick={onRequireStaffSignIn}
          className="mt-5 rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-medium text-white hover:bg-slate-800 transition-colors"
        >
          Sign In as Shelter Staff
        </button>
      </div>
    );
  }

  async function handleDecision(applicationId: number, decision: 'approved' | 'rejected' | 'release') {
    setBusy(true);
    setActionError(null);
    setActionMsg(null);
    try {
      const res = await apiFetch(`/api/staff/applications/${applicationId}/decision`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision }),
      });
      const json = await readJsonSafe<{ error?: string }>(res);
      if (!res.ok) throw new Error(json?.error || 'Could not update application');
      setActionMsg(decision === 'release'
        ? `Approval canceled for application #${applicationId}. The reservation was released.`
        : `Application #${applicationId} marked as ${decision}.`);
      onDatabaseChanged();
      await loadStaffData(true);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Decision failed');
    } finally {
      setBusy(false);
    }
  }

  async function handleCompleteAdoption(e: FormEvent) {
    e.preventDefault();
    if (!selectedApp) return;
    setBusy(true);
    setActionError(null);
    setActionMsg(null);
    try {
      const parsedFee = feeInput.trim() === '' ? 0 : Number(feeInput);
      if (!Number.isFinite(parsedFee) || parsedFee < 0) {
        throw new Error('Adoption fee must be a non-negative number.');
      }
      const res = await apiFetch('/api/staff/adoptions/complete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          application_id: selectedApp.application_id,
          fee: parsedFee,
          adoption_date: adoptionDateInput,
        }),
      });
      const json = await readJsonSafe<{
        adoption_id: number;
        adoption_date: string;
        fee: number;
        animal_id: number;
        error?: string;
      }>(res);
      if (!res.ok || !json) throw new Error(json?.error || 'Adoption completion failed');
      setActionMsg(
        `Adoption #${json.adoption_id} recorded on ${json.adoption_date} (Fee NT$${Number(json.fee).toFixed(
          2
        )}). Animal #${json.animal_id} is now marked adopted.`
      );
      onDatabaseChanged();
      await loadStaffData(true);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Adoption completion failed');
    } finally {
      setBusy(false);
    }
  }

  async function handleResetSnapshot() {
    setBusy(true);
    setActionError(null);
    setActionMsg(null);
    try {
      const res = await apiFetch('/api/staff/reset-db', { method: 'POST' });
      const json = await readJsonSafe<{ counts?: Record<string, number>; error?: string }>(res);
      if (!res.ok) throw new Error(json?.error || 'Reset failed');
      const shelterCount = json?.counts?.shelter ?? 33;
      const animalCount = json?.counts?.animal ?? 8766;
      setActionMsg(
        `Database reset to the initial 6 CSV snapshots (${shelterCount} shelters, ${animalCount.toLocaleString()} animals).`
      );
      onDatabaseChanged();
      await loadStaffData(true);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Reset failed');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4 border-b border-slate-200 pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">Staff Operations Console</h1>
          <p className="mt-1 text-sm text-slate-600">
            Signed in as <span className="font-medium text-slate-900">{auth.staffName}</span> ·
            Review oldest pending applications first, record atomic adoptions, and log medical care.
          </p>
        </div>
        <button
          type="button"
          disabled={busy}
          onClick={handleResetSnapshot}
          className="inline-flex items-center gap-1.5 self-start rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          Reset Initial CSV Snapshot
        </button>
      </div>

      {/* 4-Column KPI Strip */}
      {stats && (
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <p className="text-xs text-slate-500">Available Animals</p>
            <p className="mt-1 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
              {stats.summary.available_count.toLocaleString()}
            </p>
            <p className="mt-1 text-xs text-slate-500 tabular-nums">
              {stats.summary.adopted_count.toLocaleString()} adopted
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <p className="text-xs text-slate-500">Pending Review Queue</p>
            <p className="mt-1 font-mono text-2xl font-semibold text-amber-700 tabular-nums">
              {stats.summary.pending_count.toLocaleString()}
            </p>
            <p className="mt-1 text-xs text-slate-500 tabular-nums">
              {stats.summary.approved_count.toLocaleString()} approved total
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <p className="text-xs text-slate-500">Completed Adoptions</p>
            <p className="mt-1 font-mono text-2xl font-semibold text-emerald-700 tabular-nums">
              {stats.summary.adoption_count.toLocaleString()}
            </p>
            <p className="mt-1 text-xs text-slate-500 tabular-nums">
              1:1 linked to approved apps
            </p>
          </div>
          <div className="rounded-xl border border-slate-200 bg-white p-4">
            <p className="text-xs text-slate-500">Zero-Application Animals</p>
            <p className="mt-1 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
              {stats.noApplicationsCount.toLocaleString()}
            </p>
            <p className="mt-1 text-xs text-slate-500 tabular-nums">
              {stats.summary.medical_record_count.toLocaleString()} medical records
            </p>
          </div>
        </div>
      )}

      {/* Sub-navigation tabs */}
      <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1 self-start w-fit">
        {[
          { id: 'queue', label: 'Application Queue' },
          { id: 'animals', label: 'Animals & Medical Care' },
          { id: 'adopters', label: 'Adopters Directory' },
        ].map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setSubTab(item.id as 'queue' | 'animals' | 'adopters')}
            className={`whitespace-nowrap rounded-md px-3.5 py-1.5 text-xs font-medium transition-colors ${
              subTab === item.id
                ? 'bg-white text-slate-900 shadow-sm'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {actionError && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {actionError}
        </div>
      )}
      {actionMsg && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          {actionMsg}
        </div>
      )}

      {/* QUEUE WORKSPACE */}
      {subTab === 'queue' && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-start">
          <div className="lg:col-span-7 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
                {(['pending', 'approved', 'rejected', 'all'] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setStatusFilter(st)}
                    className={`whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium capitalize transition-colors ${
                      statusFilter === st
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {st === 'pending' ? 'Pending (Oldest First)' : st}
                  </button>
                ))}
              </div>
              <span className="font-mono text-xs text-slate-500 tabular-nums">
                {applications.length} records
              </span>
            </div>

            <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                  <tr>
                    <th className="px-3.5 py-2.5 font-medium">ID</th>
                    <th className="px-3.5 py-2.5 font-medium">Apply Date</th>
                    <th className="px-3.5 py-2.5 font-medium">Adopter</th>
                    <th className="px-3.5 py-2.5 font-medium">Animal</th>
                    <th className="px-3.5 py-2.5 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {loadingQueue && applications.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                        Loading applications...
                      </td>
                    </tr>
                  ) : applications.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-8 text-center text-slate-500">
                        No applications match this status filter.
                      </td>
                    </tr>
                  ) : (
                    applications.map((app) => {
                      const active = selectedApp?.application_id === app.application_id;
                      return (
                        <tr
                          key={app.application_id}
                          onClick={() => {
                            setSelectedApp(app);
                            setActionError(null);
                            setActionMsg(null);
                          }}
                          className={`cursor-pointer transition-colors ${
                            active ? 'bg-teal-50/70' : 'hover:bg-slate-50'
                          }`}
                        >
                          <td className="px-3.5 py-2.5 font-mono text-slate-500 tabular-nums">
                            #{app.application_id}
                          </td>
                          <td className="px-3.5 py-2.5 font-mono text-slate-700 tabular-nums">
                            {app.apply_date}
                          </td>
                          <td className="px-3.5 py-2.5 font-medium text-slate-900">
                            {app.adopter_name}
                          </td>
                          <td className="px-3.5 py-2.5 text-slate-700">
                            {app.animal_name}
                            <span className="ml-1.5 text-slate-400">({app.species})</span>
                          </td>
                          <td className="px-3.5 py-2.5">
                            <span
                              className={`font-semibold capitalize ${
                                app.status === 'approved'
                                  ? 'text-emerald-700'
                                  : app.status === 'rejected'
                                  ? 'text-red-700'
                                  : 'text-amber-700'
                              }`}
                            >
                              {app.status}
                            </span>
                            {app.adoption_id ? (
                              <span className="ml-1.5 text-slate-500">· Completed</span>
                            ) : app.status !== 'rejected' && app.animal_status !== 'available' ? (
                              <span className="ml-1.5 text-amber-700">· Animal Adopted</span>
                            ) : app.status === 'pending' && app.has_other_approved_application ? (
                              <span className="ml-1.5 text-amber-700">· Reserved</span>
                            ) : null}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Application Inspector Panel */}
          <div className="lg:col-span-5 rounded-xl border border-slate-200 bg-white p-5 space-y-5">
            {!selectedApp ? (
              <p className="text-sm text-slate-500 py-8 text-center">
                Select an application from the queue to inspect contact details and take action.
              </p>
            ) : (
              <>
                <div className="flex items-start justify-between gap-3 border-b border-slate-200 pb-4">
                  <div>
                    <p className="font-mono text-xs text-slate-500 tabular-nums">
                      Application #{selectedApp.application_id} · Applied {selectedApp.apply_date}
                    </p>
                    <h3 className="mt-0.5 text-lg font-semibold text-slate-900">
                      {selectedApp.adopter_name}
                    </h3>
                  </div>
                  <span
                    className={`text-xs font-semibold uppercase tracking-wide ${
                      selectedApp.status === 'approved'
                        ? 'text-emerald-700'
                        : selectedApp.status === 'rejected'
                        ? 'text-red-700'
                        : 'text-amber-700'
                    }`}
                  >
                    {selectedApp.status}
                  </span>
                </div>

                {/* Adopter Contact Details */}
                <div className="space-y-1.5 text-sm">
                  <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                    Adopter Contact &amp; Housing
                  </h4>
                  <p className="text-slate-800 font-mono text-xs tabular-nums">
                    Phone: {selectedApp.adopter_phone} · Email: {selectedApp.adopter_email}
                  </p>
                  <p className="text-slate-700 text-xs">Address: {selectedApp.adopter_address}</p>
                  <p className="text-slate-700 text-xs capitalize">
                    Housing: {selectedApp.housing_type} ·{' '}
                    {selectedApp.has_yard ? 'Has yard' : 'No yard'}
                  </p>
                </div>

                {/* Animal Summary */}
                <div className="border-t border-slate-200 pt-4 space-y-1.5 text-sm">
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                      Requested Animal
                    </h4>
                    <button
                      type="button"
                      onClick={() => onSelectAnimal(selectedApp.animal_id)}
                      className="text-xs font-medium text-teal-700 hover:underline"
                    >
                      Open Animal &amp; Medical Record
                    </button>
                  </div>
                  <p className="font-medium text-slate-900">
                    {selectedApp.animal_name}{' '}
                    <span className="font-mono text-xs text-slate-500">
                      (#{selectedApp.animal_id})
                    </span>
                  </p>
                  <p className="text-xs text-slate-600">
                    {selectedApp.species} · {selectedApp.breed} · Status:{' '}
                    <span className="font-semibold capitalize">{selectedApp.animal_status}</span>
                  </p>
                  <p className="text-xs text-slate-600">
                    {selectedApp.shelter_name} · Listing Date:{' '}
                    <span className="font-mono">{selectedApp.intake_date ?? 'Not recorded'}</span>
                  </p>
                </div>

                {/* Review Actions */}
                {selectedApp.status === 'pending' && (
                  <div className="border-t border-slate-200 pt-4 space-y-2.5">
                    {selectedApp.animal_status !== 'available' ? (
                      <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                        This animal has already been adopted by another application (status: {selectedApp.animal_status}). This application cannot be approved.
                      </div>
                    ) : selectedApp.has_other_approved_application ? (
                      <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                        This animal is already reserved by another approved application. Only one approved application is allowed per animal.
                      </div>
                    ) : null}
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        disabled={
                          busy ||
                          selectedApp.animal_status !== 'available' ||
                          Boolean(selectedApp.has_other_approved_application)
                        }
                        onClick={() => handleDecision(selectedApp.application_id, 'approved')}
                        className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg bg-teal-700 px-3 py-2 text-xs font-medium text-white hover:bg-teal-800 disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        <CheckCircle2 className="h-4 w-4" />
                        Approve Application
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => handleDecision(selectedApp.application_id, 'rejected')}
                        className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg border border-red-300 bg-white px-3 py-2 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-50"
                      >
                        <XCircle className="h-4 w-4" />
                        Reject Application
                      </button>
                    </div>
                  </div>
                )}

                {/* Completion Transaction Form */}
                {selectedApp.adoption_id ? (
                  <div className="border-t border-slate-200 pt-4">
                    <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3.5 text-xs text-emerald-900 space-y-1">
                      <p className="font-semibold">
                        Adoption Completed (#{selectedApp.adoption_id})
                      </p>
                      <p className="font-mono tabular-nums">
                        Date: {selectedApp.adoption_date} · Fee: NT$
                        {(selectedApp.fee ?? 0).toFixed(2)}
                      </p>
                    </div>
                  </div>
                ) : selectedApp.status === 'approved' ? (
                  <form
                    onSubmit={handleCompleteAdoption}
                    className="border-t border-slate-200 pt-4 space-y-3"
                  >
                    <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-700">
                      Record Completed Adoption (Atomic Transaction)
                    </h4>
                    {selectedApp.animal_status !== 'available' ? (
                      <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                        This animal has already been adopted by another application (status: {selectedApp.animal_status}). This adoption transaction cannot be completed.
                      </div>
                    ) : (
                      <p className="text-xs text-slate-500">
                        Inserts into adoption and marks animal adopted in one transaction. Fails safely
                        with rollback if the animal is no longer available.
                      </p>
                    )}
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-medium text-slate-700">
                          Adoption Date
                        </label>
                        <input
                          type="date"
                          required
                          min={selectedApp.apply_date}
                          max={todayInTaipei()}
                          disabled={selectedApp.animal_status !== 'available'}
                          value={adoptionDateInput}
                          onChange={(e) => setAdoptionDateInput(e.target.value)}
                          className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs font-mono disabled:bg-slate-100 disabled:text-slate-400"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-700">
                          Fee (NT$)
                        </label>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          required
                          disabled={selectedApp.animal_status !== 'available'}
                          value={feeInput}
                          onChange={(e) => setFeeInput(e.target.value)}
                          className="mt-1 w-full rounded-md border border-slate-300 px-2.5 py-1.5 text-xs font-mono disabled:bg-slate-100 disabled:text-slate-400"
                        />
                      </div>
                    </div>
                    <button
                      type="submit"
                      disabled={busy || selectedApp.animal_status !== 'available'}
                      className="w-full rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      {selectedApp.animal_status !== 'available'
                        ? 'Animal Already Adopted — Cannot Complete'
                        : 'Complete Adoption Transaction'}
                    </button>
                    {selectedApp.animal_status === 'available' && (
                      <div className="border-t border-slate-200 pt-3">
                        <p className="text-xs text-slate-500">
                          If the adopter withdraws, cancel this approval to release the reservation.
                          The application will be marked as rejected.
                        </p>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleDecision(selectedApp.application_id, 'release')}
                          className="mt-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                        >
                          Cancel Approval and Release Reservation
                        </button>
                      </div>
                    )}
                  </form>
                ) : null}
              </>
            )}
          </div>
        </div>
      )}

      {/* ANIMALS & MEDICAL CARE WORKSPACE */}
      {subTab === 'animals' && (
        <div className="space-y-6">
          {stats && stats.longestWaiting.length > 0 && (
            <div className="rounded-xl border border-slate-200 bg-white p-5">
              <h3 className="text-sm font-semibold text-slate-900">
                Longest Waiting Available Animals (Top 5)
              </h3>
              <p className="mt-0.5 text-xs text-slate-500">
                Prioritize outreach and medical checkups for animals listed longest.
              </p>
              <div className="mt-3 overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 text-slate-500">
                    <tr>
                      <th className="py-2 pr-3 font-medium">ID</th>
                      <th className="py-2 pr-3 font-medium">Name</th>
                      <th className="py-2 pr-3 font-medium">Species / Breed</th>
                      <th className="py-2 pr-3 font-medium">Shelter</th>
                      <th className="py-2 pr-3 font-medium">Listing Date</th>
                      <th className="py-2 text-right font-medium">Days Waiting</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {stats.longestWaiting.map((item) => (
                      <tr key={item.animal_id} className="hover:bg-slate-50">
                        <td className="py-2 pr-3 font-mono text-slate-500 tabular-nums">
                          #{item.animal_id}
                        </td>
                        <td className="py-2 pr-3">
                          <button
                            type="button"
                            onClick={() => onSelectAnimal(item.animal_id)}
                            className="font-medium text-teal-700 hover:underline"
                          >
                            {item.name}
                          </button>
                        </td>
                        <td className="py-2 pr-3 text-slate-700">
                          {item.species} · {item.breed}
                        </td>
                        <td className="py-2 pr-3 text-slate-700">{item.shelter_name}</td>
                        <td className="py-2 pr-3 font-mono tabular-nums text-slate-700">
                          {item.intake_date}
                        </td>
                        <td className="py-2 text-right font-mono font-semibold tabular-nums text-slate-900">
                          {item.days_in_shelter.toLocaleString()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 self-start">
                {(['all', 'available', 'adopted'] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setAnimalStatusFilter(st)}
                    className={`whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium capitalize transition-colors ${
                      animalStatusFilter === st
                        ? 'bg-white text-slate-900 shadow-sm'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {st}
                  </button>
                ))}
              </div>
              <div className="relative flex-1 max-w-sm">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type="search"
                  value={animalSearch}
                  onChange={(e) => setAnimalSearch(e.target.value)}
                  placeholder="Search animal ID, code, or shelter..."
                  className="w-full rounded-lg border border-slate-300 py-1.5 pl-9 pr-3 text-xs focus:border-teal-600 focus:outline-none"
                />
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                  <tr>
                    <th className="px-3 py-2.5 font-medium">ID</th>
                    <th className="px-3 py-2.5 font-medium">Name</th>
                    <th className="px-3 py-2.5 font-medium">Species / Breed</th>
                    <th className="px-3 py-2.5 font-medium">Shelter</th>
                    <th className="px-3 py-2.5 font-medium">Listing Date</th>
                    <th className="px-3 py-2.5 font-medium">Status</th>
                    <th className="px-3 py-2.5 text-right font-medium">Medical</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {staffAnimals.map((an) => (
                    <tr key={an.animal_id} className="hover:bg-slate-50">
                      <td className="px-3 py-2.5 font-mono text-slate-500 tabular-nums">
                        #{an.animal_id}
                      </td>
                      <td className="px-3 py-2.5">
                        <button
                          type="button"
                          onClick={() => onSelectAnimal(an.animal_id)}
                          className="font-medium text-teal-700 hover:underline"
                        >
                          {an.name}
                        </button>
                      </td>
                      <td className="px-3 py-2.5 text-slate-700">
                        {an.species} · {an.breed}
                      </td>
                      <td className="px-3 py-2.5 text-slate-700">{an.shelter_name}</td>
                      <td className="px-3 py-2.5 font-mono tabular-nums text-slate-700">
                        {an.intake_date ?? 'NULL'}
                      </td>
                      <td className="px-3 py-2.5 capitalize font-medium text-slate-800">
                        {an.status}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono tabular-nums">
                        <button
                          type="button"
                          onClick={() => onSelectAnimal(an.animal_id)}
                          className="text-teal-700 hover:underline"
                        >
                          {an.medical_count ?? 0} entries
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ADOPTERS DIRECTORY */}
      {subTab === 'adopters' && (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
              <tr>
                <th className="px-3.5 py-2.5 font-medium">ID</th>
                <th className="px-3.5 py-2.5 font-medium">Name</th>
                <th className="px-3.5 py-2.5 font-medium">Email</th>
                <th className="px-3.5 py-2.5 font-medium">Phone</th>
                <th className="px-3.5 py-2.5 font-medium">Address</th>
                <th className="px-3.5 py-2.5 font-medium">Housing</th>
                <th className="px-3.5 py-2.5 text-right font-medium">Apps</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {adopters.map((ad) => (
                <tr key={ad.adopter_id} className="hover:bg-slate-50">
                  <td className="px-3.5 py-2.5 font-mono text-slate-500 tabular-nums">
                    #{ad.adopter_id}
                  </td>
                  <td className="px-3.5 py-2.5 font-medium text-slate-900">{ad.name}</td>
                  <td className="px-3.5 py-2.5 font-mono text-slate-600">{ad.email}</td>
                  <td className="px-3.5 py-2.5 font-mono text-slate-700 tabular-nums">
                    {ad.phone}
                  </td>
                  <td className="px-3.5 py-2.5 text-slate-600">{ad.address}</td>
                  <td className="px-3.5 py-2.5 capitalize text-slate-700">
                    {ad.housing_type} · {ad.has_yard ? 'Yard' : 'No Yard'}
                  </td>
                  <td className="px-3.5 py-2.5 text-right font-mono tabular-nums text-slate-900">
                    {ad.application_count}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
