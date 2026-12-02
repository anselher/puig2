import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Clock,
  Copy,
  Lock,
  Play,
  Plus,
  RefreshCw,
  Search,
  Square,
  Trash2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type {
  GridSlot,
  LabWorkspaceState,
  LoopConfig,
  MetadataConfig,
  SlateInfo,
} from '../types/playout';
import { formatDuration } from '../utils/formatters';
import { BroadcastThumbnail } from './BroadcastThumbnail';

interface GridAndAirSectionProps {
  state: LabWorkspaceState;
  subTab: 'grid' | 'monitor' | 'contingency';
  onChangeSubTab: (tab: 'grid' | 'monitor' | 'contingency') => void;
  onGoBackToGrid?: () => void;
  onSaveGrid: (slots: GridSlot[], backupLabel?: string) => Promise<void>;
  onCompile: () => Promise<void>;
  onSaveContingency: (payload: { loop?: LoopConfig; slateInfo?: SlateInfo }) => Promise<void>;
  onSaveSettings: (payload: { metadataConfig?: MetadataConfig }) => Promise<void>;
  busy: boolean;
}

function minToClock(min: number): string {
  if (min >= 1440) return '24:00';
  const h = Math.floor(min / 60);
  const m = min % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function formatWindowSpan(min: number): string {
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (h === 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}

function snap5(min: number): number {
  return Math.round(min / 5) * 5;
}

export const GridAndAirSection: React.FC<GridAndAirSectionProps> = ({
  state,
  subTab,
  onChangeSubTab,
  onSaveGrid,
  onCompile,
  onSaveContingency,
  onSaveSettings,
  busy,
}) => {
  // === GRID EDITOR (Screen 05) ===
  const [draftGrid, setDraftGrid] = useState<GridSlot[]>(state.grid);
  const [windowStartMin, setWindowStartMin] = useState<number>(() => {
    const h = new Date().getHours();
    return Math.min(1320, Math.floor(h / 2) * 2 * 60);
  });
  const [windowDurationMin, setWindowDurationMin] = useState<number>(120);
  const nleTrackRef = React.useRef<HTMLDivElement | null>(null);
  const [selectedSlotId, setSelectedSlotId] = useState<string>(state.grid[0]?.id ?? '');
  const [progDurFilter, setProgDurFilter] = useState<'all' | 'long' | 5 | 15 | 30 | 60>('all');
  const [progSearch, setProgSearch] = useState('');
  const [insertStartTime, setInsertStartTime] = useState(() => `${String(new Date().getHours()).padStart(2, '0')}:00`);

  const [snapBoundaries, setSnapBoundaries] = useState(state.metadataConfig.enforceFiveMinBoundaries);
  const [preventOverlaps, setPreventOverlaps] = useState(state.metadataConfig.preventOverlaps ?? true);
  const [autoFillSlate, setAutoFillSlate] = useState(state.metadataConfig.autoFillGapsWithSlate ?? true);

  useEffect(() => {
    setDraftGrid(state.grid);
    if (!state.grid.some((s) => s.id === selectedSlotId)) {
      setSelectedSlotId(state.grid[0]?.id ?? '');
    }
  }, [state.grid]);

  // === MONITOR & LIVE CLOCK (Screen 06) ===
  const [nowTick, setNowTick] = useState(() => new Date());
  const [copiedUrl, setCopiedUrl] = useState(false);
  const [vuLevel, setVuLevel] = useState(14);

  useEffect(() => {
    const t = window.setInterval(() => {
      setNowTick(new Date());
      setVuLevel(11 + Math.floor(Math.random() * 6));
    }, 850);
    return () => window.clearInterval(t);
  }, []);

  // === CONTINGENCY ===
  const [draftLoop, setDraftLoop] = useState<LoopConfig>(state.loop);
  const [draftSlate, setDraftSlate] = useState<SlateInfo>(state.slateInfo);
  const [loopPickAssetId, setLoopPickAssetId] = useState(state.sources[0]?.id ?? '');

  useEffect(() => {
    setDraftLoop(state.loop);
    setDraftSlate(state.slateInfo);
  }, [state.loop, state.slateInfo]);

  const windowEndMin = Math.min(1440, windowStartMin + windowDurationMin);
  const activeSpanMin = Math.max(30, windowEndMin - windowStartMin);

  const setTimelineWindow = (nextStart: number, nextDuration: number) => {
    const dur = Math.max(30, Math.min(1440, snap5(nextDuration)));
    const start = Math.max(0, Math.min(1440 - dur, snap5(nextStart)));
    setWindowDurationMin(dur);
    setWindowStartMin(start);
  };

  const zoomTimelineAroundCenter = (nextDuration: number) => {
    const center = windowStartMin + activeSpanMin / 2;
    const dur = Math.max(30, Math.min(1440, snap5(nextDuration)));
    setTimelineWindow(center - dur / 2, dur);
  };

  const startNleDrag = (mode: 'pan' | 'left' | 'right', clientX: number) => {
    const trackEl = nleTrackRef.current;
    if (!trackEl) return;
    const rect = trackEl.getBoundingClientRect();
    if (rect.width <= 0) return;

    const initStart = windowStartMin;
    const initDur = activeSpanMin;
    const initEnd = initStart + initDur;

    const onMove = (ev: PointerEvent) => {
      const deltaMin = ((ev.clientX - clientX) / rect.width) * 1440;
      if (mode === 'pan') {
        const nextStart = Math.max(0, Math.min(1440 - initDur, snap5(initStart + deltaMin)));
        setWindowStartMin(nextStart);
      } else if (mode === 'left') {
        const nextStart = Math.max(0, Math.min(initEnd - 30, snap5(initStart + deltaMin)));
        setWindowStartMin(nextStart);
        setWindowDurationMin(initEnd - nextStart);
      } else {
        const nextEnd = Math.min(1440, Math.max(initStart + 30, snap5(initEnd + deltaMin)));
        setWindowDurationMin(nextEnd - initStart);
      }
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const rulerTickStepMin =
    activeSpanMin <= 45
      ? 5
      : activeSpanMin <= 150
        ? 10
        : activeSpanMin <= 240
          ? 20
          : activeSpanMin <= 480
            ? 30
            : activeSpanMin <= 840
              ? 60
              : 120;

  const rulerTicks = useMemo(() => {
    const ticks: number[] = [];
    const firstTick = Math.ceil(windowStartMin / rulerTickStepMin) * rulerTickStepMin;
    for (let m = firstTick; m <= windowEndMin; m += rulerTickStepMin) {
      ticks.push(m);
    }
    return ticks;
  }, [windowStartMin, windowEndMin, rulerTickStepMin]);

  const zoomSliderValue = useMemo(() => {
    const clamped = Math.max(30, Math.min(1440, activeSpanMin));
    return Math.round((Math.log(clamped / 1440) / Math.log(30 / 1440)) * 100);
  }, [activeSpanMin]);

  const visibleWindowSlots = useMemo(
    () => draftGrid.filter((s) => s.endMin > windowStartMin && s.startMin < windowEndMin),
    [draftGrid, windowStartMin, windowEndMin]
  );

  const selectedSlot = useMemo(
    () => draftGrid.find((s) => s.id === selectedSlotId) ?? visibleWindowSlots[0] ?? draftGrid[0],
    [draftGrid, visibleWindowSlots, selectedSlotId]
  );

  const scheduleProgramAtTime = (programId: string) => {
    const prog = state.programs.find((p) => p.id === programId);
    if (!prog) return;
    const match = /^(\d{2}):(\d{2})$/.exec(insertStartTime.trim());
    if (!match) return;
    let startMin = Number(match[1]) * 60 + Number(match[2]);
    if (snapBoundaries) {
      startMin = Math.round(startMin / 5) * 5;
    }
    const endMin = Math.min(1440, startMin + prog.targetMinutes);
    const nextSlot: GridSlot = {
      id: `slot-${Date.now().toString().slice(-5)}`,
      startTime: minToClock(startMin),
      endTime: minToClock(endMin),
      startMin,
      endMin,
      durationMin: endMin - startMin,
      programId: prog.id,
      programTitle: prog.title,
      category: prog.category,
      rating: prog.rating,
    };

    setDraftGrid((prev) => {
      const cleaned = preventOverlaps
        ? prev.filter((s) => s.endMin <= startMin || s.startMin >= endMin)
        : prev;
      return [...cleaned, nextSlot].sort((a, b) => a.startMin - b.startMin);
    });
    setSelectedSlotId(nextSlot.id);
    setInsertStartTime(minToClock(endMin === 1440 ? 0 : endMin));
  };

  const autoFillAllGaps = () => {
    const sorted = [...draftGrid].sort((a, b) => a.startMin - b.startMin);
    const fallbackProg = state.programs.find((p) => p.targetMinutes === 30) ?? state.programs[0];
    const microProg = state.programs.find((p) => p.targetMinutes === 5) ?? fallbackProg;
    if (!fallbackProg || !microProg) return;

    const filled: GridSlot[] = [];
    let cursor = 0;

    for (const slot of sorted) {
      if (slot.startMin > cursor) {
        let gapCursor = cursor;
        while (gapCursor < slot.startMin) {
          const diff = slot.startMin - gapCursor;
          const pick = diff >= fallbackProg.targetMinutes ? fallbackProg : microProg;
          const step = Math.min(diff, pick.targetMinutes);
          filled.push({
            id: `slot-fill-${gapCursor}`,
            startTime: minToClock(gapCursor),
            endTime: minToClock(gapCursor + step),
            startMin: gapCursor,
            endMin: gapCursor + step,
            durationMin: step,
            programId: pick.id,
            programTitle: pick.title,
            category: pick.category,
            rating: pick.rating,
          });
          gapCursor += step;
        }
      }
      filled.push(slot);
      cursor = Math.max(cursor, slot.endMin);
    }

    while (cursor < 1440) {
      const diff = 1440 - cursor;
      const pick = diff >= fallbackProg.targetMinutes ? fallbackProg : microProg;
      const step = Math.min(diff, pick.targetMinutes);
      filled.push({
        id: `slot-fill-${cursor}`,
        startTime: minToClock(cursor),
        endTime: minToClock(cursor + step),
        startMin: cursor,
        endMin: cursor + step,
        durationMin: step,
        programId: pick.id,
        programTitle: pick.title,
        category: pick.category,
        rating: pick.rating,
      });
      cursor += step;
    }

    setDraftGrid(filled);
  };

  const liveClockStr = nowTick.toTimeString().slice(0, 8);
  const liveSecOfDay = nowTick.getHours() * 3600 + nowTick.getMinutes() * 60 + nowTick.getSeconds();
  const liveMinOfDay = Math.floor(liveSecOfDay / 60);

  const activeQueueIndex = useMemo(() => {
    if (state.loop.active || state.schedule.queue.length === 0) return -1;
    const idx = state.schedule.queue.findIndex(
      (q) => liveSecOfDay >= q.startSecOfDay && liveSecOfDay < q.endSecOfDay
    );
    return idx >= 0 ? idx : 0;
  }, [state.schedule.queue, state.loop.active, liveSecOfDay]);

  const activeQueueItem = activeQueueIndex >= 0 ? state.schedule.queue[activeQueueIndex] : null;
  const activeAsset = useMemo(
    () => state.sources.find((a) => a.id === activeQueueItem?.assetId),
    [state.sources, activeQueueItem?.assetId]
  );

  // Show a focused window of the compiled queue around the currently playing item (like Screen 06)
  const queueWindowItems = useMemo(() => {
    const q = state.schedule.queue;
    if (q.length === 0) return [];
    const start = Math.max(0, activeQueueIndex);
    return q.slice(start, start + 30);
  }, [state.schedule.queue, activeQueueIndex]);

  const nextBoundaryMin = Math.ceil((liveMinOfDay + 0.1) / 30) * 30;
  const fullHlsUrl = `${window.location.origin}/api/hls/live.m3u8`;

  const copyHlsUrl = () => {
    navigator.clipboard?.writeText(fullHlsUrl);
    setCopiedUrl(true);
    window.setTimeout(() => setCopiedUrl(false), 1800);
  };

  const errorCount = state.gridIssues.filter((i) => i.severity === 'error').length;

  return (
    <div className="space-y-3">
      {/* Contextual Step Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded bg-white dark:bg-[#363D4A] px-4 py-2 text-xs text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-[#475162] transition-colors">
        {subTab === 'grid' && (
          <>
            <div className="flex flex-wrap items-center gap-2.5">
              <span className="font-semibold text-slate-950 dark:text-white">
                Paso 5 de 6: Parrilla Diaria y Fronteras :00 / :05
              </span>
              <span className="text-slate-400">|</span>
              <span className="font-mono text-amber-700 dark:text-amber-300 tabular-nums">Reloj: {liveClockStr}</span>
              <span className="text-slate-400">|</span>
              <span>Canal: {state.metadataConfig.channelName}</span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={autoFillAllGaps}
                className="rounded bg-slate-600 dark:bg-[#4E5768] px-3 py-1.5 font-semibold text-white hover:bg-slate-700 dark:hover:bg-slate-600"
              >
                Completar Huecos 24h
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={async () => {
                  await onSaveSettings({
                    metadataConfig: {
                      ...state.metadataConfig,
                      enforceFiveMinBoundaries: snapBoundaries,
                      preventOverlaps,
                      autoFillGapsWithSlate: autoFillSlate,
                    },
                  });
                  await onSaveGrid(draftGrid, 'Snapshot desde Editor de Parrilla');
                }}
                className="rounded bg-[#2F6FED] px-3 py-1.5 font-semibold text-white hover:bg-blue-500 disabled:opacity-50"
              >
                Guardar Parrilla
              </button>
              <button
                type="button"
                onClick={() => onChangeSubTab('monitor')}
                className="rounded bg-[#2E8B57] px-3 py-1.5 font-semibold text-white hover:bg-emerald-600"
              >
                Siguiente: Monitor .m3u8 en Vivo
              </button>
            </div>
          </>
        )}

        {subTab === 'monitor' && (
          <>
            <div className="flex flex-wrap items-center gap-3">
              <span className="font-semibold text-slate-950 dark:text-white">
                Paso 6 de 6: Compilación Lineal y Salida HLS
              </span>
              <span className="inline-flex items-center gap-1.5 rounded bg-red-100 dark:bg-red-600/20 border border-red-400 dark:border-red-500/40 px-2 py-0.5 font-mono font-bold text-red-700 dark:text-red-300">
                <span className="h-2 w-2 rounded-full bg-red-500 animate-pulse" />
                {state.loop.active ? 'CONTINGENCIA LOOP' : 'ON AIR'} · {state.metadataConfig.channelName}
              </span>
              <span className="font-mono text-slate-600 dark:text-slate-300 tabular-nums">{liveClockStr}</span>
              <span className="rounded bg-slate-100 dark:bg-[#232830] border border-slate-300 dark:border-[#475162] px-2 py-0.5 font-mono text-[11px] text-slate-700 dark:text-slate-200">
                {state.metadataConfig.targetResolution || '1280x720'} · {state.metadataConfig.targetFps ?? 30}fps{' '}
                {state.metadataConfig.targetFrameRateMode || 'CFR'} · {state.metadataConfig.hlsSegmentDurationSec}s
              </span>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={onCompile}
                className="inline-flex items-center gap-1.5 rounded bg-[#2F6FED] px-3 py-1.5 font-semibold text-white hover:bg-blue-500 disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${busy ? 'animate-spin' : ''}`} />
                Recompilar Cola
              </button>
              <button
                type="button"
                onClick={() => onChangeSubTab('grid')}
                className="rounded bg-slate-600 dark:bg-[#4E5768] px-3 py-1.5 font-semibold text-white hover:bg-slate-700 dark:hover:bg-slate-600"
              >
                Volver a Parrilla
              </button>
            </div>
          </>
        )}

        {subTab === 'contingency' && (
          <>
            <div className="flex items-center gap-2">
              <span className="font-semibold text-slate-950 dark:text-white">
                Contingencia y Loop de Emergencia (lab/loop.json)
              </span>
              <span className="text-slate-400">|</span>
              <span
                className={
                  state.loop.active
                    ? 'font-bold text-red-600 dark:text-red-400'
                    : 'text-emerald-700 dark:text-emerald-400 font-semibold'
                }
              >
                {state.loop.active ? 'LOOP ACTIVO' : 'EMISIÓN LINEAL NORMAL'}
              </span>
            </div>
            <button
              type="button"
              disabled={busy}
              onClick={() => onSaveContingency({ loop: { ...draftLoop, active: !draftLoop.active } })}
              className={`inline-flex items-center gap-1.5 rounded px-3.5 py-1.5 font-semibold text-white ${
                draftLoop.active ? 'bg-[#2E8B57] hover:bg-emerald-600' : 'bg-red-600 hover:bg-red-500'
              }`}
            >
              {draftLoop.active ? <Play className="h-3.5 w-3.5" /> : <Square className="h-3.5 w-3.5" />}
              {draftLoop.active ? 'Volver a Parrilla Lineal' : 'Activar Loop de Emergencia'}
            </button>
          </>
        )}
      </div>

      {/* SCREEN 5: TV GRID SCHEDULER (05_tvgrid) */}
      {subTab === 'grid' && (
        <div className="space-y-3">
          {/* Daily Clock Timeline with NLE Zoom & Pan Navigator */}
          <div className="overflow-hidden rounded border border-slate-300 dark:border-[#434C5E] bg-[#ECEFF4] dark:bg-[#1B212C] text-slate-900 dark:text-slate-100">
            <div className="flex flex-wrap items-center justify-between gap-2 bg-[#CBD5E1] dark:bg-[#434B58] px-3.5 py-2 text-xs font-semibold text-slate-900 dark:text-white border-b border-slate-300 dark:border-transparent">
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="uppercase tracking-wide">
                  Línea de Tiempo Diaria ({minToClock(windowStartMin)} – {minToClock(windowEndMin)})
                </span>
                <select
                  value={Math.floor(windowStartMin / 120) * 2}
                  onChange={(e) => setTimelineWindow(Number(e.target.value) * 60, activeSpanMin)}
                  className="rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-[#2E3440] px-2 py-0.5 font-mono text-xs text-slate-900 dark:text-white"
                  title="Ir rápido a una franja horaria"
                >
                  {[0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22].map((h) => (
                    <option key={h} value={h}>
                      Ir a {String(h).padStart(2, '0')}:00
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => {
                    const nowMin = nowTick.getHours() * 60 + nowTick.getMinutes();
                    setTimelineWindow(nowMin - activeSpanMin / 2, activeSpanMin);
                  }}
                  className="inline-flex items-center gap-1 rounded border border-slate-400 dark:border-slate-500 bg-white/80 dark:bg-[#2E3440] px-2 py-0.5 text-[11px] font-semibold text-slate-800 dark:text-slate-100 hover:bg-white dark:hover:bg-[#3A4252]"
                  title="Centrar línea de tiempo en la hora actual"
                >
                  <Clock className="h-3 w-3 text-[#2F6FED]" />
                  Ahora
                </button>
              </div>
              {errorCount === 0 ? (
                <span className="rounded bg-[#2E8B57] px-2.5 py-0.5 font-mono text-xs text-white">
                  Ventana {formatWindowSpan(activeSpanMin)} (:00/:05 OK)
                </span>
              ) : (
                <span className="rounded bg-red-600 px-2.5 py-0.5 font-mono text-xs text-white">
                  {errorCount} Error(es) de Frontera
                </span>
              )}
            </div>

            <div className="bg-[#E5E9F0] dark:bg-[#161B24] p-4 space-y-2.5">
              {/* Dynamic Ruler Ticks */}
              <div className="relative h-5 font-mono text-[11px] text-slate-800 dark:text-slate-200 tabular-nums border-b border-slate-400 dark:border-slate-600">
                {rulerTicks.map((tickMin) => {
                  const pct = ((tickMin - windowStartMin) / activeSpanMin) * 100;
                  const alignClass =
                    pct < 3 ? 'translate-x-0' : pct > 97 ? '-translate-x-full' : '-translate-x-1/2';
                  return (
                    <div
                      key={tickMin}
                      style={{ left: `${pct}%` }}
                      className={`absolute bottom-0 flex flex-col items-center ${alignClass}`}
                    >
                      <span className="leading-none pb-1">{minToClock(tickMin)}</span>
                      <span className="h-1 w-px bg-slate-500 dark:bg-slate-400" />
                    </div>
                  );
                })}
                {liveMinOfDay >= windowStartMin && liveMinOfDay <= windowEndMin && (
                  <span
                    style={{ left: `${((liveMinOfDay - windowStartMin) / activeSpanMin) * 100}%` }}
                    className="-translate-x-1/2 absolute -top-0.5 z-10 rounded bg-[#2F6FED] px-1.5 py-0.5 text-[10px] font-bold text-white shadow"
                  >
                    {liveClockStr}
                  </span>
                )}
              </div>

              {/* Main Timeline Strip */}
              <div className="relative h-28 w-full rounded border border-slate-400 dark:border-slate-700 bg-[#D8DEE9] dark:bg-[#11151C] overflow-hidden">
                {/* Subtle vertical ruler guides */}
                {rulerTicks.map((tickMin) => {
                  const pct = ((tickMin - windowStartMin) / activeSpanMin) * 100;
                  return (
                    <div
                      key={`guide-${tickMin}`}
                      style={{ left: `${pct}%` }}
                      className="pointer-events-none absolute top-0 bottom-0 w-px bg-slate-400/25 dark:bg-slate-600/25"
                    />
                  );
                })}

                {/* Live Playhead Line */}
                {liveMinOfDay >= windowStartMin && liveMinOfDay <= windowEndMin && (
                  <div
                    style={{ left: `${((liveMinOfDay - windowStartMin) / activeSpanMin) * 100}%` }}
                    className="pointer-events-none absolute top-0 bottom-0 z-20 w-0.5 bg-[#2F6FED]"
                  />
                )}

                {visibleWindowSlots.map((slot, idx) => {
                  const clampedStart = Math.max(windowStartMin, slot.startMin);
                  const clampedEnd = Math.min(windowEndMin, slot.endMin);
                  const leftPct = ((clampedStart - windowStartMin) / activeSpanMin) * 100;
                  const widthPct = Math.max(0.8, ((clampedEnd - clampedStart) / activeSpanMin) * 100);
                  const isSel = slot.id === selectedSlot?.id;
                  const isNarrow = widthPct < 9;
                  const bgCls =
                    idx % 3 === 0
                      ? 'bg-[#3C74B1] border-[#254A73]'
                      : idx % 3 === 1
                        ? 'bg-[#2C8894] border-[#1D5E66]'
                        : 'bg-[#123A5C] border-[#0A2236]';

                  const prog = state.programs.find((p) => p.id === slot.programId);
                  const firstAsset = state.sources.find((a) =>
                    prog?.items.some((i) => i.assetId === a.id)
                  );

                  return (
                    <button
                      key={slot.id}
                      type="button"
                      onClick={() => setSelectedSlotId(slot.id)}
                      style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                      title={`${slot.startTime}–${slot.endTime}: ${slot.programTitle} (${slot.durationMin}m)`}
                      className={`absolute top-1.5 bottom-1.5 rounded border p-1.5 text-left text-white flex flex-col justify-between overflow-hidden transition-colors ${bgCls} ${
                        isSel ? 'ring-2 ring-amber-400 z-10' : ''
                      }`}
                    >
                      <div className="flex items-start justify-between gap-1 text-[11px] font-semibold leading-tight">
                        <span className={isNarrow ? 'truncate text-[10px]' : 'line-clamp-2'}>
                          {isNarrow
                            ? slot.programTitle
                            : `${slot.startTime}–${slot.endTime}: ${slot.programTitle} (${slot.durationMin}m) | ${slot.rating}`}
                        </span>
                        {!isNarrow && <Lock className="h-3 w-3 shrink-0 opacity-80" />}
                      </div>
                      {!isNarrow && (
                        <div className="flex items-end justify-between gap-1">
                          <BroadcastThumbnail
                            asset={firstAsset}
                            compact
                            className="h-8 w-14 rounded border border-black/30 shrink-0"
                          />
                          <span className="font-mono text-[10px] text-white/90 truncate">
                            Cierre exacto {slot.endTime}:00
                          </span>
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>

              {/* NLE Navigator Bar: 24h Overview Scrollbar + Zoom Handles + Controls */}
              <div className="rounded border border-slate-300 dark:border-[#323A49] bg-[#DCE2EC] dark:bg-[#11151C] p-2 space-y-2 select-none">
                {/* 24h Overview Minimap & Draggable/Resizable Viewport Thumb */}
                <div
                  ref={nleTrackRef}
                  onPointerDown={(e) => {
                    if (e.target !== e.currentTarget) return;
                    const rect = e.currentTarget.getBoundingClientRect();
                    const clickMin = ((e.clientX - rect.left) / rect.width) * 1440;
                    setTimelineWindow(clickMin - activeSpanMin / 2, activeSpanMin);
                  }}
                  className="relative h-7 w-full rounded border border-slate-400/80 dark:border-slate-700 bg-slate-300/80 dark:bg-[#0B0E14] cursor-pointer overflow-hidden"
                  title="Arrastra la barra central para mover horarios o los extremos para encoger/aumentar el zoom"
                >
                  {/* 24h hour markers */}
                  {[0, 3, 6, 9, 12, 15, 18, 21].map((h) => (
                    <div
                      key={h}
                      style={{ left: `${(h / 24) * 100}%` }}
                      className="pointer-events-none absolute top-0 bottom-0 border-l border-slate-400/50 dark:border-slate-700/70 pl-1 text-[9px] font-mono text-slate-600 dark:text-slate-500 leading-none pt-0.5"
                    >
                      {String(h).padStart(2, '0')}h
                    </div>
                  ))}

                  {/* Mini overview blocks for all scheduled slots */}
                  {draftGrid.map((slot, idx) => (
                    <div
                      key={`mini-${slot.id}`}
                      style={{
                        left: `${(slot.startMin / 1440) * 100}%`,
                        width: `${Math.max(0.3, ((slot.endMin - slot.startMin) / 1440) * 100)}%`,
                      }}
                      className={`pointer-events-none absolute bottom-1 h-2 rounded-[1px] opacity-75 ${
                        idx % 3 === 0 ? 'bg-[#3C74B1]' : idx % 3 === 1 ? 'bg-[#2C8894]' : 'bg-[#1F5688]'
                      }`}
                    />
                  ))}

                  {/* Live clock line on 24h overview */}
                  <div
                    style={{ left: `${(liveMinOfDay / 1440) * 100}%` }}
                    className="pointer-events-none absolute top-0 bottom-0 w-0.5 bg-[#2F6FED] z-10"
                  />

                  {/* Draggable & Resizable Viewport Thumb */}
                  <div
                    style={{
                      left: `${(windowStartMin / 1440) * 100}%`,
                      width: `${Math.max(2.1, (activeSpanMin / 1440) * 100)}%`,
                    }}
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      startNleDrag('pan', e.clientX);
                    }}
                    className="absolute top-0 bottom-0 z-20 flex items-center justify-between rounded border-2 border-[#2F6FED] bg-[#2F6FED]/20 dark:bg-[#2F6FED]/25 cursor-grab active:cursor-grabbing shadow-sm"
                  >
                    {/* Left Resize Handle */}
                    <div
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        startNleDrag('left', e.clientX);
                      }}
                      className="h-full w-2.5 shrink-0 cursor-ew-resize bg-[#2F6FED] hover:bg-blue-400 flex items-center justify-center"
                      title="Arrastra para ajustar inicio de ventana"
                    >
                      <span className="h-3 w-0.5 rounded bg-white/90" />
                    </div>

                    <span className="pointer-events-none truncate px-1 font-mono text-[9px] font-bold text-slate-900 dark:text-white">
                      {activeSpanMin < 1440
                        ? `${minToClock(windowStartMin)}–${minToClock(windowEndMin)}`
                        : '24h Completo'}
                    </span>

                    {/* Right Resize Handle */}
                    <div
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        startNleDrag('right', e.clientX);
                      }}
                      className="h-full w-2.5 shrink-0 cursor-ew-resize bg-[#2F6FED] hover:bg-blue-400 flex items-center justify-center"
                      title="Arrastra para ajustar fin de ventana"
                    >
                      <span className="h-3 w-0.5 rounded bg-white/90" />
                    </div>
                  </div>
                </div>

                {/* Zoom Presets + NLE Zoom Slider */}
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <div className="flex flex-wrap items-center gap-1">
                    <span className="font-semibold text-slate-700 dark:text-slate-300 mr-1">Escala:</span>
                    {[
                      { label: '30m', min: 30 },
                      { label: '1h', min: 60 },
                      { label: '2h', min: 120 },
                      { label: '4h', min: 240 },
                      { label: '8h', min: 480 },
                      { label: '12h', min: 720 },
                      { label: '24h', min: 1440 },
                    ].map((preset) => {
                      const active = activeSpanMin === preset.min;
                      return (
                        <button
                          key={preset.label}
                          type="button"
                          onClick={() => zoomTimelineAroundCenter(preset.min)}
                          className={`rounded px-2 py-0.5 font-mono font-semibold transition-colors ${
                            active
                              ? 'bg-[#2F6FED] text-white'
                              : 'bg-white dark:bg-[#1E2430] text-slate-700 dark:text-slate-300 border border-slate-300 dark:border-slate-600 hover:bg-slate-100 dark:hover:bg-[#2A3242]'
                          }`}
                        >
                          {preset.label}
                        </button>
                      );
                    })}
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => zoomTimelineAroundCenter(Math.min(1440, activeSpanMin * 1.5))}
                      disabled={activeSpanMin >= 1440}
                      className="rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-[#1E2430] p-1 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#2A3242] disabled:opacity-40"
                      title="Encoger timeline (ver más horas)"
                    >
                      <ZoomOut className="h-3.5 w-3.5" />
                    </button>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={zoomSliderValue}
                      onChange={(e) => {
                        const pct = Number(e.target.value);
                        const nextDur = Math.round((1440 * Math.pow(30 / 1440, pct / 100)) / 5) * 5;
                        zoomTimelineAroundCenter(nextDur);
                      }}
                      className="w-28 sm:w-36 accent-[#2F6FED] cursor-pointer"
                      title="Desliza para encoger (24h) o aumentar (30m) el zoom del timeline"
                    />
                    <button
                      type="button"
                      onClick={() => zoomTimelineAroundCenter(Math.max(30, activeSpanMin / 1.5))}
                      disabled={activeSpanMin <= 30}
                      className="rounded border border-slate-300 dark:border-slate-600 bg-white dark:bg-[#1E2430] p-1 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-[#2A3242] disabled:opacity-40"
                      title="Aumentar zoom (ver más detalle)"
                    >
                      <ZoomIn className="h-3.5 w-3.5" />
                    </button>
                    <span className="font-mono text-[11px] font-semibold text-slate-700 dark:text-slate-300 min-w-[54px] text-right tabular-nums">
                      {formatWindowSpan(activeSpanMin)}
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* Bottom Split: Ready Programs Catalog + Grid Boundary Validation */}
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-12 items-stretch">
            {/* Ready Programs Catalog */}
            <div className="lg:col-span-7 overflow-hidden rounded border border-slate-300 dark:border-[#434C5E] bg-[#ECEFF4] dark:bg-[#1B212C] text-slate-900 dark:text-slate-100">
              <div className="flex items-center justify-between bg-[#CBD5E1] dark:bg-[#434B58] px-3.5 py-2 text-xs font-semibold tracking-wide text-slate-900 dark:text-white uppercase border-b border-slate-300 dark:border-transparent">
                <span>Catálogo de Programas Listos</span>
              </div>

              <div className="p-3 space-y-2.5 text-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <label className="flex items-center gap-1.5">
                    <span className="font-semibold text-slate-700 dark:text-slate-300">Duración:</span>
                    <select
                      value={progDurFilter}
                      onChange={(e) => {
                        const v = e.target.value;
                        setProgDurFilter(v === 'all' || v === 'long' ? v : (Number(v) as 5 | 15 | 30 | 60));
                      }}
                      className="rounded border border-slate-400 dark:border-[#3A4354] bg-slate-100 dark:bg-[#131820] px-2 py-1 text-slate-900 dark:text-slate-100"
                    >
                      <option value="all">Todas las duraciones</option>
                      <option value={5}>5m</option>
                      <option value={15}>15m</option>
                      <option value={30}>30m</option>
                      <option value={60}>60m</option>
                      <option value="long">&gt; 60m (Largos)</option>
                    </select>
                  </label>

                  <div className="relative flex-1 min-w-[140px]">
                    <input
                      type="text"
                      value={progSearch}
                      onChange={(e) => setProgSearch(e.target.value)}
                      placeholder="Buscar programa..."
                      className="w-full rounded border border-slate-400 dark:border-[#3A4354] bg-white dark:bg-[#131820] px-2.5 py-1 pr-7 text-slate-900 dark:text-slate-100"
                    />
                    <Search className="pointer-events-none absolute right-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500 dark:text-slate-400" />
                  </div>

                  <label className="flex items-center gap-1.5">
                    <span className="font-semibold text-slate-700 dark:text-slate-300">Inicio:</span>
                    <input
                      type="time"
                      step={300}
                      value={insertStartTime}
                      onChange={(e) => setInsertStartTime(e.target.value)}
                      className="rounded border border-slate-400 dark:border-[#3A4354] bg-white dark:bg-[#131820] px-2 py-1 font-mono text-slate-900 dark:text-slate-100"
                    />
                  </label>
                </div>

                <div className="max-h-[260px] overflow-auto divide-y divide-slate-300 dark:divide-[#2B3342] rounded border border-slate-300 dark:border-[#333C4D] bg-white dark:bg-[#131820]">
                  {state.programs
                    .filter((p) =>
                      progDurFilter === 'all'
                        ? true
                        : progDurFilter === 'long'
                          ? p.targetMinutes > 60
                          : p.targetMinutes === progDurFilter
                    )
                    .filter((p) => p.title.toLowerCase().includes(progSearch.toLowerCase()))
                    .map((prog) => {
                      const isScheduled = draftGrid.some((s) => s.programId === prog.id);
                      const firstAsset = state.sources.find((a) =>
                        prog.items.some((i) => i.assetId === a.id)
                      );
                      const podCount = prog.items.filter((i) => i.itemType === 'ad_pod').length;
                      return (
                        <div key={prog.id} className="flex items-center justify-between gap-2 px-3 py-2">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <BroadcastThumbnail
                              asset={firstAsset}
                              compact
                              className="h-9 w-16 rounded border border-slate-400 dark:border-slate-600 shrink-0"
                            />
                            <div className="min-w-0">
                              <div className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                                {prog.title} ({prog.targetMinutes}m | {prog.rating} | {podCount} Tandas)
                              </div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                                {isScheduled ? 'programado en parrilla' : 'disponible'} · relleno +{prog.fillerDurationSec}s
                              </div>
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => scheduleProgramAtTime(prog.id)}
                            className="inline-flex items-center gap-1 rounded border border-slate-500 bg-[#626C7C] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-slate-700 shrink-0"
                          >
                            <Plus className="h-3 w-3" />
                            Programar @ {insertStartTime}
                          </button>
                        </div>
                      );
                    })}
                </div>
              </div>
            </div>

            {/* Grid Boundary & Clock Validation */}
            <div className="lg:col-span-5 overflow-hidden rounded border border-slate-300 dark:border-[#434C5E] bg-[#ECEFF4] dark:bg-[#1B212C] text-slate-900 dark:text-slate-100 flex flex-col">
              <div className="flex items-center justify-between bg-[#CBD5E1] dark:bg-[#434B58] px-3.5 py-2 text-xs font-semibold tracking-wide text-slate-900 dark:text-white uppercase border-b border-slate-300 dark:border-transparent">
                <span>Validación de Fronteras y Reloj</span>
              </div>

              <div className="p-4 space-y-3 text-xs flex-1 flex flex-col justify-between">
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-800 dark:text-slate-200">
                      Ajustar a Fronteras :00 / :05:
                    </span>
                    <button
                      type="button"
                      onClick={() => setSnapBoundaries((v) => !v)}
                      className={`rounded-full px-3 py-0.5 text-[11px] font-bold text-white ${
                        snapBoundaries ? 'bg-[#2F6FED]' : 'bg-slate-500'
                      }`}
                    >
                      {snapBoundaries ? 'ON' : 'OFF'}
                    </button>
                  </div>

                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-800 dark:text-slate-200">Prevenir Solapamientos:</span>
                    <button
                      type="button"
                      onClick={() => setPreventOverlaps((v) => !v)}
                      className={`rounded-full px-3 py-0.5 text-[11px] font-bold text-white ${
                        preventOverlaps ? 'bg-[#2F6FED]' : 'bg-slate-500'
                      }`}
                    >
                      {preventOverlaps ? 'ON' : 'OFF'}
                    </button>
                  </div>

                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-slate-800 dark:text-slate-200">
                      Auto-Rellenar Huecos con Slate:
                    </span>
                    <button
                      type="button"
                      onClick={() => setAutoFillSlate((v) => !v)}
                      className={`rounded-full px-3 py-0.5 text-[11px] font-bold text-white ${
                        autoFillSlate ? 'bg-[#2F6FED]' : 'bg-slate-500'
                      }`}
                    >
                      {autoFillSlate ? 'ON' : 'OFF'}
                    </button>
                  </div>

                  {selectedSlot && (
                    <div className="rounded border border-slate-300 dark:border-[#333C4D] bg-white dark:bg-[#131820] p-2.5 space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-slate-900 dark:text-slate-100">
                          Bloque: {selectedSlot.startTime} – {selectedSlot.endTime} ({selectedSlot.durationMin}m)
                        </span>
                        <button
                          type="button"
                          onClick={() => setDraftGrid((prev) => prev.filter((s) => s.id !== selectedSlot.id))}
                          className="inline-flex items-center gap-1 rounded bg-red-50 dark:bg-red-950/50 px-2 py-0.5 text-[11px] font-semibold text-red-700 dark:text-red-300 hover:bg-red-100 dark:hover:bg-red-900/60"
                        >
                          <Trash2 className="h-3 w-3" />
                          Quitar
                        </button>
                      </div>
                      <div className="text-[11px] text-slate-600 dark:text-slate-400">{selectedSlot.programTitle}</div>
                    </div>
                  )}

                  {state.gridIssues.length > 0 && (
                    <div className="max-h-24 overflow-auto space-y-1">
                      {state.gridIssues.slice(0, 3).map((iss) => (
                        <div key={iss.id} className="flex items-center gap-1.5 text-[11px] text-amber-800 dark:text-amber-300">
                          <AlertTriangle className="h-3 w-3 shrink-0" />
                          <span>{iss.message}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="space-y-1 border-t border-slate-300 dark:border-[#333C4D] pt-2.5">
                  <div className="flex items-center justify-between font-semibold text-[#2E8B57] dark:text-emerald-400">
                    <span>Validación:</span>
                    <span className="inline-flex items-center gap-1">
                      {errorCount === 0 ? (
                        <>
                          <Check className="h-3.5 w-3.5" />
                          Fronteras Válidas (:00 / :05)
                        </>
                      ) : (
                        <span className="text-red-700 dark:text-red-400">{errorCount} errores detectados</span>
                      )}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-600 dark:text-slate-400">
                    Las transiciones de bloque encolan dinámicamente SCTE-35 y slates de cierre.
                  </p>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* SCREEN 6: PLAYOUT QUEUE & LIVE .M3U8 MONITOR (06_playout_monitor) */}
      {subTab === 'monitor' && (
        <div className="space-y-3">
          {state.profileAudit.some((p) => p.usedInPrograms || p.usedInPods || p.usedInLoop) && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-amber-400/70 bg-amber-50 dark:bg-amber-950/40 px-3.5 py-2 text-xs text-amber-900 dark:text-amber-200">
              <div className="flex items-center gap-2">
                <AlertTriangle className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0" />
                <span>
                  Advertencia de formato mezclado en emisión:{' '}
                  <strong>
                    {state.profileAudit.filter((p) => p.usedInPrograms || p.usedInPods || p.usedInLoop).length}
                  </strong>{' '}
                  activo(s) programados difieren del perfil maestro ({state.metadataConfig.targetResolution || '1280x720'} ·{' '}
                  {state.metadataConfig.targetFps ?? 30}fps {state.metadataConfig.targetFrameRateMode || 'CFR'} ·{' '}
                  {state.metadataConfig.hlsSegmentDurationSec}s). Normalízalos en Ajustes del Engine o Catálogo antes de conectar un player/SSAI real.
                </span>
              </div>
            </div>
          )}
          <div className="grid grid-cols-1 gap-3 lg:grid-cols-12 items-stretch">
            {/* Left Column: Compiled Linear Playout Queue (Flattened) */}
            <div className="lg:col-span-7 overflow-hidden rounded border border-slate-300 dark:border-[#434C5E] bg-[#ECEFF4] dark:bg-[#1B212C] text-slate-900 dark:text-slate-100 flex flex-col">
              <div className="flex items-center justify-between bg-[#CBD5E1] dark:bg-[#434B58] px-3.5 py-2 text-xs font-semibold tracking-wide text-slate-900 dark:text-white uppercase border-b border-slate-300 dark:border-transparent">
                <span>Cola de Playout Lineal Compilada (Aplanada)</span>
                <span className="font-mono text-[11px] normal-case text-slate-700 dark:text-slate-200 tabular-nums">
                  {state.schedule.itemCount} eventos · 24h
                </span>
              </div>

              <div className="flex-1 max-h-[500px] overflow-auto bg-white dark:bg-[#131820]">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 bg-[#64748B] dark:bg-[#2D3545] text-white">
                    <tr>
                      <th className="px-3 py-2 font-medium">Hora Exacta</th>
                      <th className="px-3 py-2 font-medium">Ítem / Segmento</th>
                      <th className="px-3 py-2 font-medium text-right">Duración</th>
                      <th className="px-3 py-2 font-medium">Tipo</th>
                      <th className="px-3 py-2 font-medium text-center">Estado</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-300 dark:divide-[#2B3342]">
                    {queueWindowItems.map((q, idx) => {
                      const isPlaying = idx === 0 && !state.loop.active;
                      const isNextScte = idx === 1 && Boolean(q.scte35);
                      return (
                        <tr
                          key={q.id}
                          className={
                            isPlaying
                              ? 'bg-[#A6CFA6] dark:bg-emerald-950/75 text-slate-950 dark:text-emerald-100 font-semibold'
                              : isNextScte
                                ? 'bg-[#FFF5E6] dark:bg-amber-950/60 text-slate-950 dark:text-amber-100 ring-1 ring-inset ring-amber-500'
                                : 'text-slate-900 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-[#1D2430]'
                          }
                        >
                          <td className="px-3 py-2.5 font-mono tabular-nums whitespace-nowrap">
                            {isPlaying ? '▶ ' : ''}
                            {q.startClock}
                          </td>
                          <td className="px-3 py-2.5">
                            <div>{q.title}</div>
                            <div
                              className={`font-mono text-[10px] tabular-nums ${
                                isPlaying
                                  ? 'text-slate-800 dark:text-emerald-200/80'
                                  : isNextScte
                                    ? 'text-slate-700 dark:text-amber-200/80'
                                    : 'text-slate-600 dark:text-slate-400'
                              }`}
                            >
                              {q.programTitle} · in={q.inSec}s out={q.outSec}s
                            </div>
                          </td>
                          <td className="px-3 py-2.5 text-right font-mono tabular-nums whitespace-nowrap">
                            {formatDuration(q.durationSec)}
                          </td>
                          <td
                            className={`px-3 py-2.5 whitespace-nowrap ${
                              isPlaying
                                ? 'text-slate-900 dark:text-emerald-200'
                                : isNextScte
                                  ? 'text-slate-800 dark:text-amber-200'
                                  : 'text-slate-700 dark:text-slate-300'
                            }`}
                          >
                            {q.scte35 ? `SCTE-35 ${q.scte35.signal}` : q.itemType}
                          </td>
                          <td className="px-3 py-2.5 text-center whitespace-nowrap">
                            {isPlaying ? (
                              <span className="inline-block rounded bg-[#2E8B57] px-2.5 py-0.5 text-[10px] font-bold text-white">
                                PLAYING NOW
                              </span>
                            ) : isNextScte ? (
                              <span className="inline-block rounded bg-[#F59E0B] px-2.5 py-0.5 text-[10px] font-bold text-slate-950">
                                NEXT UP SCTE-35
                              </span>
                            ) : q.itemType === 'slate_filler' ? (
                              <span className="font-mono text-[11px] text-slate-700 dark:text-slate-300">
                                Cierra @ {q.endClock}
                              </span>
                            ) : (
                              <span className="inline-block rounded bg-[#56637A] px-2.5 py-0.5 text-[10px] font-bold text-white">
                                QUEUED
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="flex items-center justify-between border-t border-slate-300 dark:border-[#333C4D] bg-[#ECEFF4] dark:bg-[#1B212C] px-3.5 py-2 text-xs">
                <span className="font-mono text-slate-600 dark:text-slate-400">lab/schedule.json</span>
                <span className="inline-flex items-center gap-1.5 rounded bg-[#2E8B57] px-2.5 py-0.5 font-mono text-[11px] font-semibold text-white">
                  <Check className="h-3 w-3" />
                  Cola Lineal Confirmada ({formatDuration(state.schedule.totalDurationSec)})
                </span>
              </div>
            </div>

            {/* Right Column: Live HLS Player, Audio VU Meter & .m3u8 Output */}
            <div className="lg:col-span-5 overflow-hidden rounded border border-slate-300 dark:border-[#434C5E] bg-[#ECEFF4] dark:bg-[#1B212C] text-slate-900 dark:text-slate-100 flex flex-col">
              <div className="flex items-center justify-between bg-[#CBD5E1] dark:bg-[#434B58] px-3.5 py-2 text-xs font-semibold tracking-wide text-slate-900 dark:text-white uppercase border-b border-slate-300 dark:border-transparent">
                <span>Reproductor HLS en Vivo y Salida .m3u8</span>
              </div>

              <div className="p-3.5 space-y-3 flex-1 flex flex-col justify-between text-xs">
                {/* Video Preview + ON AIR + VU Meter */}
                <div className="space-y-1.5">
                  <div className="relative aspect-video w-full overflow-hidden rounded border border-slate-700 bg-black">
                    {activeAsset?.mediaUrl && !state.loop.active ? (
                      <video
                        src={activeAsset.mediaUrl}
                        controls
                        autoPlay
                        muted
                        loop
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <BroadcastThumbnail
                        asset={activeAsset}
                        theme={state.loop.active ? 'slate' : undefined}
                        title={
                          state.loop.active
                            ? state.slateInfo.title
                            : activeQueueItem?.title ?? state.metadataConfig.channelName
                        }
                        className="h-full w-full"
                      />
                    )}
                    <div className="pointer-events-none absolute left-2.5 top-2.5 flex items-center gap-1.5 rounded bg-red-700/90 px-2 py-0.5 font-mono text-[10px] font-bold text-white">
                      <span className="h-1.5 w-1.5 rounded-full bg-white animate-pulse" />
                      ON AIR
                    </div>
                    <div className="pointer-events-none absolute right-2.5 top-2.5 rounded bg-black/75 px-2 py-0.5 font-mono text-[11px] font-bold text-white">
                      {activeQueueItem?.rating ?? state.metadataConfig.defaultRating}
                    </div>
                  </div>

                  {/* Audio VU Meter */}
                  <div className="flex items-center gap-2 rounded bg-[#232830] px-2.5 py-1.5">
                    <span className="font-mono text-[10px] font-bold text-slate-300">AUDIO</span>
                    <div className="flex flex-1 items-center gap-0.5">
                      {Array.from({ length: 24 }).map((_, i) => {
                        const lit = i < vuLevel;
                        const color =
                          i >= 20 ? 'bg-red-500' : i >= 16 ? 'bg-amber-400' : 'bg-emerald-500';
                        return (
                          <div
                            key={i}
                            className={`h-2.5 flex-1 rounded-[1px] ${
                              lit ? color : 'bg-slate-700/60'
                            }`}
                          />
                        );
                      })}
                    </div>
                  </div>
                </div>

                {/* Master .m3u8 URL */}
                <div className="space-y-1">
                  <div className="font-semibold text-slate-800 dark:text-slate-200">URL Master .m3u8 de Emisión:</div>
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      readOnly
                      value={fullHlsUrl}
                      className="flex-1 rounded border border-slate-400 dark:border-[#3A4354] bg-white dark:bg-[#131820] px-2.5 py-1 font-mono text-[11px] text-slate-900 dark:text-slate-100"
                    />
                    <button
                      type="button"
                      onClick={copyHlsUrl}
                      className="inline-flex items-center gap-1 rounded bg-[#2F6FED] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-blue-500 shrink-0"
                    >
                      <Copy className="h-3 w-3" />
                      {copiedUrl ? 'Copiado' : 'Copiar URL'}
                    </button>
                  </div>
                </div>

                {/* Manifest Snippet */}
                <div className="flex-1 flex flex-col space-y-1">
                  <div className="font-semibold text-slate-700 dark:text-slate-300 text-[11px] uppercase">
                    Fragmento Manifest .m3u8 en Vivo (Auto-Refresh):
                  </div>
                  <pre className="flex-1 max-h-[150px] overflow-auto rounded border border-slate-400 dark:border-[#3A4354] bg-white dark:bg-[#131820] p-2.5 font-mono text-[10px] leading-relaxed text-slate-900 dark:text-slate-100">
                    {state.hlsManifestPreview}
                  </pre>
                </div>
              </div>
            </div>
          </div>

          {/* Live Engine & JSON State Sync Footer Strip */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded border border-slate-300 dark:border-[#434C5E] bg-white dark:bg-[#2E3440] px-3.5 py-2 text-xs text-slate-800 dark:text-slate-200">
            <div className="flex flex-wrap items-center gap-3 font-mono text-[11px]">
              <span>
                live-now.json:{' '}
                <strong className="rounded bg-[#2E8B57] px-2 py-0.5 text-white">Synced</strong>
              </span>
              <span>
                cues.json:{' '}
                <strong className="rounded bg-[#D97706] px-2 py-0.5 text-white">
                  Armed ({Object.keys(state.cues).length} Maestros)
                </strong>
              </span>
              <span>
                last-delivery.json:{' '}
                <strong className="rounded bg-[#2E8B57] px-2 py-0.5 text-white">OK</strong>
              </span>
              <span>
                Playout Engine:{' '}
                <strong className="rounded bg-[#2E8B57] px-2 py-0.5 text-white">
                  {state.loop.active ? 'Contingencia' : 'Running'}
                </strong>
              </span>
              <span>
                SCTE-35:{' '}
                <strong className="rounded bg-[#2E8B57] px-2 py-0.5 text-white">
                  {state.metadataConfig.scte35Enabled ? 'Active' : 'Off'}
                </strong>
              </span>
            </div>
            <div className="font-mono text-[11px] text-slate-600 dark:text-slate-300 tabular-nums">
              Siguiente Frontera: {minToClock(nextBoundaryMin)}:00 (:00/:05 Lock OK)
            </div>
          </div>
        </div>
      )}

      {/* CONTINGENCY / LOOP */}
      {subTab === 'contingency' && (
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2 items-stretch">
          <div className="overflow-hidden rounded border border-slate-300 dark:border-[#434C5E] bg-[#ECEFF4] dark:bg-[#1B212C] text-slate-900 dark:text-slate-100">
            <div className="flex items-center justify-between bg-[#CBD5E1] dark:bg-[#434B58] px-3.5 py-2 text-xs font-semibold tracking-wide text-slate-900 dark:text-white uppercase border-b border-slate-300 dark:border-transparent">
              <span>Bucle de Contingencia (lab/loop.json)</span>
            </div>
            <div className="p-4 space-y-3 text-xs">
              <label className="block">
                <span className="font-semibold text-slate-800 dark:text-slate-200">Motivo / Nota Operativa:</span>
                <input
                  type="text"
                  value={draftLoop.reason}
                  onChange={(e) => setDraftLoop((l) => ({ ...l, reason: e.target.value }))}
                  className="mt-1 w-full rounded border border-slate-400 dark:border-[#3A4354] bg-white dark:bg-[#131820] px-2.5 py-1.5 text-slate-900 dark:text-slate-100"
                />
              </label>

              <div className="divide-y divide-slate-300 dark:divide-[#2B3342] rounded border border-slate-300 dark:border-[#333C4D] bg-white dark:bg-[#131820]">
                {draftLoop.items.map((item) => (
                  <div key={item.id} className="flex items-center justify-between px-3 py-2">
                    <div>
                      <span className="font-semibold text-slate-900 dark:text-slate-100">{item.title}</span>
                      <span className="ml-2 font-mono text-slate-600 dark:text-slate-400 tabular-nums">
                        ({item.durationSec}s)
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        setDraftLoop((l) => ({ ...l, items: l.items.filter((i) => i.id !== item.id) }))
                      }
                      className="rounded p-1 text-slate-500 dark:text-slate-400 hover:bg-red-100 dark:hover:bg-red-950/50 hover:text-red-700 dark:hover:text-red-300"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
              </div>

              <div className="flex items-center gap-2 pt-1">
                <select
                  value={loopPickAssetId}
                  onChange={(e) => setLoopPickAssetId(e.target.value)}
                  className="flex-1 rounded border border-slate-400 dark:border-[#3A4354] bg-white dark:bg-[#131820] px-2.5 py-1.5 text-slate-900 dark:text-slate-100"
                >
                  {state.sources.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.title} ({a.durationSec}s)
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => {
                    const asset = state.sources.find((a) => a.id === loopPickAssetId);
                    if (!asset) return;
                    setDraftLoop((l) => ({
                      ...l,
                      items: [
                        ...l.items,
                        {
                          id: `loop-${Date.now()}`,
                          assetId: asset.id,
                          title: asset.title,
                          durationSec: asset.durationSec,
                          order: l.items.length + 1,
                        },
                      ],
                    }));
                  }}
                  className="rounded border border-slate-500 bg-[#626C7C] px-3 py-1.5 font-semibold text-white hover:bg-slate-700"
                >
                  + Añadir
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onSaveContingency({ loop: draftLoop })}
                  className="rounded bg-[#2F6FED] px-3 py-1.5 font-semibold text-white hover:bg-blue-500"
                >
                  Guardar Loop
                </button>
              </div>
            </div>
          </div>

          <div className="overflow-hidden rounded border border-slate-300 dark:border-[#434C5E] bg-[#ECEFF4] dark:bg-[#1B212C] text-slate-900 dark:text-slate-100">
            <div className="flex items-center justify-between bg-[#CBD5E1] dark:bg-[#434B58] px-3.5 py-2 text-xs font-semibold tracking-wide text-slate-900 dark:text-white uppercase border-b border-slate-300 dark:border-transparent">
              <span>Slate Activo de Estación (lab/slate-info.json)</span>
            </div>
            <div className="p-4 space-y-3 text-xs">
              <label className="block">
                <span className="font-semibold text-slate-800 dark:text-slate-200">Activo Base de Slate:</span>
                <select
                  value={draftSlate.activeSlateId}
                  onChange={(e) => setDraftSlate((s) => ({ ...s, activeSlateId: e.target.value }))}
                  className="mt-1 w-full rounded border border-slate-400 dark:border-[#3A4354] bg-white dark:bg-[#131820] px-2.5 py-1.5 text-slate-900 dark:text-slate-100"
                >
                  {state.sources.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.title} ({a.durationSec}s)
                    </option>
                  ))}
                </select>
              </label>

              <label className="block">
                <span className="font-semibold text-slate-800 dark:text-slate-200">Título en Pantalla:</span>
                <input
                  type="text"
                  value={draftSlate.title}
                  onChange={(e) => setDraftSlate((s) => ({ ...s, title: e.target.value }))}
                  className="mt-1 w-full rounded border border-slate-400 dark:border-[#3A4354] bg-white dark:bg-[#131820] px-2.5 py-1.5 text-slate-900 dark:text-slate-100"
                />
              </label>

              <label className="block">
                <span className="font-semibold text-slate-800 dark:text-slate-200">Mensaje de Continuidad:</span>
                <input
                  type="text"
                  value={draftSlate.message}
                  onChange={(e) => setDraftSlate((s) => ({ ...s, message: e.target.value }))}
                  className="mt-1 w-full rounded border border-slate-400 dark:border-[#3A4354] bg-white dark:bg-[#131820] px-2.5 py-1.5 text-slate-900 dark:text-slate-100"
                />
              </label>

              <div className="flex items-center justify-between pt-2">
                <select
                  value={draftSlate.audioMode}
                  onChange={(e) =>
                    setDraftSlate((s) => ({ ...s, audioMode: e.target.value as SlateInfo['audioMode'] }))
                  }
                  className="rounded border border-slate-400 dark:border-[#3A4354] bg-white dark:bg-[#131820] px-2.5 py-1.5 text-slate-900 dark:text-slate-100"
                >
                  <option value="ambient_loop">Audio: Música Ambiental en Loop</option>
                  <option value="silence">Audio: Silencio Digital</option>
                  <option value="tone_1khz">Audio: Tono 1kHz (-20 dBFS)</option>
                </select>

                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onSaveContingency({ slateInfo: draftSlate })}
                  className="rounded bg-[#2F6FED] px-4 py-1.5 font-semibold text-white hover:bg-blue-500"
                >
                  Guardar Slate
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
