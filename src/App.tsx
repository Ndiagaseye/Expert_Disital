import { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, type User as FirebaseUser } from 'firebase/auth';
import { auth, logOut } from './lib/firebase.ts';
import { api, extractApiError } from './lib/api.ts';
import type {
  ClientRecord,
  DevisRecord,
  DocumentRecord,
  EvenementRecord,
  FactureRecord,
  NavSection,
  NotificationCategorie,
  NotificationRecord,
  PackRecord,
  PaiementRecord,
  ParametresRecord,
  PersonnelRecord,
  UserProfile,
} from './shared/types.ts';
import { ToastProvider, useToast } from './components/ui/Toast.tsx';
import { LoginView } from './components/LoginView.tsx';
import { Layout } from './components/Layout.tsx';
import { DashboardView } from './components/DashboardView.tsx';
import { PersonnelsView } from './components/PersonnelsView.tsx';
import { ClientsView } from './components/ClientsView.tsx';
import { PacksView } from './components/PacksView.tsx';
import { ProjetsView } from './components/ProjetsView.tsx';
import { TachesView } from './components/TachesView.tsx';
import { CalendrierView } from './components/CalendrierView.tsx';
import { DevisView } from './components/DevisView.tsx';
import { FacturationView } from './components/FacturationView.tsx';
import { PaiementsView } from './components/PaiementsView.tsx';
import { FinancesView } from './components/FinancesView.tsx';
import { DocumentsView } from './components/DocumentsView.tsx';
import { RapportsView } from './components/RapportsView.tsx';
import { DonneesView } from './components/DonneesView.tsx';
import { AssistantIaView } from './components/AssistantIaView.tsx';
import { StudioMarketingView } from './components/StudioMarketingView.tsx';
import { UtilisateursView } from './components/UtilisateursView.tsx';
import { NotificationsView } from './components/NotificationsView.tsx';
import { JournalActiviteView } from './components/JournalActiviteView.tsx';
import { SecuriteView } from './components/SecuriteView.tsx';
import { ParametresView } from './components/ParametresView.tsx';

