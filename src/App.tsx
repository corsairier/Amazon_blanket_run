import { useEffect, useState } from 'react';
import { Authenticator, SelectField, useAuthenticator } from '@aws-amplify/ui-react';
import '@aws-amplify/ui-react/styles.css';
import type { Role } from '../amplify/shared/domain';
import { StoreProvider, useLiveEvents, useStore } from './lib/store';
import { ToastProvider, timeAgo, useToast } from './components/ui';
import { useOutbox } from './lib/outbox';
import { VolunteerPage } from './pages/VolunteerPage';
import { ShelterPage } from './pages/ShelterPage';
import { CoordinatorPage } from './pages/CoordinatorPage';
import { ActivityPage } from './pages/ActivityPage';

type Tab = 'volunteer' | 'shelter' | 'coordinator' | 'activity';

const TABS: { id: Tab; label: string; roles: Role[] }[] = [
  { id: 'volunteer', label: 'Volunteer', roles: ['VOLUNTEER', 'COORDINATOR'] },
  { id: 'shelter', label: 'Shelter', roles: ['SHELTER_STAFF', 'COORDINATOR'] },
  { id: 'coordinator', label: 'Coordinator', roles: ['COORDINATOR'] },
  { id: 'activity', label: 'Activity', roles: ['VOLUNTEER', 'SHELTER_STAFF', 'COORDINATOR'] },
];

const signUpFields = {
  signUp: {
    given_name: { label: 'Your name', placeholder: 'e.g. Riya', isRequired: true, order: 1 },
    email: { order: 2 },
    password: { order: 3 },
    confirm_password: { order: 4 },
  },
};

export default function App() {
  return (
    <div className="auth-wrap">
      <Authenticator
        formFields={signUpFields}
        signUpAttributes={['given_name']}
        components={{
          Header: () => <Brand big />,
          SignUp: {
            FormFields() {
              return (
                <>
                  <Authenticator.SignUp.FormFields />
                  <SelectField name="custom:role" label="I am joining as" defaultValue="VOLUNTEER">
                    <option value="VOLUNTEER">Volunteer: I pick up and deliver</option>
                    <option value="SHELTER_STAFF">Shelter staff: I post what we need</option>
                    <option value="COORDINATOR">Coordinator: I manage stock (demo)</option>
                  </SelectField>
                </>
              );
            },
          },
        }}
      >
        {() => (
          <ToastProvider>
            <StoreProvider>
              <Shell />
            </StoreProvider>
          </ToastProvider>
        )}
      </Authenticator>
    </div>
  );
}

function Brand({ big = false }: { big?: boolean }) {
  return (
    <div className={`brand ${big ? 'brand-big' : ''}`}>
      <img src="/favicon.svg" alt="" width={big ? 48 : 32} height={big ? 48 : 32} />
      <div>
        <div className="brand-name">Blanket Run</div>
        {big && <div className="brand-tag">Donated warmth, delivered where it's needed tonight.</div>}
      </div>
    </div>
  );
}

function Shell() {
  const { signOut } = useAuthenticator((c) => [c.user]);
  const { me, live, syncedAt } = useStore();
  const queued = useOutbox().length;
  const toast = useToast();
  const allowed = TABS.filter((t) => me?.groups.some((g) => t.roles.includes(g)));
  const [tab, setTab] = useState<Tab>(() => (location.hash.slice(1) as Tab) || 'volunteer');

  useEffect(() => {
    if (allowed.length && !allowed.some((t) => t.id === tab)) setTab(allowed[0].id);
  }, [allowed, tab]);
  useEffect(() => {
    history.replaceState(null, '', `#${tab}`);
  }, [tab]);

  // Surface reroutes for MY claims even when I'm on another tab.
  useLiveEvents((e) => {
    if (e.type === 'RerouteSuggested' && e.payload.volunteerId === me?.id) {
      toast('warn', 'A shelter changed its needs. Check your pickup for a new route.');
      setTab('volunteer');
    }
  });

  return (
    <div className="app">
      <header className="topbar">
        <Brand />
        <nav className="tabs" role="tablist">
          {allowed.map((t) => (
            <button key={t.id} role="tab" aria-selected={tab === t.id} className={`tab ${tab === t.id ? 'tab-active' : ''}`} onClick={() => setTab(t.id)}>
              {t.label}
            </button>
          ))}
        </nav>
        <div className="row gap">
          <span className={`live live-${live}`} title="Real-time connection">
            <span className="live-dot" /> {live}
          </span>
          <span className="muted small">
            {me?.name} · {me?.groups.map((g) => g.replace('_', ' ').toLowerCase()).join(', ')}
          </span>
          <button className="btn btn-small btn-ghost" onClick={signOut}>Sign out</button>
        </div>
      </header>
      {(live === 'offline' || queued > 0) && (
        <div className="offline-banner" role="status">
          {live === 'offline' ? `Offline: showing data from ${timeAgo(syncedAt) || 'earlier'}. ` : ''}
          {queued > 0 ? `${queued} action${queued === 1 ? '' : 's'} waiting to sync.` : 'Pickups and deliveries you mark now will sync later.'}
        </div>
      )}
      <main className="content">
        {!me ? null : !allowed.length ? (
          <div className="empty">Your account has no role yet. Sign out and in again in a moment.</div>
        ) : tab === 'volunteer' ? (
          <VolunteerPage />
        ) : tab === 'shelter' ? (
          <ShelterPage />
        ) : tab === 'coordinator' ? (
          <CoordinatorPage />
        ) : (
          <ActivityPage />
        )}
      </main>
      <footer className="foot muted small">
        Built on AWS Amplify · AppSync · DynamoDB · Lambda · EventBridge · Cognito · for WeMakeDevs Winter Hacks 2026
      </footer>
    </div>
  );
}
