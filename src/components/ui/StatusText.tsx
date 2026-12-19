export function StatusLabel({ status }: { status: string }) {
  const s = status.trim();
  let colorClass = 'text-slate-600 dark:text-slate-400';
  let symbol = '•';

  if (['Actif', 'Payé', 'Payée', 'Disponible', 'Terminée', 'Terminé', 'Confirmé', 'Accepté', 'Complété'].includes(s)) {
    colorClass = 'text-[#10B981] dark:text-emerald-400';
  } else if (['En congé', 'Partiellement payé', 'Partiellement payée', 'En attente', 'En cours', 'Planifiée', 'Planifié', 'En pause', 'Envoyé', 'Émise'].includes(s)) {
    colorClass = 'text-amber-600 dark:text-amber-400';
  } else if (['Suspendu', 'Impayé', 'Inactif', 'Indisponible', 'Supprimé', 'Annulé', 'Annulée', 'Refusé', 'Expiré', 'En retard'].includes(s)) {
    colorClass = 'text-[#EF4444] dark:text-red-400';
  }

  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap ${colorClass}`}>
      <span aria-hidden="true" className="text-[10px] leading-none">
        {symbol}
      </span>
      {s}
    </span>
  );
}