function AppInner() {
  const { showToast } = useToast();
  const [authReady, setAuthReady] = useState(false);
  const [fbUser, setFbUser] = useState<FirebaseUser | null>(null);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [bootError, setBootError] = useState<string | null>(null);

  const [activeSection, setActiveSection] = useState<NavSection>('dashboard');
  const [darkMode, setDarkMode] = useState<boolean>(() => {
    try {
      return localStorage.getItem('ed-theme') === 'dark';
    } catch {
      return false;
    }
  });

  const [personnels, setPersonnels] = useState<PersonnelRecord[]>([]);
  const [clients, setClients] = useState<ClientRecord[]>([]);
  const [packs, setPacks] = useState<PackRecord[]>([]);
  const [evenements, setEvenements] = useState<EvenementRecord[]>([]);
  const [devisList, setDevisList] = useState<DevisRecord[]>([]);
  const [factures, setFactures] = useState<FactureRecord[]>([]);
  const [paiements, setPaiements] = useState<PaiementRecord[]>([]);
  const [documents, setDocuments] = useState<DocumentRecord[]>([]);
  const [includeDeadlines, setIncludeDeadlines] = useState(true);
  const includeDeadlinesRef = useRef(true);
  includeDeadlinesRef.current = includeDeadlines;
  const [notifications, setNotifications] = useState<NotificationRecord[]>([]);
  const [syncingNotifications, setSyncingNotifications] = useState(false);
  const [parametres, setParametres] = useState<ParametresRecord | null>(null);
  const [refreshTick, setRefreshTick] = useState(0);

  // Sync Tailwind dark mode class on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (darkMode) {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      localStorage.setItem('ed-theme', darkMode ? 'dark' : 'light');
    } catch {
      // ignore storage errors
    }
  }, [darkMode]);

  const toggleTheme = useCallback((force?: boolean) => {
    setDarkMode((prev) => (typeof force === 'boolean' ? force : !prev));
  }, []);

  const fetchAllData = useCallback(async () => {
    const showDeadlines = includeDeadlinesRef.current;
    try {
      const [meRes, pRes, cRes, packRes, evRes, devRes, facRes, payRes, docRes, nRes, paramRes] = await Promise.all([
        api.get<{ user: UserProfile }>('/auth/me'),
        api.get<{ personnels: PersonnelRecord[] }>('/personnels'),
        api.get<{ clients: ClientRecord[] }>('/clients'),
        api.get<{ packs: PackRecord[] }>('/packs'),
        api.get<{ evenements: EvenementRecord[] }>('/evenements', {
          params: { includeDeadlines: showDeadlines ? 'true' : 'false' },
        }),
        api.get<{ devis: DevisRecord[] }>('/devis'),
        api.get<{ factures: FactureRecord[] }>('/factures'),
        api.get<{ paiements: PaiementRecord[] }>('/paiements'),
        api.get<{ documents: DocumentRecord[] }>('/documents'),
        api.get<{ notifications: NotificationRecord[] }>('/notifications'),
        api.get<{ parametres: ParametresRecord | null }>('/parametres'),
      ]);
      setUserProfile(meRes.data.user);
      setPersonnels(pRes.data.personnels);
      setClients(cRes.data.clients);
      setPacks(packRes.data.packs);
      setEvenements(evRes.data.evenements);
      setDevisList(devRes.data.devis);
      setFactures(facRes.data.factures);
      setPaiements(payRes.data.paiements);
      setDocuments(docRes.data.documents);
      setNotifications(nRes.data.notifications);
      setParametres(paramRes.data.parametres);
      setRefreshTick((t) => t + 1);
      setBootError(null);
    } catch (err) {
      setBootError(
        extractApiError(err, 'Impossible de synchroniser les données avec le serveur.'),
      );
    }
  }, []);

  const handleToggleDeadlines = useCallback(
    async (next: boolean) => {
      setIncludeDeadlines(next);
      if (fbUser) {
        try {
          const evRes = await api.get<{ evenements: EvenementRecord[] }>('/evenements', {
            params: { includeDeadlines: next ? 'true' : 'false' },
          });
          setEvenements(evRes.data.evenements);
        } catch {
          // ignore
        }
      }
    },
    [fbUser],
  );

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (user) => {
      setFbUser(user);
      if (user) {
        await fetchAllData();
      } else {
        setUserProfile(null);
        setPersonnels([]);
        setClients([]);
        setPacks([]);
        setEvenements([]);
        setDevisList([]);
        setFactures([]);
        setPaiements([]);
        setDocuments([]);
        setNotifications([]);
        setBootError(null);
      }
      setAuthReady(true);
    });
    return () => unsub();
  }, [fetchAllData]);

  const handleMarkNotificationRead = async (id: number) => {
    try {
      await api.put(`/notifications/${id}/read`);
      setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, isRead: true } : n)));
    } catch {
      // silent
    }
  };

  const handleMarkAllNotificationsRead = async (categorie?: NotificationCategorie) => {
    try {
      await api.put('/notifications/read-all', undefined, {
        params: categorie ? { categorie } : undefined,
      });
      setNotifications((prev) =>
        prev.map((n) =>
          !categorie || n.categorie === categorie ? { ...n, isRead: true } : n,
        ),
      );
    } catch {
      // silent
    }
  };

  const handleSyncNotifications = async () => {
    setSyncingNotifications(true);
    try {
      const res = await api.post<{ created: number; notifications: NotificationRecord[] }>(
        '/notifications/sync',
      );
      setNotifications(res.data.notifications ?? []);
      if (res.data.created > 0) {
        showToast(`${res.data.created} nouvelle(s) alerte(s) détectée(s).`, 'info');
      } else {
        showToast('Aucune nouvelle alerte à signaler.', 'success');
      }
    } catch (err) {
      showToast(extractApiError(err, 'Impossible d’actualiser les notifications.'), 'error');
    } finally {
      setSyncingNotifications(false);
    }
  };

  const handleDeleteNotification = async (id: number) => {
    try {
      await api.delete(`/notifications/${id}`);
      setNotifications((prev) => prev.filter((n) => n.id !== id));
    } catch (err) {
      showToast(extractApiError(err, 'Impossible de supprimer la notification.'), 'error');
    }
  };

  const handleClearReadNotifications = async () => {
    try {
      await api.delete('/notifications/read');
      setNotifications((prev) => prev.filter((n) => !n.isRead));
      showToast('Notifications lues supprimées.', 'info');
    } catch (err) {
      showToast(extractApiError(err, 'Impossible de nettoyer les notifications.'), 'error');
    }
  };

  const handleLogout = async () => {
    try {
      await logOut();
      showToast('Déconnexion réussie.', 'info');
    } catch {
      showToast('Erreur lors de la déconnexion.', 'error');
    }
  };

  const handleConvertDevisToFacture = async (devisItem: DevisRecord) => {
    try {
      const res = await api.post<{ facture: FactureRecord }>(`/factures/from-devis/${devisItem.id}`);
      showToast(`Facture ${res.data.facture.numero} créée depuis ${devisItem.numero}.`, 'success');
      await fetchAllData();
      setActiveSection('facturation');
    } catch (err) {
      showToast(extractApiError(err, 'Impossible de convertir le devis en facture.'), 'error');
    }
  };

  if (!authReady) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F3F4F6] dark:bg-[#0B1120]">
        <div className="flex flex-col items-center gap-3">
          <div className="w-8 h-8 rounded-full border-2 border-[#2563EB] border-t-transparent animate-spin" />
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Chargement d’EXPERT DIGITAL...
          </p>
        </div>
      </div>
    );
  }

  if (!fbUser || (!userProfile && !bootError)) {
    return <LoginView />;
  }

  if (bootError && !userProfile) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6 bg-[#F3F4F6] dark:bg-[#0B1120]">
        <div className="max-w-md w-full rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-6 text-center space-y-4">
          <h2 className="font-display text-lg font-bold text-[#111827] dark:text-white">
            Erreur de chargement
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-400">{bootError}</p>
          <div className="flex items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => void fetchAllData()}
              className="px-4 py-2 rounded-lg bg-[#2563EB] hover:bg-blue-700 text-white text-sm font-medium cursor-pointer"
            >
              Réessayer
            </button>
            <button
              type="button"
              onClick={handleLogout}
              className="px-4 py-2 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 text-sm font-medium cursor-pointer"
            >
              Se déconnecter
            </button>
          </div>
        </div>
      </div>
    );
  }

  const activeUser = userProfile!;
  const isAdmin = activeUser.role === 'admin';
  const canManageClients = activeUser.role === 'admin' || activeUser.role === 'gestionnaire';
  const devise = parametres?.devise ?? 'FCFA';
  const dateFormat = parametres?.formatDate ?? 'DD/MM/YYYY';

  return (
    <Layout
      activeSection={activeSection}
      onSelectSection={setActiveSection}
      user={activeUser}
      parametres={parametres}
      notifications={parametres?.notificationsActives === false ? [] : notifications}
      syncingNotifications={syncingNotifications}
      onSyncNotifications={() => void handleSyncNotifications()}
      onMarkNotificationRead={handleMarkNotificationRead}
      onMarkAllNotificationsRead={() => void handleMarkAllNotificationsRead()}
      darkMode={darkMode}
      onToggleTheme={() => toggleTheme()}
      onLogout={handleLogout}
    >
      {activeSection === 'dashboard' && (
        <DashboardView
          devise={devise}
          onNavigate={setActiveSection}
          refreshTick={refreshTick}
        />
      )}
      {activeSection === 'personnels' && (
        <PersonnelsView
          personnels={personnels}
          canManage={isAdmin}
          devise={devise}
          dateFormat={dateFormat}
          onRefresh={fetchAllData}
        />
      )}
      {activeSection === 'clients' && (
        <ClientsView
          clients={clients}
          packs={packs}
          canManage={canManageClients}
          devise={devise}
          dateFormat={dateFormat}
          onRefresh={fetchAllData}
        />
      )}
      {activeSection === 'packs' && (
        <PacksView
          packs={packs}
          canManage={isAdmin}
          devise={devise}
          onRefresh={fetchAllData}
        />
      )}
      {activeSection === 'projets' && (
        <ProjetsView
          clients={clients}
          packs={packs}
          personnels={personnels}
          canManage={canManageClients}
          devise={devise}
          dateFormat={dateFormat}
          onRefreshGlobal={() => fetchAllData()}
        />
      )}
      {activeSection === 'taches' && (
        <TachesView
          clients={clients}
          personnels={personnels}
          currentUser={activeUser}
          canManage={canManageClients}
          dateFormat={dateFormat}
        />
      )}
      {activeSection === 'calendrier' && (
        <CalendrierView
          evenements={evenements}
          clients={clients}
          personnels={personnels}
          canManage={canManageClients}
          dateFormat={dateFormat}
          includeDeadlines={includeDeadlines}
          onToggleDeadlines={handleToggleDeadlines}
          onRefresh={() => fetchAllData()}
        />
      )}
      {activeSection === 'devis' && (
        <DevisView
          devisList={devisList}
          clients={clients}
          packs={packs}
          parametres={parametres}
          canManage={canManageClients}
          devise={devise}
          dateFormat={dateFormat}
          onRefresh={() => fetchAllData()}
          onConvertToFacture={handleConvertDevisToFacture}
        />
      )}
      {activeSection === 'facturation' && (
        <FacturationView
          factures={factures}
          clients={clients}
          packs={packs}
          devisList={devisList}
          parametres={parametres}
          canManage={canManageClients}
          devise={devise}
          dateFormat={dateFormat}
          onRefresh={() => fetchAllData()}
        />
      )}
      {activeSection === 'paiements' && (
        <PaiementsView
          paiements={paiements}
          clients={clients}
          factures={factures}
          canManage={canManageClients}
          devise={devise}
          dateFormat={dateFormat}
          onRefresh={() => fetchAllData()}
        />
      )}
      {activeSection === 'finances' && (
        <FinancesView
          clients={clients}
          personnels={personnels}
          canManage={canManageClients}
          devise={devise}
          dateFormat={dateFormat}
          refreshTick={refreshTick}
          onRefreshGlobal={() => fetchAllData()}
        />
      )}
      {activeSection === 'documents' && (
        <DocumentsView
          documents={documents}
          clients={clients}
          devisList={devisList}
          factures={factures}
          parametres={parametres}
          canManage={canManageClients}
          devise={devise}
          dateFormat={dateFormat}
          onRefresh={() => fetchAllData()}
        />
      )}
      {activeSection === 'rapports' && <RapportsView />}
      {activeSection === 'donnees' && (
        <DonneesView
          role={activeUser.role}
          devise={devise}
          dateFormat={dateFormat}
          clients={clients}
          personnels={personnels}
          packs={packs}
          devisList={devisList}
          factures={factures}
          paiements={paiements}
          evenements={evenements}
          documents={documents}
          onRefresh={() => fetchAllData()}
        />
      )}
      {activeSection === 'assistant' && (
        <AssistantIaView parametres={parametres} refreshTick={refreshTick} />
      )}
      {activeSection === 'studio-ia' && (
        <StudioMarketingView
          clients={clients}
          packs={packs}
          parametres={parametres}
          canManage={canManageClients}
          devise={devise}
          onRefreshGlobal={() => fetchAllData()}
        />
      )}
      {activeSection === 'utilisateurs' && (
        <UtilisateursView
          currentUser={activeUser}
          onCurrentUserUpdated={setUserProfile}
          onRefreshGlobal={() => fetchAllData()}
        />
      )}
      {activeSection === 'notifications' && (
        <NotificationsView
          notifications={notifications}
          notificationsEnabled={parametres?.notificationsActives !== false}
          syncing={syncingNotifications}
          onSync={handleSyncNotifications}
          onMarkRead={(id) => void handleMarkNotificationRead(id)}
          onMarkAllRead={(cat) => void handleMarkAllNotificationsRead(cat)}
          onDelete={(id) => void handleDeleteNotification(id)}
          onClearRead={() => void handleClearReadNotifications()}
          onNavigate={setActiveSection}
        />
      )}
      {activeSection === 'journal' && (
        <JournalActiviteView dateFormat={dateFormat} refreshTick={refreshTick} />
      )}
      {activeSection === 'securite' && isAdmin && (
        <SecuriteView onNavigate={setActiveSection} />
      )}
      {activeSection === 'parametres' && (
        <ParametresView
          user={activeUser}
          parametres={parametres}
          darkMode={darkMode}
          onToggleTheme={toggleTheme}
          onUserUpdated={setUserProfile}
          onParametresUpdated={setParametres}
        />
      )}
    </Layout>
  );
}

export default function App() {
  return (
    <ToastProvider>
      <AppInner />
    </ToastProvider>
  );
}
