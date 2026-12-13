import { useEffect, useState } from 'react';
import { Menu, X } from 'lucide-react';
import type { AuthState } from './types';
import { BrowsePetsView, MyApplicationsView } from './components/AdopterPortal';
import { StaffConsole } from './components/StaffConsole';
import { DatabaseExplorer } from './components/DatabaseExplorer';
import { AnimalDetailDrawer } from './components/AnimalDetailDrawer';
import { AuthModal } from './components/AuthModal';
import { apiFetch, clearSessionToken, readJsonSafe } from './lib/api';

type NavTab = 'browse' | 'my-apps' | 'staff' | 'database';

export default function App() {
  const [activeTab, setActiveTab] = useState<NavTab>('browse');
  const [auth, setAuth] = useState<AuthState>({ role: 'guest' });
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authModalTab, setAuthModalTab] = useState<'adopter' | 'register' | 'staff'>('adopter');
  const [selectedAnimalId, setSelectedAnimalId] = useState<number | null>(null);
  const [refreshToken, setRefreshToken] = useState(0);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const navItems: Array<{ id: NavTab; label: string }> = [
    { id: 'browse', label: 'Browse Pets' },
    { id: 'my-apps', label: 'My Applications' },
    { id: 'staff', label: 'Staff Queue' },
    { id: 'database', label: 'Database & SQL' },
  ];

  useEffect(() => {
    apiFetch('/api/auth/me')
      .then((res) => readJsonSafe<AuthState>(res))
      .then((data) => {
        if (!data || data.role === 'guest') {
          clearSessionToken();
          setAuth({ role: 'guest' });
          return;
        }
        setAuth(data);
      })
      .catch(() => {});
  }, []);

  function openSignIn(defaultTab: 'adopter' | 'register' | 'staff' = 'adopter') {
    setAuthModalTab(defaultTab);
    setAuthModalOpen(true);
  }

  async function handleSignOut() {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch {
      // Clear local session even if request fails
    }
    clearSessionToken();
    setAuth({ role: 'guest' });
    setRefreshToken((n) => n + 1);
  }

  function triggerRefresh() {
    setRefreshToken((n) => n + 1);
  }

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      {/* Top Bar Contract: 3 zones separated by gap-8 */}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 md:gap-8 px-4 py-3.5 sm:px-6">
          {/* Zone 1: Single-line Brand Wordmark */}
          <button
            type="button"
            onClick={() => {
              setActiveTab('browse');
              setMobileMenuOpen(false);
            }}
            className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 hover:text-teal-800 transition-colors"
          >
            FurEver Home
          </button>

          {/* Zone 2: Clean Single-Line Nav Links (Desktop) */}
          <nav
            aria-label="Primary navigation"
            className="hidden md:flex items-center gap-6 lg:gap-7 text-sm font-medium"
          >
            {navItems.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`whitespace-nowrap shrink-0 border-b-2 py-1 transition-colors ${
                    active
                      ? 'border-teal-700 text-teal-800'
                      : 'border-transparent text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Primary Action + Mobile Menu Toggle */}
          <div className="flex items-center gap-2 shrink-0">
            <div className="hidden md:block">
              {auth.role === 'guest' ? (
                <button
                  type="button"
                  onClick={() => openSignIn('adopter')}
                  className="whitespace-nowrap shrink-0 rounded-lg bg-teal-700 px-4 py-2 text-xs font-medium text-white hover:bg-teal-800 transition-colors"
                >
                  Sign In
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleSignOut}
                  title="Click to sign out"
                  className="whitespace-nowrap shrink-0 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 transition-colors"
                >
                  {auth.role === 'staff'
                    ? `Staff: ${auth.staffName} · Sign Out`
                    : `${auth.adopter?.name} · Sign Out`}
                </button>
              )}
            </div>

            <button
              type="button"
              aria-label={mobileMenuOpen ? 'Close navigation menu' : 'Open navigation menu'}
              aria-expanded={mobileMenuOpen}
              onClick={() => setMobileMenuOpen((open) => !open)}
              className="md:hidden inline-flex items-center justify-center rounded-lg border border-slate-300 bg-white p-2 text-slate-700 hover:bg-slate-50 transition-colors"
            >
              {mobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
            </button>
          </div>
        </div>

        {/* Mobile Navigation Menu */}
        {mobileMenuOpen && (
          <nav
            aria-label="Mobile navigation"
            className="md:hidden border-t border-slate-200 bg-white px-4 py-3 space-y-1 shadow-sm"
          >
            {navItems.map((item) => {
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setActiveTab(item.id);
                    setMobileMenuOpen(false);
                  }}
                  className={`flex w-full items-center justify-between rounded-lg px-3 py-2.5 text-left text-sm font-medium transition-colors ${
                    active
                      ? 'bg-teal-50 text-teal-800'
                      : 'text-slate-700 hover:bg-slate-50 hover:text-slate-900'
                  }`}
                >
                  <span>{item.label}</span>
                  {active && <span className="h-1.5 w-1.5 rounded-full bg-teal-700" />}
                </button>
              );
            })}

            <div className="border-t border-slate-200 pt-3 mt-2">
              {auth.role === 'guest' ? (
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    openSignIn('adopter');
                  }}
                  className="w-full rounded-lg bg-teal-700 px-4 py-2.5 text-sm font-medium text-white hover:bg-teal-800 transition-colors"
                >
                  Sign In
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setMobileMenuOpen(false);
                    handleSignOut();
                  }}
                  className="w-full rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-800 hover:bg-slate-50 transition-colors"
                >
                  {auth.role === 'staff'
                    ? `Staff: ${auth.staffName} · Sign Out`
                    : `${auth.adopter?.name} · Sign Out`}
                </button>
              )}
            </div>
          </nav>
        )}
      </header>

      {/* Main Content */}
      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 sm:py-8">
        {activeTab === 'browse' && (
          <BrowsePetsView
            refreshToken={refreshToken}
            onSelectAnimal={(id) => setSelectedAnimalId(id)}
          />
        )}

        {activeTab === 'my-apps' && (
          <MyApplicationsView
            auth={auth}
            refreshToken={refreshToken}
            onRequireSignIn={() => openSignIn('adopter')}
            onSelectAnimal={(id) => setSelectedAnimalId(id)}
          />
        )}

        {activeTab === 'staff' && (
          <StaffConsole
            auth={auth}
            refreshToken={refreshToken}
            onRequireStaffSignIn={() => openSignIn('staff')}
            onSelectAnimal={(id) => setSelectedAnimalId(id)}
            onDatabaseChanged={triggerRefresh}
          />
        )}

        {activeTab === 'database' && (
          <DatabaseExplorer auth={auth} refreshToken={refreshToken} />
        )}
      </main>

      <footer className="border-t border-slate-200 bg-white">
        <div className="mx-auto flex max-w-7xl flex-col gap-2 px-4 py-4 text-xs text-slate-500 sm:flex-row sm:items-center sm:justify-between sm:px-6">
          <span>FurEver Home · Pet Adoption Management System</span>
          <span>Source Data: Taiwan MOA Animal Adoption Open Data (EIR065)</span>
        </div>
      </footer>

      <AnimalDetailDrawer
        animalId={selectedAnimalId}
        auth={auth}
        onClose={() => setSelectedAnimalId(null)}
        onRequireSignIn={() => openSignIn('adopter')}
        onApplicationCreated={triggerRefresh}
        onMedicalAdded={triggerRefresh}
      />

      <AuthModal
        open={authModalOpen}
        initialTab={authModalTab}
        onClose={() => setAuthModalOpen(false)}
        onAuthenticated={(newAuth) => {
          setAuth(newAuth);
          triggerRefresh();
        }}
      />
    </div>
  );
}
