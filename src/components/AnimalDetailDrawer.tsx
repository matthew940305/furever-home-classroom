import { useEffect, useState, type FormEvent } from 'react';
import { X, MapPin, Phone, Calendar, ShieldAlert, CheckCircle2 } from 'lucide-react';
import type { Animal, AuthState, MedicalRecord } from '../types';
import { SpeciesGraphic } from './SpeciesGraphic';
import { apiFetch, readJsonSafe } from '../lib/api';

interface AnimalDetailDrawerProps {
  animalId: number | null;
  auth: AuthState;
  onClose: () => void;
  onRequireSignIn: () => void;
  onApplicationCreated: () => void;
  onMedicalAdded: () => void;
}

interface AnimalDetailResponse {
  animal: Animal;
  medicalRecords: MedicalRecord[];
  includesInternalMedicalNotes: boolean;
  myApplications: Array<{
    application_id: number;
    apply_date: string;
    status: string;
    adoption_date: string | null;
  }>;
  hasApprovedApplication?: boolean;
}

export function AnimalDetailDrawer({
  animalId,
  auth,
  onClose,
  onRequireSignIn,
  onApplicationCreated,
  onMedicalAdded,
}: AnimalDetailDrawerProps) {
  const [data, setData] = useState<AnimalDetailResponse | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [applyStatus, setApplyStatus] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Staff medical form
  const [recordType, setRecordType] = useState('checkup');
  const [visitDate, setVisitDate] = useState(new Date().toISOString().slice(0, 10));
  const [diagnosis, setDiagnosis] = useState('');
  const [treatment, setTreatment] = useState('');
  const [cost, setCost] = useState('0.00');
  const [medError, setMedError] = useState<string | null>(null);
  const [medSuccess, setMedSuccess] = useState<string | null>(null);

  async function loadDetails(id: number) {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch(`/api/animals/${id}`);
      const json = await readJsonSafe<AnimalDetailResponse & { error?: string }>(res);
      if (!res.ok || !json) throw new Error(json?.error || 'Failed to load animal details');
      setData(json);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load details');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    setApplyStatus(null);
    setError(null);
    setMedError(null);
    setMedSuccess(null);
    if (animalId !== null) {
      setData((prev) => (prev?.animal.animal_id === animalId ? prev : null));
      loadDetails(animalId);
    } else {
      setData(null);
    }
  }, [animalId, auth.role, auth.adopter?.adopter_id]);

  if (animalId === null) return null;

  async function handleApply() {
    if (!data) return;
    if (auth.role !== 'adopter') {
      onRequireSignIn();
      return;
    }
    setSubmitting(true);
    setError(null);
    setApplyStatus(null);
    try {
      const res = await apiFetch('/api/applications', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ animal_id: data.animal.animal_id }),
      });
      const json = await readJsonSafe<{ application_id: number; apply_date: string; error?: string }>(res);
      if (!res.ok || !json) throw new Error(json?.error || 'Could not submit application');
      setApplyStatus(`Application #${json.application_id} submitted on ${json.apply_date}.`);
      await loadDetails(data.animal.animal_id);
      onApplicationCreated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not submit application');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleAddMedical(e: FormEvent) {
    e.preventDefault();
    if (!data) return;
    setSubmitting(true);
    setMedError(null);
    setMedSuccess(null);
    try {
      const parsedCost = cost.trim() === '' ? 0 : Number(cost);
      if (!Number.isFinite(parsedCost) || parsedCost < 0) {
        throw new Error('Cost must be a non-negative number.');
      }
      const res = await apiFetch('/api/staff/medical-records', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          animal_id: data.animal.animal_id,
          record_type: recordType,
          visit_date: visitDate,
          diagnosis,
          treatment,
          cost: parsedCost,
        }),
      });
      const json = await readJsonSafe<{ record_no: number; error?: string }>(res);
      if (!res.ok || !json) throw new Error(json?.error || 'Failed to add medical record');
      setDiagnosis('');
      setTreatment('');
      setCost('0.00');
      setMedSuccess(`Added record #${json.record_no} for ${data.animal.name}.`);
      await loadDetails(data.animal.animal_id);
      onMedicalAdded();
    } catch (err) {
      setMedError(err instanceof Error ? err.message : 'Failed to add medical record');
    } finally {
      setSubmitting(false);
    }
  }

  const animal = data?.animal;
  const hasActiveApp = data?.myApplications.some(
    (app) => app.status === 'pending' || app.status === 'approved'
  );
  const reservedByOther = Boolean(data?.hasApprovedApplication && !hasActiveApp);

  return (
    <div
      className="fixed inset-0 z-40 flex justify-end bg-slate-950/40"
      role="dialog"
      aria-modal="true"
      aria-label="Animal details"
    >
      <div className="h-full w-full max-w-2xl overflow-y-auto bg-white shadow-2xl border-l border-slate-200">
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-slate-200 bg-white px-6 py-4">
          <div className="min-w-0">
            <p className="text-xs font-mono text-slate-500">
              Animal ID #{animalId}
            </p>
            <h2 className="truncate text-lg font-semibold text-slate-900">
              {animal ? animal.name : 'Loading Animal Record...'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-700 transition-colors"
            aria-label="Close animal details"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="p-6 space-y-6">
          {loading && !data && (
            <div className="space-y-4">
              <div className="h-24 rounded-lg bg-slate-100 animate-pulse" />
              <div className="h-40 rounded-lg bg-slate-100 animate-pulse" />
            </div>
          )}

          {error && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
              {error}
            </div>
          )}

          {applyStatus && (
            <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>{applyStatus}</span>
            </div>
          )}

          {animal && (
            <>
              <div className="flex items-start gap-4 border-b border-slate-200 pb-6">
                <SpeciesGraphic species={animal.species} className="h-16 w-16 shrink-0" />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-xl font-semibold text-slate-900">{animal.name}</h3>
                    <span
                      className={`text-xs font-semibold uppercase tracking-wide ${
                        animal.status !== 'available'
                          ? 'text-slate-500'
                          : data.hasApprovedApplication
                          ? 'text-amber-700'
                          : 'text-emerald-700'
                      }`}
                    >
                      {animal.status !== 'available'
                        ? 'Adopted'
                        : data.hasApprovedApplication
                        ? 'Reserved (Pending Completion)'
                        : 'Available for Adoption'}
                    </span>
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-slate-600">
                    <span>{animal.species}</span>
                    <span aria-hidden="true">·</span>
                    <span>{animal.breed}</span>
                    <span aria-hidden="true">·</span>
                    <span>Sex: {animal.sex === 'M' ? 'Male' : animal.sex === 'F' ? 'Female' : 'Not recorded'}</span>
                  </div>
                </div>
              </div>

              {/* Key Attributes Grid */}
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 border-b border-slate-200 pb-6">
                <div>
                  <p className="text-xs text-slate-500">Listing Date (Intake)</p>
                  <p className="mt-1 flex items-center gap-1.5 font-mono text-sm font-medium text-slate-900 tabular-nums">
                    <Calendar className="h-3.5 w-3.5 text-slate-400" />
                    {animal.intake_date ?? 'Not recorded'}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-slate-500">Birth Date</p>
                  <p className="mt-1 font-mono text-sm font-medium text-slate-900 tabular-nums">
                    {animal.birth_date ?? 'Not recorded'}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-slate-500">Days Since Listing</p>
                  <p className="mt-1 font-mono text-sm font-medium text-slate-900 tabular-nums">
                    {animal.days_in_shelter !== null ? `${animal.days_in_shelter.toLocaleString()} days` : '—'}
                  </p>
                </div>
              </div>

              {/* Shelter Info */}
              <div className="border-b border-slate-200 pb-6">
                <h4 className="text-sm font-semibold text-slate-900">Housing Shelter</h4>
                <p className="mt-1.5 text-sm font-medium text-slate-800">{animal.shelter_name}</p>
                <div className="mt-1.5 space-y-1 text-sm text-slate-600">
                  <p className="flex items-start gap-2">
                    <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-slate-400" />
                    <span>{animal.shelter_address}</span>
                  </p>
                  <p className="flex items-center gap-2 font-mono text-xs tabular-nums">
                    <Phone className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                    <span>{animal.shelter_phone}</span>
                  </p>
                </div>
              </div>

              {/* Adoption Application Action */}
              {auth.role !== 'staff' && (
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div>
                      <h4 className="text-sm font-semibold text-slate-900">
                        Interested in adopting {animal.name}?
                      </h4>
                      <p className="mt-0.5 text-xs text-slate-600">
                        {animal.status !== 'available'
                          ? 'This animal has already completed adoption.'
                          : auth.role === 'adopter'
                          ? hasActiveApp
                            ? 'You already have an active application for this animal.'
                            : reservedByOther
                            ? 'This animal already has an approved application and is currently reserved.'
                            : `Applying as ${auth.adopter?.name} (${auth.adopter?.email}).`
                          : reservedByOther
                          ? 'This animal already has an approved application and is currently reserved.'
                          : 'Sign in as an adopter to submit an adoption application.'}
                      </p>
                    </div>
                    {animal.status === 'available' && (
                      <button
                        type="button"
                        disabled={submitting || Boolean(hasActiveApp) || reservedByOther}
                        onClick={handleApply}
                        className="shrink-0 whitespace-nowrap rounded-lg bg-teal-700 px-4 py-2 text-sm font-medium text-white hover:bg-teal-800 disabled:bg-slate-300 disabled:text-slate-600 transition-colors"
                      >
                        {reservedByOther
                          ? 'Reserved'
                          : auth.role !== 'adopter'
                          ? 'Sign In to Apply'
                          : hasActiveApp
                          ? 'Application Active'
                          : submitting
                          ? 'Submitting...'
                          : 'Submit Application'}
                      </button>
                    )}
                  </div>

                  {data.myApplications.length > 0 && (
                    <div className="mt-3 border-t border-slate-200 pt-3">
                      <p className="text-xs font-medium text-slate-700">Your Application History for This Animal</p>
                      <ul className="mt-1.5 space-y-1">
                        {data.myApplications.map((app) => (
                          <li
                            key={app.application_id}
                            className="flex items-center justify-between text-xs text-slate-600 tabular-nums"
                          >
                            <span>
                              Application #{app.application_id} · Applied {app.apply_date}
                            </span>
                            <span className="font-semibold capitalize text-slate-800">
                              {app.status}
                              {app.adoption_date ? (
                                ` (Completed ${app.adoption_date})`
                              ) : animal.status !== 'available' && app.status !== 'rejected' ? (
                                <span className="ml-1 font-normal text-amber-700">
                                  · Adopted by another application
                                </span>
                              ) : null}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}

              {/* Medical Records Section */}
              <div>
                <div className="flex items-center justify-between gap-2">
                  <h4 className="text-sm font-semibold text-slate-900">
                    Medical &amp; Vaccination Records ({data.medicalRecords.length})
                  </h4>
                  {!data.includesInternalMedicalNotes && (
                    <span className="flex items-center gap-1 text-xs text-slate-500">
                      <ShieldAlert className="h-3.5 w-3.5" />
                      Internal notes restricted to staff
                    </span>
                  )}
                </div>

                {data.medicalRecords.length === 0 ? (
                  <p className="mt-2 rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-sm text-slate-500">
                    No medical or vaccination entries recorded for this animal yet.
                  </p>
                ) : (
                  <div className="mt-3 overflow-x-auto rounded-lg border border-slate-200">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                        <tr>
                          <th className="px-3 py-2 font-medium">#</th>
                          <th className="px-3 py-2 font-medium">Type</th>
                          <th className="px-3 py-2 font-medium">Visit Date</th>
                          {data.includesInternalMedicalNotes && (
                            <>
                              <th className="px-3 py-2 font-medium">Diagnosis</th>
                              <th className="px-3 py-2 font-medium">Treatment</th>
                              <th className="px-3 py-2 text-right font-medium">Cost (NT$)</th>
                            </>
                          )}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200">
                        {data.medicalRecords.map((rec) => (
                          <tr key={rec.record_no} className="hover:bg-slate-50">
                            <td className="px-3 py-2 font-mono tabular-nums text-slate-500">
                              {rec.record_no}
                            </td>
                            <td className="px-3 py-2 capitalize font-medium text-slate-900">
                              {rec.record_type}
                            </td>
                            <td className="px-3 py-2 font-mono tabular-nums text-slate-700">
                              {rec.visit_date}
                            </td>
                            {data.includesInternalMedicalNotes && (
                              <>
                                <td className="px-3 py-2 text-slate-700">{rec.diagnosis}</td>
                                <td className="px-3 py-2 text-slate-700">{rec.treatment}</td>
                                <td className="px-3 py-2 text-right font-mono tabular-nums text-slate-900">
                                  {(rec.cost ?? 0).toFixed(2)}
                                </td>
                              </>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {auth.role === 'staff' && (
                  <form
                    onSubmit={handleAddMedical}
                    className="mt-4 rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-3"
                  >
                    <h5 className="text-xs font-semibold uppercase tracking-wide text-slate-700">
                      Add Dated Medical Record (Staff Only)
                    </h5>
                    {medError && (
                      <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded px-3 py-2">
                        {medError}
                      </p>
                    )}
                    {medSuccess && (
                      <p className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded px-3 py-2">
                        {medSuccess}
                      </p>
                    )}
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                      <div>
                        <label className="block text-xs font-medium text-slate-700">Record Type</label>
                        <select
                          value={recordType}
                          onChange={(e) => setRecordType(e.target.value)}
                          className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                        >
                          <option value="checkup">Checkup</option>
                          <option value="vaccination">Vaccination</option>
                          <option value="treatment">Treatment</option>
                          <option value="surgery">Surgery</option>
                        </select>
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-700">Visit Date</label>
                        <input
                          type="date"
                          required
                          value={visitDate}
                          onChange={(e) => setVisitDate(e.target.value)}
                          className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-700">Cost (NT$)</label>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          required
                          value={cost}
                          onChange={(e) => setCost(e.target.value)}
                          className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-mono"
                        />
                      </div>
                    </div>
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label className="block text-xs font-medium text-slate-700">Diagnosis</label>
                        <input
                          type="text"
                          required
                          value={diagnosis}
                          onChange={(e) => setDiagnosis(e.target.value)}
                          placeholder="Annual rabies booster"
                          className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-700">Treatment</label>
                        <input
                          type="text"
                          required
                          value={treatment}
                          onChange={(e) => setTreatment(e.target.value)}
                          placeholder="1ml subcutaneous dose"
                          className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                        />
                      </div>
                    </div>
                    <button
                      type="submit"
                      disabled={submitting}
                      className="rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800 disabled:opacity-50"
                    >
                      Save Medical Entry
                    </button>
                  </form>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
