import { useEffect, useRef, useState } from 'react';
import { Play, Copy, Lock } from 'lucide-react';
import type { AuthState } from '../types';
import { apiFetch } from '../lib/api';

interface DatabaseExplorerProps {
  auth: AuthState;
  refreshToken: number;
}

interface OverviewData {
  dialect?: 'MySQL' | 'SQLite';
  counts: {
    shelter: number;
    animal: number;
    adopter: number;
    application: number;
    adoption: number;
    medical_record: number;
  };
  integrity: {
    animal_null_sex: number;
    animal_null_birth_date: number;
    animal_null_intake_date: number;
    animal_adopted_count: number;
    animal_available_count: number;
    adopters_with_yard: number;
    adopters_without_yard: number;
  };
  foreignKeyViolations: number;
}

interface QueryResult {
  id: string;
  title: string;
  sql: string;
  totalCount: number;
  showingNote?: string | null;
  restrictedNotice?: string | null;
  rows: Array<Record<string, unknown>>;
}

interface CustomQueryResult {
  columns: string[];
  rows: Array<Record<string, unknown>>;
  rowCount: number;
  truncated: boolean;
  maxRows: number;
  durationMs: number;
  note?: string | null;
}

const SCHEMA_ROWS = [
  {
    table: 'shelter',
    pk: 'shelter_id',
    fk: '—',
    columns: 'shelter_id, name, address, phone',
    constraints: 'NOT NULL (name, address, phone)',
    nf: 'BCNF',
    reason: '33 distinct MOA public shelters',
  },
  {
    table: 'animal',
    pk: 'animal_id',
    fk: 'shelter_id → shelter',
    columns: 'animal_id, name, species, breed, sex, birth_date, intake_date, status, shelter_id',
    constraints: "sex IN ('M','F') OR NULL; status IN ('available','adopted')",
    nf: 'BCNF',
    reason: 'breed ↛ species (Mixed/Unknown across species)',
  },
  {
    table: 'adopter',
    pk: 'adopter_id',
    fk: '—',
    columns: 'adopter_id, name, phone, email, address, housing_type, has_yard',
    constraints: 'email UNIQUE NOT NULL; has_yard BOOLEAN (0/1)',
    nf: 'BCNF',
    reason: 'adopter_id & email are both candidate keys',
  },
  {
    table: 'application',
    pk: 'application_id',
    fk: 'adopter_id → adopter, animal_id → animal',
    columns: 'application_id, apply_date, status, adopter_id, animal_id',
    constraints: "status IN ('pending','approved','rejected')",
    nf: 'BCNF',
    reason: 'Same adopter may apply multiple times',
  },
  {
    table: 'adoption',
    pk: 'adoption_id',
    fk: 'application_id → application (UNIQUE)',
    columns: 'adoption_id, adoption_date, fee, application_id',
    constraints: 'application_id UNIQUE; fee >= 0',
    nf: 'BCNF',
    reason: '1:1 total participation on adoption side',
  },
  {
    table: 'medical_record',
    pk: '(animal_id, record_no)',
    fk: 'animal_id → animal (identifying)',
    columns: 'animal_id, record_no, record_type, visit_date, diagnosis, treatment, cost',
    constraints: 'Weak entity composite PK; cost >= 0',
    nf: 'BCNF',
    reason: 'record_no unique only within each animal',
  },
];

const QUERY_TABS = [
  { id: 'q1', label: 'Query 1: available_animals View' },
  { id: 'q2', label: 'Query 2: Longest Waiting (Top 5)' },
  { id: 'q3', label: 'Query 3: Zero Applications' },
  { id: 'q4', label: 'Query 4: Pending Queue' },
  { id: 'q5', label: 'Query 5: Adopter History' },
];

