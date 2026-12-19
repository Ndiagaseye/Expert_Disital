import { useState } from 'react';
import { ArrowRight, ShieldCheck, BarChart3, Users, Package } from 'lucide-react';
import { signInWithGoogle } from '../lib/firebase.ts';
import { BrandLogo } from './ui/BrandLogo.tsx';

const HERO_IMAGE = '/src/assets/images/login_agency_workspace_1797707645400.jpg';

export function LoginView() {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [imgFailed, setImgFailed] = useState(false);

  const handleGoogleSignIn = async () => {
    setError(null);
    setLoading(true);
    try {
      await signInWithGoogle();
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code;
      if (code === 'auth/popup-closed-by-user') {
        setError('Fenêtre de connexion fermée avant la validation.');
      } else if (code === 'auth/popup-blocked') {
        setError('Le navigateur a bloqué la fenêtre contextuelle. Autorisez les pop-ups pour continuer.');
      } else {
        setError('Échec de l’authentification. Veuillez réessayer.');
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen grid grid-cols-1 lg:grid-cols-12 bg-white dark:bg-[#0B1120] text-[#111827] dark:text-slate-100">
      {/* Left column: Visual studio showcase */}
      <div className="relative hidden lg:flex lg:col-span-6 xl:col-span-7 flex-col justify-between overflow-hidden bg-[#111827] p-12">
        {!imgFailed ? (
          <img
            src={HERO_IMAGE}
            alt="Studio d'agence digitale Expert Digital"
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
            className="absolute inset-0 w-full h-full object-cover opacity-55"
          />
        ) : (
          <div className="absolute inset-0 bg-gradient-to-br from-[#111827] via-[#1E293B] to-[#1D4ED8]/40" />
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-[#111827]/95 via-[#111827]/50 to-[#111827]/65" />

        <div className="relative z-10">
          <BrandLogo light name="EXPERT DIGITAL" />
        </div>

        <div className="relative z-10 max-w-xl">
          <h1 className="font-display text-4xl xl:text-[42px] font-bold tracking-tight text-white leading-[1.12]">
            Pilotez votre agence digitale avec clarté et rigueur.
          </h1>
          <p className="mt-4 text-base text-slate-300 leading-relaxed max-w-lg">
            Centralisez vos équipes, vos clients, vos packs de services, vos paiements et vos rapports de performance dans un espace de travail unifié et sécurisé.
          </p>

          <div className="mt-10 grid grid-cols-3 gap-6 pt-8 border-t border-white/15">
            <div>
              <BarChart3 className="w-5 h-5 text-[#60A5FA] mb-2" />
              <p className="text-sm font-semibold text-white">Pilotage en temps réel</p>
              <p className="text-xs text-slate-400 mt-0.5">KPI & graphiques dynamiques</p>
            </div>
            <div>
              <Users className="w-5 h-5 text-[#60A5FA] mb-2" />
              <p className="text-sm font-semibold text-white">Équipes & clients</p>
              <p className="text-xs text-slate-400 mt-0.5">Gestion CRUD & exports PDF</p>
            </div>
            <div>
              <Package className="w-5 h-5 text-[#60A5FA] mb-2" />
              <p className="text-sm font-semibold text-white">Packs & contrats</p>
              <p className="text-xs text-slate-400 mt-0.5">Suivi prestations & paiements</p>
            </div>
          </div>
        </div>

        <div className="relative z-10 text-xs text-slate-400">
          EXPERT DIGITAL – Business Management Platform
        </div>
      </div>

      {/* Right column: Sign-in form */}
      <div className="lg:col-span-6 xl:col-span-5 flex flex-col justify-center px-6 py-12 sm:px-12 lg:px-16">
        <div className="w-full max-w-sm mx-auto">
          <div className="lg:hidden mb-8">
            <BrandLogo light={false} name="EXPERT DIGITAL" />
          </div>

          <p className="text-xs font-medium text-[#2563EB] tracking-wide mb-2">
            Espace d’administration
          </p>
          <h2 className="font-display text-2xl sm:text-3xl font-bold text-[#111827] dark:text-white tracking-tight">
            Connexion à votre compte
          </h2>
          <p className="mt-2 text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
            Connectez-vous avec votre compte Google professionnel pour accéder à la plateforme de gestion d’EXPERT DIGITAL.
          </p>

          {error && (
            <div
              role="alert"
              className="mt-6 px-4 py-3 rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 text-sm text-[#EF4444]"
            >
              {error}
            </div>
          )}

          <button
            type="button"
            onClick={handleGoogleSignIn}
            disabled={loading}
            className="mt-8 w-full flex items-center justify-center gap-3 px-5 py-3.5 rounded-xl bg-[#2563EB] hover:bg-blue-700 active:bg-blue-800 text-white text-sm font-semibold transition-colors shadow-sm disabled:opacity-60 cursor-pointer"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
              <path
                fill="currentColor"
                d="M21.35 11.1h-9.17v2.73h6.51c-.33 3.81-3.5 5.44-6.5 5.44C8.36 19.27 5 16.25 5 12c0-4.1 3.2-7.27 7.2-7.27 3.09 0 4.9 1.97 4.9 1.97L19 4.72S16.56 2 12.1 2C6.42 2 2.03 6.8 2.03 12c0 5.05 4.13 10 10.22 10 5.35 0 9.25-3.67 9.25-9.09 0-1.15-.15-1.81-.15-1.81z"
              />
            </svg>
            <span>{loading ? 'Connexion en cours...' : 'Continuer avec Google'}</span>
            {!loading && <ArrowRight className="w-4 h-4" />}
          </button>

          <div className="mt-8 pt-6 border-t border-slate-200 dark:border-slate-800 flex items-start gap-3">
            <ShieldCheck className="w-5 h-5 text-[#10B981] shrink-0 mt-0.5" />
            <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
              Accès protégé par contrôle des rôles (Administrateur, Gestionnaire, Collaborateur) et vérification serveur des sessions. Le premier compte connecté reçoit les privilèges d’administrateur.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
