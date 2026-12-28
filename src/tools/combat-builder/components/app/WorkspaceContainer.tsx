/** @jsxImportSource preact */
import { EncounterPanel } from "@combat/components/encounter/EncounterPanel";
import { useStream } from "../../../../core/hooks/useStream";
import { buildEncounterSummary } from "@combat/lib/mechanics";
import { adversariesService } from "@combat/services/adversariesService";
import { encounterService } from "@combat/services/encounterService";

export function WorkspaceContainer() {
  const {
    entries,
    playerCount,
    difficultyMode,
    isDamageBoosted,
    isLowerTierUsed,
    isSidebarOpen,
  } = useStream(encounterService.encounter$);

  const summary = buildEncounterSummary(entries, {
    playerCount,
    difficultyMode,
    isDamageBoosted,
    isLowerTierUsed,
  });

  return (
    <>
      {isSidebarOpen && (
        <div
          className="fixed inset-0 z-20 bg-black/50 backdrop-blur-sm sm:hidden"
          onClick={() => encounterService.setSidebarOpen(false)}
        />
      )}

      <aside
        className={`combat-encounter-sheet fixed inset-y-0 right-0 z-30 flex h-full w-80 transform flex-col border-l border-slate-700 bg-dagger-panel shadow-2xl transition-transform duration-300 ease-in-out sm:static sm:w-80 xl:w-96 ${
          isSidebarOpen ? "translate-x-0" : "invisible translate-x-full sm:visible sm:translate-x-0"
        }`}
      >
        <EncounterPanel
          onClose={() => encounterService.setSidebarOpen(false)}
          entries={entries}
          summary={summary}
          playerCount={playerCount}
          difficultyMode={difficultyMode}
          isDamageBoosted={isDamageBoosted}
          isLowerTierUsed={isLowerTierUsed}
          onOpenDetails={(id) => adversariesService.openDetails(id)}
          onUpdateCount={(id, delta) => encounterService.updateCount(id, delta)}
          onAdjustHp={(id, unitId, delta) => encounterService.adjustHp(id, unitId, delta)}
          onAdjustStress={(id, unitId, delta) =>
            encounterService.adjustStress(id, unitId, delta)
          }
          onClear={() => encounterService.clear()}
          onSetPlayerCount={(count) => encounterService.setPlayerCount(count)}
          onSetDifficultyMode={(mode) => encounterService.setDifficultyMode(mode)}
          onToggleDamageBoosted={() => encounterService.toggleDamageBoosted()}
          onToggleLowerTierUsed={() => encounterService.toggleLowerTierUsed()}
        />
      </aside>
    </>
  );
}