const SAMPLE_CUSTOM_QUERIES = [
  {
    label: 'Animals by Species & Status',
    staffOnly: false,
    sql: `SELECT species, status, COUNT(*) AS total\nFROM animal\nGROUP BY species, status\nORDER BY species, status;`,
  },
  {
    label: 'Top 10 Shelters (Available Count)',
    staffOnly: false,
    sql: `SELECT s.shelter_id, s.name, COUNT(a.animal_id) AS available_count\nFROM shelter s\nJOIN animal a ON s.shelter_id = a.shelter_id\nWHERE a.status = 'available'\nGROUP BY s.shelter_id, s.name\nORDER BY available_count DESC\nLIMIT 10;`,
  },
  {
    label: 'Top Breeds in Shelters',
    staffOnly: false,
    sql: `SELECT species, breed, COUNT(*) AS count\nFROM animal\nWHERE status = 'available'\nGROUP BY species, breed\nORDER BY count DESC\nLIMIT 15;`,
  },
  {
    label: 'Adoption Fee Summary (Staff)',
    staffOnly: true,
    sql: `SELECT COUNT(*) AS completed_adoptions,\n       ROUND(SUM(fee), 2) AS total_fees_ntd,\n       ROUND(AVG(fee), 2) AS avg_fee_ntd\nFROM adoption;`,
  },
];

