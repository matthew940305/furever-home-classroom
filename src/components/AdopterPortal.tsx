import { useEffect, useState } from 'react';
import { Search, ChevronLeft, ChevronRight, Lock } from 'lucide-react';
import type { Animal, AuthState, FilterOptions, MyApplication } from '../types';
import { SpeciesGraphic } from './SpeciesGraphic';
import { apiFetch, readJsonSafe } from '../lib/api';

interface BrowsePetsProps {
  refreshToken: number;
  onSelectAnimal: (animalId: number) => void;
}

export function BrowsePetsView({ refreshToken, onSelectAnimal }: BrowsePetsProps) {
  const [filters, setFilters] = useState<FilterOptions>({
    shelters: [],
    species: [],
    breeds: [],
  });
  const [species, setSpecies] = useState('');
  const [shelterId, setShelterId] = useState('');
  const [breed, setBreed] = useState('');
  const [sex, setSex] = useState('');
  const [sort, setSort] = useState('newest_listing');
  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [page, setPage] = useState(1);

  const [animals, setAnimals] = useState<Animal[]>([]);
  const [total, setTotal] = useState(0);
  const [reservedCount, setReservedCount] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const params = new URLSearchParams();
    if (species) params.set('species', species);
    fetch(`/api/filters?${params.toString()}`)
      .then((res) => res.json())
      .then((data: FilterOptions) => setFilters(data))
      .catch(() => {});
  }, [species, refreshToken]);

  useEffect(() => {
    const timer = setTimeout(() => {
      setSearchQuery(searchInput.trim());
      setPage(1);
    }, 250);
    return () => clearTimeout(timer);
  }, [searchInput]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    const params = new URLSearchParams({
      status: 'available',
      page: String(page),
      pageSize: '24',
      sort,
    });
    if (shelterId) params.set('shelter_id', shelterId);
    if (species) params.set('species', species);
    if (breed) params.set('breed', breed);
    if (sex) params.set('sex', sex);
    if (searchQuery) params.set('q', searchQuery);

    fetch(`/api/animals?${params.toString()}`)
      .then(async (res) => {
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'Failed to load animals');
        return json;
      })
      .then((data) => {
        if (!active) return;
        setAnimals(data.items);
        setTotal(data.total);
        setReservedCount(Number(data.reservedCount) || 0);
        setTotalPages(data.totalPages);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Failed to load animals');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [shelterId, species, breed, sex, sort, searchQuery, page, refreshToken]);

  function resetAllFilters() {
    setSpecies('');
    setShelterId('');
    setBreed('');
    setSex('');
    setSearchInput('');
    setSearchQuery('');
    setSort('newest_listing');
    setPage(1);
  }

  return (
    <div className="space-y-6">
      {/* Header & Summary */}
      <div className="flex flex-col gap-4 border-b border-slate-200 pb-6 md:flex-row md:items-end md:justify-between">
        <div className="max-w-2xl">
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900 sm:text-3xl [text-wrap:balance]">
            Available Animals Across Public Shelters
          </h1>
          <p className="mt-1.5 text-sm text-slate-600">
            Browse real Taiwan Ministry of Agriculture shelter listings. Dates shown reflect each
            animal&apos;s official adoption listing date.
          </p>
        </div>
        <div className="flex items-center gap-6 text-sm">
          <div>
            <p className="text-xs text-slate-500">Available Matches</p>
            <p className="font-mono text-xl font-semibold text-slate-900 tabular-nums">
              {Math.max(0, total - reservedCount).toLocaleString()}
            </p>
            {reservedCount > 0 && (
              <p className="text-xs text-amber-700 tabular-nums">
                {reservedCount.toLocaleString()} reserved
              </p>
            )}
          </div>
          <div className="h-8 w-px bg-slate-200" />
          <div>
            <p className="text-xs text-slate-500">Public Shelters</p>
            <p className="font-mono text-xl font-semibold text-slate-900 tabular-nums">
              {filters.shelters.length || 33}
            </p>
          </div>
        </div>
      </div>

      {/* Filter Bar */}
      <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          {/* Species Segmented Buttons */}
          <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1 self-start">
            {['', 'Dog', 'Cat', 'Other'].map((sp) => (
              <button
                key={sp || 'all'}
                type="button"
                onClick={() => {
                  setSpecies(sp);
                  setBreed('');
                  setPage(1);
                }}
                className={`whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                  species === sp
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {sp || 'All Species'}
              </button>
            ))}
          </div>

          {/* Search Input */}
          <div className="relative flex-1 max-w-md">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="search"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search by animal ID, shelter code, breed, or shelter..."
              className="w-full rounded-lg border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/15"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <label htmlFor="filter-shelter" className="block text-xs font-medium text-slate-600">
              Shelter
            </label>
            <select
              id="filter-shelter"
              value={shelterId}
              onChange={(e) => {
                setShelterId(e.target.value);
                setPage(1);
              }}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
            >
              <option value="">All 33 Shelters</option>
              {filters.shelters.map((s) => (
                <option key={s.shelter_id} value={String(s.shelter_id)}>
                  {s.name} ({s.available_count})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="filter-breed" className="block text-xs font-medium text-slate-600">
              Breed
            </label>
            <select
              id="filter-breed"
              value={breed}
              onChange={(e) => {
                setBreed(e.target.value);
                setPage(1);
              }}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
            >
              <option value="">All Breeds</option>
              {filters.breeds.map((b) => (
                <option key={b.breed} value={b.breed}>
                  {b.breed} ({b.count})
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="filter-sex" className="block text-xs font-medium text-slate-600">
              Sex
            </label>
            <select
              id="filter-sex"
              value={sex}
              onChange={(e) => {
                setSex(e.target.value);
                setPage(1);
              }}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
            >
              <option value="">Any Sex</option>
              <option value="M">Male (M)</option>
              <option value="F">Female (F)</option>
              <option value="UNKNOWN">Not Recorded (NULL)</option>
            </select>
          </div>

          <div>
            <label htmlFor="filter-sort" className="block text-xs font-medium text-slate-600">
              Sort Order
            </label>
            <select
              id="filter-sort"
              value={sort}
              onChange={(e) => {
                setSort(e.target.value);
                setPage(1);
              }}
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-600 focus:outline-none"
            >
              <option value="newest_listing">Newest Listing Date</option>
              <option value="longest_waiting">Longest Waiting First</option>
              <option value="id_asc">Animal ID Ascending</option>
            </select>
          </div>
        </div>
      </div>

      {/* Results Grid */}
      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      )}

      {loading ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }).map((_, idx) => (
            <div
              key={idx}
              className="h-44 rounded-xl border border-slate-200 bg-white p-5 animate-pulse"
            >
              <div className="h-5 w-1/2 rounded bg-slate-100" />
              <div className="mt-3 h-4 w-2/3 rounded bg-slate-100" />
              <div className="mt-6 h-4 w-full rounded bg-slate-100" />
            </div>
          ))}
        </div>
      ) : animals.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-10 text-center">
          <p className="text-base font-semibold text-slate-900">No matching available animals</p>
          <p className="mt-1 text-sm text-slate-500">
            Try clearing one or more filters to browse all available shelter animals.
          </p>
          <button
            type="button"
            onClick={resetAllFilters}
            className="mt-4 rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            Reset Filters
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {animals.map((animal) => (
            <button
              key={animal.animal_id}
              type="button"
              onClick={() => onSelectAnimal(animal.animal_id)}
              className="group text-left rounded-xl border border-slate-200 bg-white p-5 hover:border-teal-600/60 hover:shadow-sm transition-all flex flex-col justify-between"
            >
              <div>
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <SpeciesGraphic species={animal.species} className="h-11 w-11 shrink-0" />
                    <div className="min-w-0">
                      <h3 className="truncate text-base font-semibold text-slate-900 group-hover:text-teal-800">
                        {animal.name}
                      </h3>
                      <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs text-slate-600">
                        <span>{animal.species}</span>
                        <span aria-hidden="true">·</span>
                        <span className="truncate max-w-[140px]">{animal.breed}</span>
                        <span aria-hidden="true">·</span>
                        <span>{animal.sex ?? 'Unknown Sex'}</span>
                      </div>
                    </div>
                  </div>
                  <div className="shrink-0 text-right">
                    <span className="font-mono text-xs text-slate-400 tabular-nums">
                      #{animal.animal_id}
                    </span>
                    {animal.is_reserved && (
                      <p className="mt-0.5 text-[11px] font-semibold uppercase tracking-wide text-amber-700">
                        Reserved
                      </p>
                    )}
                  </div>
                </div>

                <p className="mt-4 truncate text-sm text-slate-700">{animal.shelter_name}</p>
              </div>

              <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3 text-xs text-slate-500 tabular-nums">
                <span>Listing Date: {animal.intake_date ?? 'Not recorded'}</span>
                <span className="font-medium text-teal-700 group-hover:underline">
                  View Details
                </span>
              </div>
            </button>
          ))}
        </div>
      )}

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="flex flex-col items-center justify-between gap-3 border-t border-slate-200 pt-4 sm:flex-row">
          <p className="text-xs text-slate-600 tabular-nums">
            Page <span className="font-semibold text-slate-900">{page}</span> of{' '}
            <span className="font-semibold text-slate-900">{totalPages}</span> ({total.toLocaleString()} matching records)
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap"
            >
              <ChevronLeft className="h-4 w-4" />
              Previous
            </button>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 whitespace-nowrap"
            >
              Next
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

interface MyApplicationsProps {
  auth: AuthState;
  refreshToken: number;
  onRequireSignIn: () => void;
  onSelectAnimal: (animalId: number) => void;
}

export function MyApplicationsView({
  auth,
  refreshToken,
  onRequireSignIn,
  onSelectAnimal,
}: MyApplicationsProps) {
  const [applications, setApplications] = useState<MyApplication[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (auth.role !== 'adopter') {
      setApplications([]);
      setError(null);
      setLoading(false);
      return;
    }
    let active = true;
    setLoading(true);
    setError(null);
    apiFetch('/api/my-applications')
      .then(async (res) => {
        const json = await readJsonSafe<MyApplication[] & { error?: string }>(res);
        if (!res.ok) throw new Error((json as { error?: string } | null)?.error || 'Failed to load your applications');
        return Array.isArray(json) ? json : [];
      })
      .then((rows) => {
        if (active) setApplications(rows);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Failed to load');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [auth.role, auth.adopter?.adopter_id, refreshToken]);

  if (auth.role !== 'adopter') {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-10 text-center max-w-xl mx-auto mt-8">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-slate-100 text-slate-600">
          <Lock className="h-5 w-5" />
        </div>
        <h2 className="mt-4 text-lg font-semibold text-slate-900">Adopter Sign-In Required</h2>
        <p className="mt-1.5 text-sm text-slate-600">
          For privacy, each adopter can only view their own submitted applications and adoption
          completion dates.
        </p>
        <button
          type="button"
          onClick={onRequireSignIn}
          className="mt-5 rounded-lg bg-teal-700 px-5 py-2.5 text-sm font-medium text-white hover:bg-teal-800 transition-colors"
        >
          Sign In as Adopter
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-2 border-b border-slate-200 pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold text-slate-900">My Adoption Applications</h1>
          <p className="mt-1 text-sm text-slate-600">
            Signed in as <span className="font-medium text-slate-900">{auth.adopter?.name}</span>{' '}
            · {auth.adopter?.email} · Housing: {auth.adopter?.housing_type} (
            {auth.adopter?.has_yard ? 'With Yard' : 'No Yard'})
          </p>
        </div>
        <p className="font-mono text-xs text-slate-500 tabular-nums">
          Adopter ID #{auth.adopter?.adopter_id}
        </p>
      </div>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      )}

      {loading ? (
        <div className="h-48 rounded-xl border border-slate-200 bg-white animate-pulse" />
      ) : applications.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white p-10 text-center">
          <p className="text-base font-semibold text-slate-900">No applications submitted yet</p>
          <p className="mt-1 text-sm text-slate-500">
            Browse available shelter animals and click &ldquo;Submit Application&rdquo; to apply.
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs text-slate-600">
              <tr>
                <th className="px-4 py-3 font-medium">App ID</th>
                <th className="px-4 py-3 font-medium">Animal</th>
                <th className="px-4 py-3 font-medium">Shelter</th>
                <th className="px-4 py-3 font-medium">Apply Date</th>
                <th className="px-4 py-3 font-medium">Status</th>
                <th className="px-4 py-3 font-medium">Completion Date</th>
                <th className="px-4 py-3 text-right font-medium">Fee (NT$)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {applications.map((app) => (
                <tr key={app.application_id} className="hover:bg-slate-50">
                  <td className="px-4 py-3 font-mono text-xs text-slate-500 tabular-nums">
                    #{app.application_id}
                  </td>
                  <td className="px-4 py-3">
                    <button
                      type="button"
                      onClick={() => onSelectAnimal(app.animal_id)}
                      className="text-left font-medium text-teal-700 hover:underline"
                    >
                      {app.animal_name}
                    </button>
                    <p className="text-xs text-slate-500">
                      {app.species} · {app.breed}
                    </p>
                  </td>
                  <td className="px-4 py-3 text-slate-700">{app.shelter_name}</td>
                  <td className="px-4 py-3 font-mono text-xs text-slate-700 tabular-nums">
                    {app.apply_date}
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`text-xs font-semibold capitalize ${
                        app.status === 'approved'
                          ? 'text-emerald-700'
                          : app.status === 'rejected'
                          ? 'text-red-700'
                          : 'text-amber-700'
                      }`}
                    >
                      {app.status}
                    </span>
                    {!app.adoption_id &&
                      app.status !== 'rejected' &&
                      app.animal_status === 'adopted' && (
                        <p className="mt-0.5 text-xs text-amber-700">
                          Adopted by another application
                        </p>
                      )}
                  </td>
                  <td className="px-4 py-3 font-mono text-xs text-slate-800 tabular-nums">
                    {app.adoption_date ?? '—'}
                  </td>
                  <td className="px-4 py-3 text-right font-mono text-xs text-slate-800 tabular-nums">
                    {app.fee != null ? Number(app.fee).toFixed(2) : '—'}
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
