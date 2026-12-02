import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CalendarClock,
  Check,
  FileCode2,
  Film,
  FolderPlus,
  History,
  Layers,
  Menu,
  Moon,
  Pencil,
  Radio,
  RefreshCw,
  Scissors,
  ShieldAlert,
  Sliders,
  Sun,
  Tv,
  X,
} from 'lucide-react';
import { playoutApi } from './api/playoutClient';
import type {
  AdCampaign,
  AdCreative,
  AdPod,
  ContentRating,
  CueNode,
  EpgConfig,
  GridSlot,
  HiddenRange,
  LabWorkspaceState,
  LoopConfig,
  MetadataConfig,
  ProgramContainer,
  ScteTriggerRule,
  SlateInfo,
  VirtualSegment,
} from './types/playout';
import { CatalogSection } from './components/CatalogSection';
import { ProgramsAndAdsSection } from './components/ProgramsAndAdsSection';
import { GridAndAirSection } from './components/GridAndAirSection';
import { SystemAndBackupsSection } from './components/SystemAndBackupsSection';

type ScreenId =
  | 'ingest'
  | 'library'
  | 'marker'
  | 'pods'
  | 'programs'
  | 'campaigns'
  | 'grid'
  | 'monitor'
  | 'contingency'
  | 'engine'
  | 'backups'
  | 'inspector';

const SCREEN_TITLES: Record<ScreenId, string> = {
  ingest: 'INGESTA Y CATÁLOGO DE CLIPS',
  library: 'VIDEOTECA INDEXADA (MEDIA LIBRARY)',
  marker: 'MARCADOR NO DESTRUCTIVO DE CLIP LARGO',
  pods: 'CREADOR DE TANDAS (AD POD BUILDER)',
  programs: 'ARMADOR DE PROGRAMAS Y SCTE-35',
  campaigns: 'GESTOR DE TANDAS, CAMPAÑAS Y TRIGGERS',
  grid: 'PARRILLA HORARIA DIARIA (TV GRID)',
  monitor: 'COLA DE PLAYOUT Y MONITOR .M3U8',
  contingency: 'CONTINGENCIA, LOOP Y SLATE',
  engine: 'AJUSTES DEL ENGINE Y PERSISTENCIA',
  backups: 'CHECKPOINTS, RESPALDOS Y BITÁCORA AS-RUN',
  inspector: 'EXPLORADOR DE ARCHIVOS JSON (lab/)',
};