export function DatabaseExplorer({ auth, refreshToken }: DatabaseExplorerProps) {
  const [overview, setOverview] = useState<OverviewData | null>(null);
  const [activeQuery, setActiveQuery] = useState('q1');
  const [adopterIdParam, setAdopterIdParam] = useState('1');
  const [queryResult, setQueryResult] = useState<QueryResult | null>(null);
  const [loadingQuery, setLoadingQuery] = useState(false);

  // Custom SQL Runner state
  const [customSql, setCustomSql] = useState(SAMPLE_CUSTOM_QUERIES[0].sql);
  const [customResult, setCustomResult] = useState<CustomQueryResult | null>(null);
  const [customError, setCustomError] = useState<string | null>(null);
  const [runningCustom, setRunningCustom] = useState(false);
  const customSectionRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    fetch('/api/database/overview')
      .then((res) => res.json())
      .then(setOverview)
      .catch(() => {});
  }, [refreshToken]);

  async function runQuery(qid: string, adopterId = adopterIdParam) {
    setLoadingQuery(true);
    try {
      const qs = qid === 'q5' && auth.role === 'staff' ? `?adopter_id=${encodeURIComponent(adopterId)}` : '';
      const res = await apiFetch(`/api/database/queries/${qid}${qs}`);
      const json = await res.json();
      setQueryResult(json);
    } finally {
      setLoadingQuery(false);
    }
  }

  useEffect(() => {
    runQuery(activeQuery);
  }, [activeQuery, auth.role, auth.adopter?.adopter_id, refreshToken]);

  function encodeUtf8Base64(text: string): string {
    const bytes = new TextEncoder().encode(text);
    let binary = '';
    for (const byte of bytes) {
      binary += String.fromCharCode(byte);
    }
    return btoa(binary);
  }

  async function runCustomQuery(sqlToRun = customSql) {
    setRunningCustom(true);
    setCustomError(null);
    try {
      const res = await apiFetch('/api/database/custom-query', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ sqlBase64: encodeUtf8Base64(sqlToRun) }),
      });
      const rawText = await res.text();
      let json: (CustomQueryResult & { error?: string }) | null = null;
      try {
        json = JSON.parse(rawText);
      } catch {
        setCustomResult(null);
        if (res.status === 403) {
          throw new Error(
            'Staff access required: this query references restricted tables (adopter, application, adoption, or medical_record). Sign in as Staff to run it.'
          );
        }
        throw new Error(
          `Server returned non-JSON response (HTTP ${res.status}). Please try again.`
        );
      }
      if (!res.ok || !json) {
        setCustomResult(null);
        if (res.status === 403) {
          throw new Error(
            json?.error ||
              'Staff access required: this query references restricted tables. Sign in as Staff to run it.'
          );
        }
        throw new Error(json?.error || `Failed to execute query (HTTP ${res.status})`);
      }
      setCustomResult(json);
    } catch (err) {
      setCustomError(err instanceof Error ? err.message : 'Failed to execute query');
    } finally {
      setRunningCustom(false);
    }
  }

  function loadPresetIntoEditor(presetSql: string) {
    if (overview?.dialect === 'MySQL') {
      setCustomSql(presetSql.trim());
      return;
    }
    // Convert MySQL sample syntax to SQLite-compatible syntax if needed
    const sqliteFriendly = presetSql
      .replace(/TIMESTAMPDIFF\s*\(\s*YEAR\s*,\s*([^,]+),\s*CURDATE\(\)\s*\)/gi, "CAST((julianday('now') - julianday($1)) / 365.25 AS INTEGER)")
      .replace(/DATEDIFF\s*\(\s*CURDATE\(\)\s*,\s*([^)]+)\)/gi, "CAST(julianday('now') - julianday($1) AS INTEGER)")
      .replace(/CREATE VIEW available_animals AS[\s\S]*?WHERE a\.status = 'available';\s*/i, '');
    setCustomSql(sqliteFriendly.trim());
    setCustomError(null);
    customSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  const countEntries = overview
    ? [
        { name: 'shelter', count: overview.counts.shelter, note: 'MOA public facilities' },
        { name: 'animal', count: overview.counts.animal, note: 'MOA EIR065 snapshot' },
        { name: 'adopter', count: overview.counts.adopter, note: 'Unique .invalid emails' },
        { name: 'application', count: overview.counts.application, note: 'Mixed status requests' },
        { name: 'adoption', count: overview.counts.adoption, note: '1:1 approved adoptions' },
        { name: 'medical_record', count: overview.counts.medical_record, note: 'Weak entity entries' },
      ]
    : [];

  const columns =
    queryResult && queryResult.rows.length > 0 ? Object.keys(queryResult.rows[0]) : [];

  return (
    <div className="space-y-8">
      <div className="border-b border-slate-200 pb-5">
        <h1 className="text-2xl font-semibold text-slate-900">
          Relational Database Schema &amp; Live SQL Queries
        </h1>
        <p className="mt-1 text-sm text-slate-600">
          Verified BCNF relational database seeded from the 6 assignment CSVs with foreign key
          constraints, SQL NULL handling, preset assignment queries, and custom SQL execution.
        </p>
      </div>

      {/* Table Row Counts & Import Verification */}
      {overview && (
        <section className="space-y-4">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-base font-semibold text-slate-900">
              Imported Table Counts &amp; Integrity Checks
            </h2>
            <p className="font-mono text-xs text-emerald-700 tabular-nums">
              Foreign Key Violations: {overview.foreignKeyViolations} · Blank Sex/Birth Dates Loaded as SQL NULL
            </p>
          </div>

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            {countEntries.map((entry) => (
              <div key={entry.name} className="rounded-xl border border-slate-200 bg-white p-4">
                <p className="font-mono text-xs text-slate-500">{entry.name}</p>
                <p className="mt-1 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
                  {entry.count.toLocaleString()}
                </p>
                <p className="mt-1 text-xs text-slate-500">{entry.note}</p>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 text-xs text-slate-600 rounded-xl border border-slate-200 bg-white p-4 tabular-nums">
            <div>
              <span className="font-medium text-slate-900">SQL NULL Dates &amp; Sex:</span>{' '}
              {overview.integrity.animal_null_birth_date.toLocaleString()} NULL birth_date ·{' '}
              {overview.integrity.animal_null_sex.toLocaleString()} NULL sex
            </div>
            <div>
              <span className="font-medium text-slate-900">Animal Status Agreement:</span>{' '}
              {overview.integrity.animal_available_count.toLocaleString()} available ·{' '}
              {overview.integrity.animal_adopted_count.toLocaleString()} adopted
            </div>
            <div>
              <span className="font-medium text-slate-900">Boolean has_yard Mapping:</span>{' '}
              {overview.integrity.adopters_with_yard} true (1) ·{' '}
              {overview.integrity.adopters_without_yard} false (0)
            </div>
          </div>
        </section>
      )}

      {/* BCNF Schema Summary */}
      <section className="space-y-3">
        <h2 className="text-base font-semibold text-slate-900">
          BCNF Relational Schema Overview
        </h2>
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
              <tr>
                <th className="px-4 py-3 font-medium">Table</th>
                <th className="px-4 py-3 font-medium">Primary Key</th>
                <th className="px-4 py-3 font-medium">Foreign Keys</th>
                <th className="px-4 py-3 font-medium">Columns</th>
                <th className="px-4 py-3 font-medium">Normal Form</th>
                <th className="px-4 py-3 font-medium">Design Rationale</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {SCHEMA_ROWS.map((row) => (
                <tr key={row.table} className="hover:bg-slate-50">
                  <td className="px-4 py-3 font-mono font-semibold text-slate-900">{row.table}</td>
                  <td className="px-4 py-3 font-mono text-teal-800">{row.pk}</td>
                  <td className="px-4 py-3 font-mono text-slate-700">{row.fk}</td>
                  <td className="px-4 py-3 font-mono text-slate-600">{row.columns}</td>
                  <td className="px-4 py-3 font-semibold text-emerald-700">{row.nf}</td>
                  <td className="px-4 py-3 text-slate-600">{row.reason}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Custom SQL Query Runner */}
      <section ref={customSectionRef} className="space-y-4">
        <div className="flex flex-col gap-1 sm:flex-row sm:items-baseline sm:justify-between">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Custom SQL Query Console (Read-Only SELECT)
            </h2>
            <p className="mt-0.5 text-xs text-slate-600">
              {auth.role === 'staff'
                ? 'Staff session active: you can query all 6 tables and available_animals (up to 200 rows per run).'
                : 'Public/Adopter session: you can query animal, shelter, and available_animals. Sign in as Staff to query adopter, application, adoption, or medical_record.'}
            </p>
          </div>
          <span className="font-mono text-xs text-slate-500">Shortcut: Ctrl/Cmd + Enter</span>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
          {/* Quick sample buttons */}
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium text-slate-500">Examples:</span>
            {SAMPLE_CUSTOM_QUERIES.map((sample) => {
              const locked = sample.staffOnly && auth.role !== 'staff';
              return (
                <button
                  key={sample.label}
                  type="button"
                  disabled={locked}
                  title={locked ? 'Staff access required — sign in as Staff to run this example' : undefined}
                  onClick={() => {
                    if (locked) return;
                    setCustomSql(sample.sql);
                    runCustomQuery(sample.sql);
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                    locked
                      ? 'cursor-not-allowed border-slate-200 bg-slate-100 text-slate-400'
                      : 'border-slate-300 bg-slate-50 text-slate-700 hover:border-teal-600 hover:bg-white hover:text-teal-800'
                  }`}
                >
                  {locked && <Lock className="h-3 w-3 shrink-0" />}
                  <span>{locked ? `${sample.label} · Staff Only` : sample.label}</span>
                </button>
              );
            })}
          </div>

          <div>
            <label htmlFor="custom-sql-editor" className="sr-only">
              Custom SQL SELECT query
            </label>
            <textarea
              id="custom-sql-editor"
              rows={5}
              value={customSql}
              onChange={(e) => setCustomSql(e.target.value)}
              onKeyDown={(e) => {
                if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                  e.preventDefault();
                  runCustomQuery();
                }
              }}
              spellCheck={false}
              placeholder="SELECT animal_id, name, species, breed, intake_date FROM animal WHERE status = 'available' LIMIT 20;"
              className="w-full rounded-lg border border-slate-300 bg-slate-950 p-4 font-mono text-xs text-slate-100 placeholder:text-slate-500 focus:border-teal-600 focus:outline-none focus:ring-2 focus:ring-teal-600/30 leading-relaxed"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-slate-500">
              {overview?.dialect ?? 'SQLite'} dialect · View available:{' '}
              <code className="font-mono text-slate-700">available_animals</code>
            </p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setCustomSql('');
                  setCustomResult(null);
                  setCustomError(null);
                }}
                className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Clear
              </button>
              <button
                type="button"
                disabled={runningCustom || !customSql.trim()}
                onClick={() => runCustomQuery()}
                className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-4 py-2 text-xs font-medium text-white hover:bg-teal-800 disabled:opacity-50 transition-colors whitespace-nowrap"
              >
                <Play className="h-3.5 w-3.5" />
                {runningCustom ? 'Running...' : 'Run SQL Query'}
              </button>
            </div>
          </div>

          {customError && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-700">
              {customError}
            </div>
          )}

          {customResult && (
            <div className="space-y-3 border-t border-slate-200 pt-4">
              {customResult.note && (
                <p className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600">
                  {customResult.note}
                </p>
              )}
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600 tabular-nums">
                <span>
                  Returned <span className="font-semibold text-slate-900">{customResult.rowCount}</span>{' '}
                  {customResult.rowCount === 1 ? 'row' : 'rows'}
                  {customResult.truncated && ` (capped at first ${customResult.maxRows} rows)`}
                </span>
                <span className="font-mono text-slate-500">
                  Executed in {customResult.durationMs} ms
                </span>
              </div>

              {customResult.rows.length === 0 ? (
                <p className="rounded-lg border border-slate-200 bg-slate-50 py-6 text-center text-xs text-slate-500">
                  Query succeeded with 0 matching rows.
                </p>
              ) : (
                <div className="max-h-96 overflow-auto rounded-lg border border-slate-200">
                  <table className="w-full text-left text-xs">
                    <thead className="sticky top-0 border-b border-slate-200 bg-slate-50 text-slate-600">
                      <tr>
                        {customResult.columns.map((col) => (
                          <th key={col} className="px-3 py-2 font-mono font-medium whitespace-nowrap">
                            {col}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {customResult.rows.map((row, idx) => (
                        <tr key={idx} className="hover:bg-slate-50">
                          {customResult.columns.map((col) => (
                            <td key={col} className="px-3 py-2 font-mono text-slate-700 tabular-nums">
                              {row[col] === null || row[col] === undefined ? (
                                <span className="text-slate-400">NULL</span>
                              ) : (
                                String(row[col])
                              )}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>
      </section>

      {/* Live 5 Queries Runner */}
      <section className="space-y-4">
        <h2 className="text-base font-semibold text-slate-900">
          Five Assignment SQL Queries (Live Execution)
        </h2>

        <div className="flex flex-wrap items-center gap-1 rounded-lg bg-slate-100 p-1">
          {QUERY_TABS.map((q) => (
            <button
              key={q.id}
              type="button"
              onClick={() => setActiveQuery(q.id)}
              className={`whitespace-nowrap rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${
                activeQuery === q.id
                  ? 'bg-white text-slate-900 shadow-sm'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {q.label}
            </button>
          ))}
        </div>

        {queryResult && (
          <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">{queryResult.title}</h3>
                {queryResult.showingNote && (
                  <p className="mt-0.5 text-xs text-slate-500 tabular-nums">
                    {queryResult.showingNote}
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {activeQuery === 'q5' && auth.role === 'staff' && (
                  <div className="flex items-center gap-2">
                    <label className="text-xs text-slate-600">Adopter ID:</label>
                    <input
                      type="number"
                      min="1"
                      value={adopterIdParam}
                      onChange={(e) => setAdopterIdParam(e.target.value)}
                      className="w-20 rounded-md border border-slate-300 px-2 py-1 text-xs font-mono"
                    />
                    <button
                      type="button"
                      onClick={() => runQuery('q5', adopterIdParam)}
                      className="inline-flex items-center gap-1 rounded-md bg-slate-900 px-2.5 py-1 text-xs font-medium text-white hover:bg-slate-800"
                    >
                      <Play className="h-3 w-3" />
                      Run
                    </button>
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => loadPresetIntoEditor(queryResult.sql)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                >
                  <Copy className="h-3 w-3" />
                  Edit in Custom Console
                </button>
              </div>
            </div>

            <pre className="overflow-x-auto rounded-lg bg-slate-900 p-4 font-mono text-xs text-slate-100 leading-relaxed">
              {queryResult.sql}
            </pre>

            {queryResult.restrictedNotice && (
              <div className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-800">
                {queryResult.restrictedNotice}
              </div>
            )}

            {loadingQuery ? (
              <div className="h-32 rounded-lg bg-slate-100 animate-pulse" />
            ) : queryResult.rows.length === 0 ? (
              <p className="text-xs text-slate-500 py-4 text-center">No rows returned.</p>
            ) : (
              <div className="overflow-x-auto rounded-lg border border-slate-200">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                    <tr>
                      {columns.map((col) => (
                        <th key={col} className="px-3 py-2 font-mono font-medium">
                          {col}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {queryResult.rows.map((row, idx) => (
                      <tr key={idx} className="hover:bg-slate-50">
                        {columns.map((col) => (
                          <td key={col} className="px-3 py-2 font-mono text-slate-700 tabular-nums">
                            {row[col] === null || row[col] === undefined ? (
                              <span className="text-slate-400">NULL</span>
                            ) : (
                              String(row[col])
                            )}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