export default function App() {
  const [workspace, setWorkspace] = useState<LabWorkspaceState | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    try {
      const saved =
        window.localStorage.getItem('puig-playout-theme') ??
        window.localStorage.getItem('margarita-theme');
      if (saved === 'light' || saved === 'dark') return saved;
    } catch {
      // ignore storage access issues
    }
    return 'dark';
  });

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    try {
      window.localStorage.setItem('puig-playout-theme', theme);
    } catch {
      // ignore storage access issues
    }
  }, [theme]);

  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [activeScreen, setActiveScreen] = useState<ScreenId>('ingest');
  const [clockStr, setClockStr] = useState(() => new Date().toTimeString().slice(0, 8));
  const [editingProjectName, setEditingProjectName] = useState(false);
  const [projectNameDraft, setProjectNameDraft] = useState('');

  useEffect(() => {
    const channelTitle = workspace?.metadataConfig.channelName?.trim() || 'PUIG';
    document.title = `${channelTitle} — Playout Lab`;
  }, [workspace?.metadataConfig.channelName]);

  useEffect(() => {
    const t = window.setInterval(() => setClockStr(new Date().toTimeString().slice(0, 8)), 1000);
    return () => window.clearInterval(t);
  }, []);

  const notify = (msg: string) => {
    setToastMsg(msg);
    window.setTimeout(() => setToastMsg(null), 3200);
  };

  const loadWorkspace = useCallback(async () => {
    try {
      setErrorMsg(null);
      const data = await playoutApi.getWorkspace();
      setWorkspace(data);
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadWorkspace();
  }, [loadWorkspace]);

  const runAction = async (fn: () => Promise<LabWorkspaceState>, successMessage: string) => {
    setBusy(true);
    setErrorMsg(null);
    try {
      const updated = await fn();
      setWorkspace(updated);
      notify(successMessage);
    } catch (err) {
      setErrorMsg((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const handleIngest = (formData: FormData) =>
    runAction(() => playoutApi.ingestMedia(formData), 'Medio ingestado en lab/sources.json y vod-lab/.');

  const handleRenameAsset = (payload: {
    assetId: string;
    title: string;
    slug: string;
    category: string;
    tags: string[];
    rating: ContentRating;
    durationSec?: number;
    resolution?: string;
    fps?: number;
    frameRateMode?: 'CFR' | 'VFR';
    segmentDurationSec?: number;
  }) =>
    runAction(
      () => playoutApi.renameAsset(payload),
      'Activo actualizado y vínculos sincronizados sin roturas.'
    );

  const handleNormalizeProfile = (assetIds?: string[]) =>
    runAction(
      () => playoutApi.normalizeProfile(assetIds),
      'Perfil técnico de activos normalizado al estándar del canal.'
    );

  const handleSaveCues = (
    assetId: string,
    segments: VirtualSegment[],
    nodes: CueNode[],
    hiddenRanges: HiddenRange[] = []
  ) =>
    runAction(
      () => playoutApi.saveCues(assetId, segments, nodes, hiddenRanges),
      'Nodos, segmentos y tramos ocultos guardados en lab/cues.json.'
    );

  const handleSaveProgram = (program: ProgramContainer) =>
    runAction(
      () => playoutApi.saveProgram(program),
      'Contenedor de programa guardado y cola recompilada.'
    );

  const handleSaveAdPod = (pod: AdPod) =>
    runAction(
      () => playoutApi.saveAdPod(pod),
      'Tanda comercial guardada con respaldo en ad/meta-backups/.'
    );

  const handleSaveAdConfig = (payload: {
    campaigns?: AdCampaign[];
    creatives?: AdCreative[];
    triggers?: ScteTriggerRule[];
  }) => runAction(() => playoutApi.saveAdConfig(payload), 'Configuración publicitaria SCTE-35 guardada.');

  const handleServeAdTest = (podId: string) =>
    runAction(
      () => playoutApi.serveAdTest(podId),
      'Rotación simulada: actualizados cursors.json y last-delivery.json.'
    );

  const handleSaveGrid = (slots: GridSlot[], backupLabel?: string) =>
    runAction(
      () => playoutApi.saveGrid(slots, backupLabel),
      'Parrilla guardada con respaldo y cola lineal compilada.'
    );

  const handleCompile = () =>
    runAction(
      () => playoutApi.compileSchedule(),
      'Compilación completa: schedule.json, live-now.json y .m3u8 actualizados.'
    );

  const handleSaveContingency = (payload: { loop?: LoopConfig; slateInfo?: SlateInfo }) =>
    runAction(
      () => playoutApi.saveContingency(payload),
      'Estado de contingencia / slate actualizado.'
    );

  const handleSaveSettings = (payload: {
    metadataConfig?: MetadataConfig;
    epgConfig?: EpgConfig;
  }) =>
    runAction(
      () => playoutApi.saveEngineSettings(payload),
      'Ajustes del engine guardados y cola recalculada.'
    );

  const handleRenameProject = async (payload: {
    channelName: string;
    channelSlug?: string;
    internalBaseName?: string;
    syncEpg?: boolean;
    syncSlate?: boolean;
  }) => {
    await runAction(
      () => playoutApi.renameProject(payload),
      `Nombre del proyecto actualizado a "${payload.channelName.trim()}".`
    );
    setEditingProjectName(false);
  };

  const handleCreateCheckpoint = (label: string) =>
    runAction(
      () => playoutApi.createCheckpoint(label),
      'Checkpoint completo creado en lab/checkpoints/.'
    );

  const handleRestoreBackup = (backupId: string) =>
    runAction(
      () => playoutApi.restoreBackup(backupId),
      'Respaldo restaurado y cola recompilada.'
    );

  const navGroups: Array<{
    groupLabel: string;
    items: Array<{ id: ScreenId; label: string; icon: typeof Film }>;
  }> = [
    {
      groupLabel: '1. Catálogo y Medios',
      items: [
        { id: 'ingest', label: 'Paso 1: Ingesta y Metadatos', icon: FolderPlus },
        { id: 'library', label: 'Videoteca Indexada', icon: Film },
        { id: 'marker', label: 'Paso 2: Marcador Clip Largo', icon: Scissors },
      ],
    },
    {
      groupLabel: '2. Programas y Publicidad',
      items: [
        { id: 'pods', label: 'Paso 3: Creador de Tandas', icon: Tv },
        { id: 'programs', label: 'Paso 4: Programa y SCTE-35', icon: Layers },
        { id: 'campaigns', label: 'Campañas y Triggers', icon: Radio },
      ],
    },
    {
      groupLabel: '3. Parrilla y Aire',
      items: [
        { id: 'grid', label: 'Paso 5: Parrilla Horaria', icon: CalendarClock },
        { id: 'monitor', label: 'Paso 6: Monitor .m3u8 y Cola', icon: Tv },
        { id: 'contingency', label: 'Contingencia / Loop', icon: ShieldAlert },
      ],
    },
    {
      groupLabel: '4. Sistema y Respaldos',
      items: [
        { id: 'engine', label: 'Ajustes del Engine', icon: Sliders },
        { id: 'backups', label: 'Checkpoints y As-Run', icon: History },
        { id: 'inspector', label: 'Explorador JSON (lab/)', icon: FileCode2 },
      ],
    },
  ];

  const isCatalog = activeScreen === 'ingest' || activeScreen === 'library' || activeScreen === 'marker';
  const isPrograms = activeScreen === 'pods' || activeScreen === 'programs' || activeScreen === 'campaigns';
  const isAir = activeScreen === 'grid' || activeScreen === 'monitor' || activeScreen === 'contingency';
  const isSystem = activeScreen === 'engine' || activeScreen === 'backups' || activeScreen === 'inspector';

  return (
    <div className="min-h-screen bg-[#DFE4EC] dark:bg-[#1A1E25] text-slate-900 dark:text-slate-100 flex flex-col transition-colors">
      {/* Top Broadcast Workstation Chrome */}
      <header className="border-b border-slate-300 dark:border-[#3A4252] bg-white dark:bg-[#232830] transition-colors">
        <div className="flex items-center justify-between gap-3 px-4 py-2.5">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setSidebarOpen((v) => !v)}
              className="rounded p-1.5 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-[#363D4A]"
              title="Mostrar / ocultar navegación de 4 secciones"
            >
              <Menu className="h-5 w-5" />
            </button>
            <span className="font-display text-sm sm:text-base font-semibold tracking-wide text-slate-900 dark:text-white truncate">
              {SCREEN_TITLES[activeScreen]}
            </span>
          </div>

          <div className="hidden md:block font-mono text-base font-semibold tracking-wider text-slate-800 dark:text-slate-100 tabular-nums">
            {clockStr}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <div className="hidden xl:flex items-center gap-1 rounded bg-slate-100 dark:bg-[#1A1E25] p-1 border border-slate-300 dark:border-[#3A4252]">
              <button
                type="button"
                onClick={() => setActiveScreen('ingest')}
                className={`rounded px-2.5 py-1 text-[11px] font-medium whitespace-nowrap ${
                  isCatalog
                    ? 'bg-[#3B76D8] text-white'
                    : 'text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white'
                }`}
              >
                Catálogo y Medios
              </button>
              <button
                type="button"
                onClick={() => setActiveScreen('programs')}
                className={`rounded px-2.5 py-1 text-[11px] font-medium whitespace-nowrap ${
                  isPrograms
                    ? 'bg-[#3B76D8] text-white'
                    : 'text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white'
                }`}
              >
                Programas y Publicidad
              </button>
              <button
                type="button"
                onClick={() => setActiveScreen('monitor')}
                className={`rounded px-2.5 py-1 text-[11px] font-medium whitespace-nowrap ${
                  isAir
                    ? 'bg-[#3B76D8] text-white'
                    : 'text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white'
                }`}
              >
                Parrilla y Aire
              </button>
              <button
                type="button"
                onClick={() => setActiveScreen('engine')}
                className={`rounded px-2.5 py-1 text-[11px] font-medium whitespace-nowrap ${
                  isSystem
                    ? 'bg-[#3B76D8] text-white'
                    : 'text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white'
                }`}
              >
                Sistema y Respaldos
              </button>
            </div>

            <button
              type="button"
              onClick={() => setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))}
              aria-label={theme === 'dark' ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'}
              title={theme === 'dark' ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'}
              className="inline-flex items-center gap-1.5 rounded border border-slate-300 dark:border-[#475162] bg-slate-100 dark:bg-[#2E3440] px-2.5 py-1.5 text-xs font-semibold text-slate-800 dark:text-slate-100 hover:bg-slate-200 dark:hover:bg-[#3B4252] whitespace-nowrap shrink-0 transition-colors"
            >
              {theme === 'dark' ? (
                <>
                  <Sun className="h-3.5 w-3.5 text-amber-400 shrink-0" />
                  <span>Modo Claro</span>
                </>
              ) : (
                <>
                  <Moon className="h-3.5 w-3.5 text-slate-700 shrink-0" />
                  <span>Modo Oscuro</span>
                </>
              )}
            </button>

            <button
              type="button"
              disabled={busy || loading}
              onClick={handleCompile}
              className="inline-flex items-center gap-1.5 rounded bg-amber-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} />
              Compilar Cola
            </button>
          </div>
        </div>
      </header>

      {/* Workstation Body: Collapsible 4-Section Drawer + Main Stage */}
      <div className="flex flex-1 min-h-0">
        {sidebarOpen && (
          <aside className="w-60 shrink-0 border-r border-slate-300 dark:border-[#363E4D] bg-[#F1F4F8] dark:bg-[#20252E] p-3 flex flex-col justify-between gap-4 transition-colors">
            <div className="space-y-4">
              <div className="rounded border border-slate-300 dark:border-[#363E4D] bg-white dark:bg-[#1A1E25] px-3 py-2 text-xs">
                {editingProjectName ? (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const trimmed = projectNameDraft.trim();
                      if (!trimmed || busy) return;
                      handleRenameProject({
                        channelName: trimmed,
                        syncEpg: true,
                        syncSlate: true,
                      });
                    }}
                    className="space-y-1.5"
                  >
                    <label className="block text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                      Nombre del Proyecto / Canal
                    </label>
                    <input
                      type="text"
                      autoFocus
                      maxLength={80}
                      value={projectNameDraft}
                      onChange={(e) => setProjectNameDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape') setEditingProjectName(false);
                      }}
                      placeholder="Ej. Mi Canal TV"
                      className="w-full rounded border border-slate-400 dark:border-[#475162] bg-slate-50 dark:bg-[#131820] px-2 py-1 text-xs font-semibold text-slate-900 dark:text-white focus:border-[#2F6FED] focus:outline-none"
                    />
                    <div className="flex items-center justify-end gap-1">
                      <button
                        type="button"
                        onClick={() => setEditingProjectName(false)}
                        className="inline-flex items-center gap-1 rounded border border-slate-300 dark:border-[#475162] px-2 py-0.5 text-[11px] text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-[#2E3440]"
                      >
                        <X className="h-3 w-3" />
                        Cancelar
                      </button>
                      <button
                        type="submit"
                        disabled={busy || !projectNameDraft.trim()}
                        className="inline-flex items-center gap-1 rounded bg-[#2F6FED] px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-blue-500 disabled:opacity-50"
                      >
                        <Check className="h-3 w-3" />
                        Guardar
                      </button>
                    </div>
                  </form>
                ) : (
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div
                        className="font-display font-bold text-slate-900 dark:text-white truncate"
                        title={workspace?.metadataConfig.channelName || 'PUIG'}
                      >
                        {workspace?.metadataConfig.channelName || 'PUIG'}
                      </div>
                      <div className="mt-0.5 font-mono text-[10px] text-slate-600 dark:text-slate-400 truncate">
                        Base: {workspace?.metadataConfig.internalBaseName || 'PUIG'} · FAST Linear
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={!workspace}
                      onClick={() => {
                        setProjectNameDraft(workspace?.metadataConfig.channelName || 'PUIG');
                        setEditingProjectName(true);
                      }}
                      title="Cambiar nombre del proyecto / canal"
                      aria-label="Cambiar nombre del proyecto"
                      className="rounded p-1 text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-[#2E3440] hover:text-slate-900 dark:hover:text-white shrink-0"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}
              </div>

              {navGroups.map((group) => (
                <div key={group.groupLabel} className="space-y-1">
                  <div className="px-2 text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                    {group.groupLabel}
                  </div>
                  {group.items.map((item) => {
                    const Icon = item.icon;
                    const active = activeScreen === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setActiveScreen(item.id)}
                        className={`flex w-full items-center gap-2 rounded px-2.5 py-1.5 text-left text-xs transition-colors ${
                          active
                            ? 'bg-[#2F6FED] font-semibold text-white'
                            : 'text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-[#2E3440] hover:text-slate-950 dark:hover:text-white'
                        }`}
                      >
                        <Icon className="h-3.5 w-3.5 shrink-0" />
                        <span className="truncate">{item.label}</span>
                      </button>
                    );
                  })}
                </div>
              ))}
            </div>

            {workspace && (
              <div className="rounded border border-slate-300 dark:border-[#363E4D] bg-white dark:bg-[#1A1E25] p-2.5 text-[11px] space-y-1 font-mono text-slate-600 dark:text-slate-400 tabular-nums">
                <div className="flex justify-between">
                  <span>Medios:</span>
                  <span className="text-slate-900 dark:text-slate-200">{workspace.sources.length}</span>
                </div>
                <div className="flex justify-between">
                  <span>Programas:</span>
                  <span className="text-slate-900 dark:text-slate-200">{workspace.programs.length}</span>
                </div>
                <div className="flex justify-between">
                  <span>Cola Lineal:</span>
                  <span className="text-slate-900 dark:text-slate-200">{workspace.schedule.itemCount} ítems</span>
                </div>
                <div className="flex justify-between">
                  <span>Fronteras:</span>
                  <span
                    className={
                      workspace.gridIssues.some((i) => i.severity === 'error')
                        ? 'text-red-600 dark:text-red-400'
                        : 'text-emerald-700 dark:text-emerald-400'
                    }
                  >
                    {workspace.gridIssues.some((i) => i.severity === 'error') ? 'Revisar' : ':00/:05 OK'}
                  </span>
                </div>
                <div className="flex justify-between border-t border-slate-200 dark:border-[#2B3342] pt-1 mt-1">
                  <span>Perfil:</span>
                  <span
                    className={
                      workspace.profileAudit.length > 0
                        ? 'text-amber-600 dark:text-amber-400 font-semibold'
                        : 'text-emerald-700 dark:text-emerald-400'
                    }
                    title={
                      workspace.profileAudit.length > 0
                        ? `${workspace.profileAudit.length} activo(s) fuera de perfil`
                        : 'Todos los activos coinciden con el perfil'
                    }
                  >
                    {workspace.metadataConfig.targetResolution === '1920x1080' ? '1080p' : '720p'}·
                    {workspace.metadataConfig.targetFps ?? 30} {workspace.metadataConfig.targetFrameRateMode ?? 'CFR'}·
                    {workspace.metadataConfig.hlsSegmentDurationSec}s
                    {workspace.profileAudit.length > 0 ? ` (${workspace.profileAudit.length}!)` : ''}
                  </span>
                </div>
              </div>
            )}
          </aside>
        )}

        <main className="flex-1 min-w-0 overflow-auto p-3 sm:p-4 space-y-3">
          {errorMsg && (
            <div className="flex items-center gap-2 rounded border border-red-300 dark:border-red-500/50 bg-red-50 dark:bg-red-950/60 px-3.5 py-2 text-xs text-red-800 dark:text-red-200">
              <AlertTriangle className="h-4 w-4 text-red-600 dark:text-red-400 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {toastMsg && (
            <div className="flex items-center gap-2 rounded border border-emerald-300 dark:border-emerald-500/50 bg-emerald-50 dark:bg-emerald-950/60 px-3.5 py-2 text-xs text-emerald-900 dark:text-emerald-200">
              <Check className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span>{toastMsg}</span>
            </div>
          )}

          {loading || !workspace ? (
            <div className="space-y-3">
              <div className="h-10 w-full animate-pulse rounded bg-slate-300 dark:bg-[#2E3440]" />
              <div className="h-80 w-full animate-pulse rounded bg-slate-300 dark:bg-[#2E3440]" />
            </div>
          ) : (
            <>
              {isCatalog && (
                <CatalogSection
                  state={workspace}
                  subTab={activeScreen as 'ingest' | 'library' | 'marker'}
                  onChangeSubTab={(tab) => setActiveScreen(tab)}
                  onGoNextStep={() => setActiveScreen('pods')}
                  onIngest={handleIngest}
                  onRenameAsset={handleRenameAsset}
                  onNormalizeProfile={handleNormalizeProfile}
                  onSaveCues={handleSaveCues}
                  busy={busy}
                />
              )}

              {isPrograms && (
                <ProgramsAndAdsSection
                  state={workspace}
                  subTab={activeScreen as 'pods' | 'programs' | 'campaigns'}
                  onChangeSubTab={(tab) => setActiveScreen(tab)}
                  onGoNextStep={() => setActiveScreen('grid')}
                  onSaveProgram={handleSaveProgram}
                  onSaveAdPod={handleSaveAdPod}
                  onSaveAdConfig={handleSaveAdConfig}
                  onServeAdTest={handleServeAdTest}
                  busy={busy}
                />
              )}

              {isAir && (
                <GridAndAirSection
                  state={workspace}
                  subTab={activeScreen as 'grid' | 'monitor' | 'contingency'}
                  onChangeSubTab={(tab) => setActiveScreen(tab)}
                  onSaveGrid={handleSaveGrid}
                  onCompile={handleCompile}
                  onSaveContingency={handleSaveContingency}
                  onSaveSettings={handleSaveSettings}
                  busy={busy}
                />
              )}

              {isSystem && (
                <SystemAndBackupsSection
                  state={workspace}
                  subTab={activeScreen as 'engine' | 'backups' | 'inspector'}
                  onChangeSubTab={(tab) => setActiveScreen(tab)}
                  onSaveSettings={handleSaveSettings}
                  onRenameProject={handleRenameProject}
                  onNormalizeProfile={handleNormalizeProfile}
                  onCreateCheckpoint={handleCreateCheckpoint}
                  onRestoreBackup={handleRestoreBackup}
                  onReadRawFile={(p) => playoutApi.readRawFile(p)}
                  busy={busy}
                />
              )}
            </>
          )}
        </main>
      </div>
    </div>
  );
}
