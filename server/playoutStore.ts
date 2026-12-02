import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type {
  AdCampaign,
  AdCreative,
  AdCursorsMap,
  AdPod,
  AdPodItem,
  AsRunRecord,
  BackupEntry,
  CompiledSchedule,
  ContentRating,
  CueNode,
  EpgConfig,
  FrameRateMode,
  GridSlot,
  GridValidationIssue,
  HiddenRange,
  LabWorkspaceState,
  LastDeliveryState,
  LiveNowState,
  LoopConfig,
  MediaAsset,
  MetadataConfig,
  PlayoutQueueItem,
  ProgramContainer,
  ProgramSlotItem,
  ScteTriggerRule,
  SlateInfo,
  TechnicalProfileIssue,
  VirtualSegment,
  VodCueMap,
  VodMetaOverridesMap,
} from '../src/types/playout.ts';

const WORKSPACE_ROOT = path.resolve(process.cwd());
export const LAB_DIR = path.resolve(WORKSPACE_ROOT, 'lab');
export const LAB_AD_DIR = path.resolve(LAB_DIR, 'ad');
export const GRID_BACKUPS_DIR = path.resolve(LAB_DIR, 'grid-backups');
export const AD_META_BACKUPS_DIR = path.resolve(LAB_AD_DIR, 'meta-backups');
export const CHECKPOINTS_DIR = path.resolve(LAB_DIR, 'checkpoints');
export const VOD_LAB_DIR = path.resolve(WORKSPACE_ROOT, 'vod-lab');
export const MEDIA_UPLOADS_DIR = path.resolve(WORKSPACE_ROOT, 'media-uploads');

export const INTERNAL_PROJECT_BASE = 'PUIG';

const SLUG_REGEX = /^[a-z0-9][a-z0-9-_]{1,80}$/i;

export function assertSafeSlug(slug: string): string {
  const cleaned = slug.trim();
  if (!SLUG_REGEX.test(cleaned)) {
    throw new Error('Identificador slug inválido. Usa solo letras, números, guiones y guion bajo.');
  }
  return cleaned.toLowerCase();
}

function slugifyChannelName(name: string): string {
  return (
    name
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 60) || 'puig'
  );
}

function escapeXml(value: string): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function resolveConfinedPath(baseDir: string, ...parts: string[]): string {
  const resolved = path.resolve(baseDir, ...parts);
  if (resolved !== baseDir && !resolved.startsWith(baseDir + path.sep)) {
    throw new Error('Ruta fuera de los límites permitidos.');
  }
  return resolved;
}

function ensureDir(dirPath: string): void {
  if (!fs.existsSync(dirPath)) {
    fs.mkdirSync(dirPath, { recursive: true });
  }
}

function readJson<T>(filePath: string, fallback: T): T {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    const raw = fs.readFileSync(filePath, 'utf-8');
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJson(filePath: string, data: unknown): void {
  ensureDir(path.dirname(filePath));
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2) + '\n', 'utf-8');
}

export function formatClock(totalSeconds: number): string {
  const normalized = ((Math.floor(totalSeconds) % 86400) + 86400) % 86400;
  const h = Math.floor(normalized / 3600);
  const m = Math.floor((normalized % 3600) / 60);
  const s = normalized % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function formatMinClock(totalMinutes: number): string {
  if (totalMinutes === 1440) return '24:00';
  const normalized = ((Math.floor(totalMinutes) % 1440) + 1440) % 1440;
  const h = Math.floor(normalized / 60);
  const m = normalized % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function parseClockToMin(clock: string): number {
  const match = /^(\d{2}):(\d{2})$/.exec(clock.trim());
  if (!match) throw new Error(`Formato de hora inválido: ${clock}`);
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (h === 24 && m === 0) return 1440;
  if (h < 0 || h > 23 || m < 0 || m > 59) {
    throw new Error(`Hora fuera de rango: ${clock}`);
  }
  return h * 60 + m;
}

function syncVodSidecar(asset: MediaAsset, cues?: VodCueMap[string], overrides?: VodMetaOverridesMap[string]): void {
  const safeSlug = assertSafeSlug(asset.slug);
  const vodFolder = resolveConfinedPath(VOD_LAB_DIR, safeSlug);
  ensureDir(vodFolder);
  const metaPath = resolveConfinedPath(vodFolder, 'meta.json');
  writeJson(metaPath, {
    id: asset.id,
    slug: asset.slug,
    title: asset.title,
    kind: asset.kind,
    category: asset.category,
    tags: asset.tags,
    rating: asset.rating,
    durationSec: asset.durationSec,
    fileName: asset.fileName,
    filePath: asset.filePath,
    technical: {
      videoCodec: asset.videoCodec,
      audioCodec: asset.audioCodec,
      resolution: asset.resolution,
      fps: asset.fps,
    },
    overrides: overrides ?? null,
    nonDestructiveCues: cues ?? { assetId: asset.id, segments: [], nodes: [], updatedAt: asset.updatedAt },
    updatedAt: new Date().toISOString(),
  });
}

export function recalculateProgram(program: ProgramContainer, policy: 'trim' | 'warn'): ProgramContainer {
  const targetSec = program.targetMinutes * 60;
  const manualItems = program.items.filter((i) => !i.autoGenerated);
  const contentDurationSec = manualItems.reduce((acc, item) => acc + Math.max(0, Math.round(item.durationSec)), 0);

  let fillerDurationSec = 0;
  let overflowSec = 0;
  let resolutionMode: ProgramContainer['resolutionMode'] = 'exact';
  const finalItems: ProgramSlotItem[] = [...manualItems];

  if (contentDurationSec < targetSec) {
    fillerDurationSec = targetSec - contentDurationSec;
    resolutionMode = 'auto_slate_padded';
    finalItems.push({
      id: `auto-slate-${program.id}`,
      itemType: 'slate',
      assetId: 'asset-slate-margarita',
      title: `Auto Slate / Relleno (${fillerDurationSec}s)`,
      durationSec: fillerDurationSec,
      autoGenerated: true,
    });
  } else if (contentDurationSec > targetSec) {
    overflowSec = contentDurationSec - targetSec;
    resolutionMode = policy === 'trim' ? 'trimmed' : 'overflow_warning';
  }

  return {
    ...program,
    targetSec,
    items: finalItems,
    contentDurationSec,
    fillerDurationSec,
    overflowSec,
    resolutionMode,
    updatedAt: new Date().toISOString(),
  };
}

export function recalculateAdPod(pod: AdPod, assets: MediaAsset[]): AdPod {
  const manualItems = pod.items.filter((i) => !i.autoFiller);
  const actualContentSec = manualItems.reduce((acc, item) => acc + Math.max(0, Math.round(item.durationSec)), 0);
  const finalItems: AdPodItem[] = [...manualItems];
  let slatePaddingSec = 0;
  let overflowSec = 0;

  if (actualContentSec < pod.targetDurationSec) {
    slatePaddingSec = pod.targetDurationSec - actualContentSec;
    const fallback = assets.find((a) => a.id === pod.fallbackAssetId) ?? assets.find((a) => a.kind === 'slate');
    finalItems.push({
      id: `auto-pod-fill-${pod.id}`,
      role: 'slate',
      assetId: fallback?.id ?? 'asset-slate-margarita',
      title: `Relleno exacto (${fallback?.title ?? 'Slate Estación'})`,
      durationSec: slatePaddingSec,
      autoFiller: true,
    });
  } else if (actualContentSec > pod.targetDurationSec) {
    overflowSec = actualContentSec - pod.targetDurationSec;
  }

  return {
    ...pod,
    items: finalItems,
    actualContentSec,
    slatePaddingSec,
    overflowSec,
    updatedAt: new Date().toISOString(),
  };
}

export function validateGrid(
  grid: GridSlot[],
  programs: ProgramContainer[],
  enforceFiveMin: boolean
): GridValidationIssue[] {
  const issues: GridValidationIssue[] = [];
  const sorted = [...grid].sort((a, b) => a.startMin - b.startMin);
  const programMap = new Map(programs.map((p) => [p.id, p]));

  for (let i = 0; i < sorted.length; i++) {
    const slot = sorted[i];
    if (!programMap.has(slot.programId)) {
      issues.push({
        id: `iss-missing-${slot.id}`,
        severity: 'error',
        code: 'MISSING_PROGRAM',
        slotId: slot.id,
        atTime: slot.startTime,
        message: `El bloque ${slot.startTime} apunta a un programa inexistente (${slot.programId}).`,
      });
    }

    if (enforceFiveMin && (slot.startMin % 5 !== 0 || slot.endMin % 5 !== 0)) {
      issues.push({
        id: `iss-boundary-${slot.id}`,
        severity: 'error',
        code: 'BOUNDARY_NOT_5M',
        slotId: slot.id,
        atTime: slot.startTime,
        message: `Bloque ${slot.startTime}–${slot.endTime} no alinea en frontera :00/:05.`,
      });
    }

    if (i > 0) {
      const prev = sorted[i - 1];
      if (slot.startMin < prev.endMin) {
        issues.push({
          id: `iss-overlap-${slot.id}`,
          severity: 'error',
          code: 'OVERLAP',
          slotId: slot.id,
          atTime: slot.startTime,
          message: `Solapamiento entre ${prev.startTime}–${prev.endTime} y ${slot.startTime}–${slot.endTime}.`,
        });
      } else if (slot.startMin > prev.endMin) {
        issues.push({
          id: `iss-gap-${slot.id}`,
          severity: 'warning',
          code: 'GAP',
          slotId: slot.id,
          atTime: prev.endTime,
          message: `Hueco sin resolver de ${slot.startMin - prev.endMin} min entre ${prev.endTime} y ${slot.startTime}.`,
        });
      }
    }
  }

  if (sorted.length > 0) {
    if (sorted[0].startMin > 0) {
      issues.push({
        id: 'iss-head-gap',
        severity: 'warning',
        code: 'GAP',
        atTime: '00:00',
        message: `Inicio de jornada descubierto desde 00:00 hasta ${sorted[0].startTime}.`,
      });
    }
    const last = sorted[sorted.length - 1];
    if (last.endMin < 1440) {
      issues.push({
        id: 'iss-tail-gap',
        severity: 'warning',
        code: 'DAY_INCOMPLETE',
        atTime: last.endTime,
        message: `Restan ${1440 - last.endMin} min sin programar desde ${last.endTime} hasta 24:00.`,
      });
    }
  } else {
    issues.push({
      id: 'iss-empty-grid',
      severity: 'warning',
      code: 'DAY_INCOMPLETE',
      atTime: '00:00',
      message: 'La parrilla diaria está vacía.',
    });
  }

  return issues;
}

export function compileLinearSchedule(params: {
  grid: GridSlot[];
  programs: ProgramContainer[];
  assets: MediaAsset[];
  pods: AdPod[];
  cues: VodCueMap;
  metadataConfig: MetadataConfig;
}): CompiledSchedule {
  const { grid, programs, assets, pods, cues, metadataConfig } = params;
  const assetMap = new Map(assets.map((a) => [a.id, a]));
  const programMap = new Map(programs.map((p) => [p.id, p]));
  const podMap = new Map(pods.map((p) => [p.id, p]));
  const sortedGrid = [...grid].sort((a, b) => a.startMin - b.startMin);
  const issues = validateGrid(sortedGrid, programs, metadataConfig.enforceFiveMinBoundaries);

  const queue: PlayoutQueueItem[] = [];
  let idx = 0;

  for (const slot of sortedGrid) {
    const program = programMap.get(slot.programId);
    if (!program) continue;

    const slotStartSec = slot.startMin * 60;
    const slotEndSec = slot.endMin * 60;
    let cursorSec = slotStartSec;

    for (const item of program.items) {
      if (cursorSec >= slotEndSec && metadataConfig.overflowPolicy === 'trim') {
        break;
      }

      if (item.itemType === 'ad_pod' && item.podId) {
        const pod = podMap.get(item.podId);
        if (pod) {
          let podCursor = 0;
          for (let pIdx = 0; pIdx < pod.items.length; pIdx++) {
            const podItem = pod.items[pIdx];
            const asset = assetMap.get(podItem.assetId) ?? assetMap.get(pod.fallbackAssetId);
            const remainingSlot = Math.max(0, slotEndSec - cursorSec);
            const dur =
              metadataConfig.overflowPolicy === 'trim'
                ? Math.min(podItem.durationSec, remainingSlot)
                : podItem.durationSec;
            if (dur <= 0) continue;

            const isFirst = pIdx === 0;
            const isLast = pIdx === pod.items.length - 1;
            const signal: 'CUE-OUT' | 'CUE-IN' | 'NONE' =
              pod.scte35.enabled && isFirst
                ? 'CUE-OUT'
                : pod.scte35.enabled && isLast
                  ? 'CUE-IN'
                  : 'NONE';

            queue.push({
              index: idx++,
              id: `q-${slot.id}-${item.id}-${pIdx}`,
              gridSlotId: slot.id,
              programId: program.id,
              programTitle: program.title,
              itemType: podItem.role === 'commercial' ? 'ad_creative' : podItem.role === 'slate' ? 'slate_filler' : podItem.role,
              title: podItem.title,
              assetId: asset?.id ?? podItem.assetId,
              slug: asset?.slug ?? 'slate-estacion',
              filePath: asset?.filePath ?? '/media-uploads/slate.mp4',
              inSec: 0,
              outSec: dur,
              durationSec: dur,
              startClock: formatClock(cursorSec),
              endClock: formatClock(cursorSec + dur),
              startSecOfDay: cursorSec,
              endSecOfDay: cursorSec + dur,
              rating: program.rating,
              scte35:
                signal !== 'NONE'
                  ? {
                      signal,
                      eventId: String(pod.scte35.spliceEventId),
                      upid: pod.scte35.upid,
                      availSec: pod.targetDurationSec,
                    }
                  : undefined,
              trimmed: dur < podItem.durationSec,
            });
            cursorSec += dur;
            podCursor += dur;
          }
          continue;
        }
      }

      const asset = item.assetId ? assetMap.get(item.assetId) : assetMap.get(metadataConfig.autoFillerAssetId);
      const cueEntry = item.assetId ? cues[item.assetId] : undefined;
      const virtualSeg = item.segmentId && cueEntry ? cueEntry.segments.find((s) => s.id === item.segmentId) : undefined;
      const inSec = item.inSec ?? virtualSeg?.inSec ?? 0;
      const rawOutSec = item.outSec ?? virtualSeg?.outSec ?? inSec + item.durationSec;

      // Subtract non-destructive hidden/omitted sections from [inSec, rawOutSec]
      const rawHidden = (cueEntry?.hiddenRanges ?? [])
        .map((h) => ({
          ...h,
          startSec: Math.max(0, Math.round(h.startSec)),
          endSec: Math.round(h.endSec),
        }))
        .filter((h) => h.endSec > h.startSec)
        .sort((a, b) => a.startSec - b.startSec);

      const mergedHidden: Array<{ startSec: number; endSec: number }> = [];
      for (const h of rawHidden) {
        const last = mergedHidden[mergedHidden.length - 1];
        if (!last || h.startSec > last.endSec) {
          mergedHidden.push({ startSec: h.startSec, endSec: h.endSec });
        } else {
          last.endSec = Math.max(last.endSec, h.endSec);
        }
      }

      const visibleSpans: Array<{ start: number; end: number }> = [];
      if (item.itemType === 'asset' || item.itemType === 'virtual_segment') {
        let spanCursor = inSec;
        for (const h of mergedHidden) {
          if (h.endSec <= spanCursor || h.startSec >= rawOutSec) continue;
          if (h.startSec > spanCursor) {
            visibleSpans.push({ start: spanCursor, end: Math.min(rawOutSec, h.startSec) });
          }
          spanCursor = Math.max(spanCursor, Math.min(rawOutSec, h.endSec));
        }
        if (spanCursor < rawOutSec) {
          visibleSpans.push({ start: spanCursor, end: rawOutSec });
        }
      } else if (rawOutSec > inSec) {
        visibleSpans.push({ start: inSec, end: rawOutSec });
      }

      const allNodes = cueEntry?.nodes ? [...cueEntry.nodes].sort((a, b) => a.atSec - b.atSec) : [];

      for (const span of visibleSpans) {
        const spanNodes =
          item.itemType === 'asset'
            ? allNodes.filter((n) => n.atSec > span.start && n.atSec < span.end)
            : [];

        if (spanNodes.length > 0) {
          let segStart = span.start;
          for (const node of spanNodes) {
            const partDur = node.atSec - segStart;
            if (partDur > 0) {
              const remainingSlot = Math.max(0, slotEndSec - cursorSec);
              const actualDur = metadataConfig.overflowPolicy === 'trim' ? Math.min(partDur, remainingSlot) : partDur;
              if (actualDur > 0) {
                queue.push({
                  index: idx++,
                  id: `q-${slot.id}-${item.id}-part-${segStart}`,
                  gridSlotId: slot.id,
                  programId: program.id,
                  programTitle: program.title,
                  itemType: 'virtual_segment',
                  title: `${item.title} (${segStart}s–${segStart + actualDur}s)`,
                  assetId: asset?.id ?? 'unknown',
                  slug: asset?.slug ?? 'master',
                  filePath: asset?.filePath ?? '',
                  inSec: segStart,
                  outSec: segStart + actualDur,
                  durationSec: actualDur,
                  startClock: formatClock(cursorSec),
                  endClock: formatClock(cursorSec + actualDur),
                  startSecOfDay: cursorSec,
                  endSecOfDay: cursorSec + actualDur,
                  rating: asset?.rating ?? program.rating,
                  trimmed: actualDur < partDur,
                });
                cursorSec += actualDur;
              }
            }

            if (node.type === 'ad_break' && node.podId && podMap.has(node.podId)) {
              const pod = podMap.get(node.podId)!;
              for (let pIdx = 0; pIdx < pod.items.length; pIdx++) {
                const podItem = pod.items[pIdx];
                const podAsset = assetMap.get(podItem.assetId);
                const remainingSlot = Math.max(0, slotEndSec - cursorSec);
                const actualDur =
                  metadataConfig.overflowPolicy === 'trim' ? Math.min(podItem.durationSec, remainingSlot) : podItem.durationSec;
                if (actualDur <= 0) continue;
                queue.push({
                  index: idx++,
                  id: `q-${slot.id}-${node.id}-${pIdx}`,
                  gridSlotId: slot.id,
                  programId: program.id,
                  programTitle: program.title,
                  itemType: podItem.role === 'commercial' ? 'ad_creative' : podItem.role === 'slate' ? 'slate_filler' : podItem.role,
                  title: podItem.title,
                  assetId: podAsset?.id ?? podItem.assetId,
                  slug: podAsset?.slug ?? 'ad-spot',
                  filePath: podAsset?.filePath ?? '',
                  inSec: 0,
                  outSec: actualDur,
                  durationSec: actualDur,
                  startClock: formatClock(cursorSec),
                  endClock: formatClock(cursorSec + actualDur),
                  startSecOfDay: cursorSec,
                  endSecOfDay: cursorSec + actualDur,
                  rating: program.rating,
                  scte35:
                    pod.scte35.enabled && (pIdx === 0 || pIdx === pod.items.length - 1)
                      ? {
                          signal: pIdx === 0 ? 'CUE-OUT' : 'CUE-IN',
                          eventId: node.scte35EventId ?? String(pod.scte35.spliceEventId),
                          upid: pod.scte35.upid,
                          availSec: pod.targetDurationSec,
                        }
                      : undefined,
                });
                cursorSec += actualDur;
              }
            } else {
              const slateAsset = assetMap.get(metadataConfig.autoFillerAssetId);
              const remainingSlot = Math.max(0, slotEndSec - cursorSec);
              const actualDur =
                metadataConfig.overflowPolicy === 'trim' ? Math.min(node.durationSec, remainingSlot) : node.durationSec;
              if (actualDur > 0) {
                queue.push({
                  index: idx++,
                  id: `q-${slot.id}-${node.id}`,
                  gridSlotId: slot.id,
                  programId: program.id,
                  programTitle: program.title,
                  itemType: 'slate_filler',
                  title: node.note ?? 'Nodo Slate / Relleno',
                  assetId: slateAsset?.id ?? 'asset-slate-margarita',
                  slug: slateAsset?.slug ?? 'slate-margarita',
                  filePath: slateAsset?.filePath ?? '',
                  inSec: 0,
                  outSec: actualDur,
                  durationSec: actualDur,
                  startClock: formatClock(cursorSec),
                  endClock: formatClock(cursorSec + actualDur),
                  startSecOfDay: cursorSec,
                  endSecOfDay: cursorSec + actualDur,
                  rating: program.rating,
                });
                cursorSec += actualDur;
              }
            }
            segStart = node.atSec;
          }

          const tailDur = span.end - segStart;
          if (tailDur > 0) {
            const remainingSlot = Math.max(0, slotEndSec - cursorSec);
            const actualDur = metadataConfig.overflowPolicy === 'trim' ? Math.min(tailDur, remainingSlot) : tailDur;
            if (actualDur > 0) {
              queue.push({
                index: idx++,
                id: `q-${slot.id}-${item.id}-tail-${segStart}`,
                gridSlotId: slot.id,
                programId: program.id,
                programTitle: program.title,
                itemType: 'virtual_segment',
                title: `${item.title} (${segStart}s–${segStart + actualDur}s)`,
                assetId: asset?.id ?? 'unknown',
                slug: asset?.slug ?? 'master',
                filePath: asset?.filePath ?? '',
                inSec: segStart,
                outSec: segStart + actualDur,
                durationSec: actualDur,
                startClock: formatClock(cursorSec),
                endClock: formatClock(cursorSec + actualDur),
                startSecOfDay: cursorSec,
                endSecOfDay: cursorSec + actualDur,
                rating: asset?.rating ?? program.rating,
                trimmed: actualDur < tailDur,
              });
              cursorSec += actualDur;
            }
          }
        } else {
          const spanDur = Math.max(1, span.end - span.start);
          const remainingSlot = Math.max(0, slotEndSec - cursorSec);
          const dur = metadataConfig.overflowPolicy === 'trim' ? Math.min(spanDur, remainingSlot) : spanDur;
          if (dur <= 0) continue;

          queue.push({
            index: idx++,
            id: `q-${slot.id}-${item.id}-${span.start}`,
            gridSlotId: slot.id,
            programId: program.id,
            programTitle: program.title,
            itemType:
              item.itemType === 'slate'
                ? 'slate_filler'
                : item.itemType === 'bumper'
                  ? 'bumper'
                  : item.itemType === 'virtual_segment' || mergedHidden.length > 0
                    ? 'virtual_segment'
                    : 'program_clip',
            title:
              mergedHidden.length > 0 && (item.itemType === 'asset' || item.itemType === 'virtual_segment')
                ? `${item.title} (${span.start}s–${span.start + dur}s)`
                : item.title,
            assetId: asset?.id ?? item.assetId ?? metadataConfig.autoFillerAssetId,
            slug: asset?.slug ?? 'slate-margarita',
            filePath: asset?.filePath ?? '',
            inSec: span.start,
            outSec: span.start + dur,
            durationSec: dur,
            startClock: formatClock(cursorSec),
            endClock: formatClock(cursorSec + dur),
            startSecOfDay: cursorSec,
            endSecOfDay: cursorSec + dur,
            rating: asset?.rating ?? program.rating,
            trimmed: dur < spanDur,
          });
          cursorSec += dur;
        }
      }
    }
  }

  return {
    compiledAt: new Date().toISOString(),
    channelName: metadataConfig.channelName,
    totalDurationSec: queue.reduce((sum, q) => sum + q.durationSec, 0),
    itemCount: queue.length,
    validGrid: issues.filter((i) => i.severity === 'error').length === 0,
    issues,
    queue,
  };
}

export function buildHlsManifest(
  schedule: CompiledSchedule,
  loop: LoopConfig,
  metadataConfig: MetadataConfig,
  slateInfo: SlateInfo
): string {
  const segDur = metadataConfig.hlsSegmentDurationSec || 4;
  const targetRes = metadataConfig.targetResolution || '1280x720';
  const targetFps = metadataConfig.targetFps || 30;
  const targetRateMode = metadataConfig.targetFrameRateMode || 'CFR';
  const safeChannelAttr = metadataConfig.channelName.replace(/"/g, '');
  const safeBaseAttr = (metadataConfig.internalBaseName || INTERNAL_PROJECT_BASE).replace(/"/g, '');
  const lines: string[] = [
    '#EXTM3U',
    '#EXT-X-VERSION:6',
    `#EXT-X-TARGETDURATION:${segDur}`,
    '#EXT-X-MEDIA-SEQUENCE:10420',
    `#EXT-X-PROGRAM-DATE-TIME:${new Date().toISOString()}`,
    `#EXT-X-CHANNEL:NAME="${safeChannelAttr}",BASE="${safeBaseAttr}",MODE="${loop.active ? 'CONTINGENCY_LOOP' : 'LINEAR'}"`,
    `#EXT-X-PROFILE:RESOLUTION="${targetRes}",FPS=${targetFps},RATE_MODE="${targetRateMode}",SEGMENT=${segDur}S`,
  ];

  if (loop.active) {
    lines.push(`#EXT-X-DISCONTINUITY`);
    lines.push(`#EXT-X-SLATE-REASON:${loop.reason || 'Contingencia Activa'}`);
    for (const item of loop.items) {
      const segs = Math.max(1, Math.round(item.durationSec / segDur));
      for (let s = 0; s < Math.min(segs, 4); s++) {
        lines.push(`#EXTINF:${segDur.toFixed(3)},${item.title}`);
        lines.push(`/api/hls/segments/${item.assetId}_loop_${s}.ts`);
      }
    }
    return lines.join('\n');
  }

  const previewItems = schedule.queue.slice(0, 8);
  if (previewItems.length === 0) {
    lines.push(`#EXTINF:${segDur.toFixed(3)},${slateInfo.title}`);
    lines.push(`/api/hls/segments/${slateInfo.activeSlateId}_0.ts`);
    return lines.join('\n');
  }

  for (const item of previewItems) {
    if (item.scte35?.signal === 'CUE-OUT') {
      lines.push(
        `#EXT-X-DATERANGE:ID="scte-${item.scte35.eventId}",START-DATE="${new Date().toISOString()}",PLANNED-DURATION=${item.scte35.availSec ?? item.durationSec}.0,SCTE35-OUT=0xFC3025000000000000FFFF000000000000,UPID="${item.scte35.upid ?? ''}"`
      );
      lines.push(`#EXT-X-CUE-OUT:${item.scte35.availSec ?? item.durationSec}`);
    }

    lines.push('#EXT-X-DISCONTINUITY');
    const segCount = Math.max(1, Math.min(3, Math.ceil(item.durationSec / segDur)));
    for (let s = 0; s < segCount; s++) {
      lines.push(
        `#EXTINF:${segDur.toFixed(3)},[${item.startClock}] ${item.title} (in=${item.inSec}s out=${item.outSec}s)`
      );
      lines.push(`/api/hls/segments/${item.slug}_seg_${item.inSec + s * segDur}.ts`);
    }

    if (item.scte35?.signal === 'CUE-IN') {
      lines.push('#EXT-X-CUE-IN');
    }
  }

  return lines.join('\n');
}

function seedInitialLab(): void {
  ensureDir(LAB_DIR);
  ensureDir(LAB_AD_DIR);
  ensureDir(GRID_BACKUPS_DIR);
  ensureDir(AD_META_BACKUPS_DIR);
  ensureDir(CHECKPOINTS_DIR);
  ensureDir(VOD_LAB_DIR);
  ensureDir(MEDIA_UPLOADS_DIR);

  const sourcesPath = resolveConfinedPath(LAB_DIR, 'sources.json');
  if (fs.existsSync(sourcesPath)) {
    return;
  }

  const now = new Date().toISOString();

  const initialSources: MediaAsset[] = [
    {
      id: 'asset-doc-patagonia',
      slug: 'patagonia-costa-sur-master',
      title: 'Patagonia Costa Sur — Master 4K',
      kind: 'long_vod',
      category: 'Documentales',
      tags: ['naturaleza', 'estreno', 'master-largo'],
      rating: 'ATP',
      durationSec: 2700,
      fileName: 'patagonia-costa-sur-master.mp4',
      filePath: '/vod-lab/patagonia-costa-sur-master/master.mp4',
      videoCodec: 'H.264 High@L4.2',
      audioCodec: 'AAC-LC 48kHz',
      resolution: '1920x1080',
      fps: 29.97,
      ingestedAt: now,
      updatedAt: now,
    },
    {
      id: 'asset-mag-cafe-musica',
      slug: 'sesion-estudio-margarita-ep04',
      title: 'Sesión Estudio Margarita Ep. 04',
      kind: 'long_vod',
      category: 'Música & Cultura',
      tags: ['acustico', 'estudio', 'vivo'],
      rating: '+13',
      durationSec: 1620,
      fileName: 'sesion-estudio-margarita-ep04.mp4',
      filePath: '/vod-lab/sesion-estudio-margarita-ep04/master.mp4',
      videoCodec: 'H.264 High@L4.1',
      audioCodec: 'AAC-LC 48kHz',
      resolution: '1920x1080',
      fps: 29.97,
      ingestedAt: now,
      updatedAt: now,
    },
    {
      id: 'asset-cine-nocturno',
      slug: 'archivo-cine-nocturno-12',
      title: 'Archivo Cine Nocturno #12',
      kind: 'program',
      category: 'Cine Independiente',
      tags: ['ficcion', 'festival'],
      rating: '+16',
      durationSec: 1580,
      fileName: 'archivo-cine-nocturno-12.mp4',
      filePath: '/vod-lab/archivo-cine-nocturno-12/master.mp4',
      videoCodec: 'H.264',
      audioCodec: 'AAC-LC',
      resolution: '1920x1080',
      fps: 24,
      ingestedAt: now,
      updatedAt: now,
    },
    {
      id: 'asset-micro-diseno',
      slug: 'micro-arquitectura-urbana',
      title: 'Micro Arquitectura Urbana',
      kind: 'program',
      category: 'Cultura',
      tags: ['capsula', '5min'],
      rating: 'ATP',
      durationSec: 270,
      fileName: 'micro-arquitectura-urbana.mp4',
      filePath: '/vod-lab/micro-arquitectura-urbana/master.mp4',
      videoCodec: 'H.264',
      audioCodec: 'AAC-LC',
      resolution: '1920x1080',
      fps: 29.97,
      ingestedAt: now,
      updatedAt: now,
    },
    {
      id: 'asset-bumper-id',
      slug: 'margarita-id-estacion-10s',
      title: 'Margarita Channel — Identificador 10s',
      kind: 'bumper',
      category: 'Continuidad',
      tags: ['id', 'station-id'],
      rating: 'ATP',
      durationSec: 10,
      fileName: 'margarita-id-estacion-10s.mp4',
      filePath: '/vod-lab/margarita-id-estacion-10s/master.mp4',
      videoCodec: 'H.264',
      audioCodec: 'AAC-LC',
      resolution: '1920x1080',
      fps: 29.97,
      ingestedAt: now,
      updatedAt: now,
    },
    {
      id: 'asset-promo-prime',
      slug: 'promo-prime-noche-20s',
      title: 'Promo Prime Nocturno 20s',
      kind: 'promo',
      category: 'Promociones',
      tags: ['prime', 'promo'],
      rating: 'ATP',
      durationSec: 20,
      fileName: 'promo-prime-noche-20s.mp4',
      filePath: '/vod-lab/promo-prime-noche-20s/master.mp4',
      videoCodec: 'H.264',
      audioCodec: 'AAC-LC',
      resolution: '1920x1080',
      fps: 29.97,
      ingestedAt: now,
      updatedAt: now,
    },
    {
      id: 'asset-ad-cafe-sur',
      slug: 'spot-cafe-austral-30s',
      title: 'Spot Café Austral Origen 30s',
      kind: 'ad',
      category: 'Comerciales',
      tags: ['alimentos', '30s'],
      rating: 'ATP',
      durationSec: 30,
      fileName: 'spot-cafe-austral-30s.mp4',
      filePath: '/vod-lab/spot-cafe-austral-30s/master.mp4',
      videoCodec: 'H.264',
      audioCodec: 'AAC-LC',
      resolution: '1920x1080',
      fps: 29.97,
      ingestedAt: now,
      updatedAt: now,
    },
    {
      id: 'asset-ad-movilidad',
      slug: 'spot-bicis-electricas-20s',
      title: 'Spot Movilidad Urbana E-Bike 20s',
      kind: 'ad',
      category: 'Comerciales',
      tags: ['movilidad', '20s'],
      rating: 'ATP',
      durationSec: 20,
      fileName: 'spot-bicis-electricas-20s.mp4',
      filePath: '/vod-lab/spot-bicis-electricas-20s/master.mp4',
      videoCodec: 'H.264',
      audioCodec: 'AAC-LC',
      resolution: '1920x1080',
      fps: 29.97,
      ingestedAt: now,
      updatedAt: now,
    },
    {
      id: 'asset-ad-audio-hi',
      slug: 'spot-audio-studio-15s',
      title: 'Spot Monitores Studio Pro 15s',
      kind: 'ad',
      category: 'Comerciales',
      tags: ['tecnologia', '15s'],
      rating: 'ATP',
      durationSec: 15,
      fileName: 'spot-audio-studio-15s.mp4',
      filePath: '/vod-lab/spot-audio-studio-15s/master.mp4',
      videoCodec: 'H.264',
      audioCodec: 'AAC-LC',
      resolution: '1920x1080',
      fps: 29.97,
      ingestedAt: now,
      updatedAt: now,
    },
    {
      id: 'asset-slate-margarita',
      slug: 'slate-margarita-continuidad',
      title: 'Slate Continuidad Margarita Channel',
      kind: 'slate',
      category: 'Continuidad',
      tags: ['slate', 'relleno', 'fallback'],
      rating: 'ATP',
      durationSec: 300,
      fileName: 'slate-margarita-continuidad.mp4',
      filePath: '/vod-lab/slate-margarita-continuidad/master.mp4',
      videoCodec: 'H.264',
      audioCodec: 'AAC-LC',
      resolution: '1920x1080',
      fps: 29.97,
      ingestedAt: now,
      updatedAt: now,
    },
  ];

  const vodDurations: Record<string, number> = {};
  for (const a of initialSources) {
    vodDurations[a.id] = a.durationSec;
  }

  const initialCues: VodCueMap = {
    'asset-doc-patagonia': {
      assetId: 'asset-doc-patagonia',
      segments: [
        { id: 'seg-pat-1', label: 'Acto I — Fiordos y Glaciares', inSec: 0, outSec: 840, kind: 'episode_part', notes: 'Apertura sin corte duro' },
        { id: 'seg-pat-2', label: 'Acto II — Ruta de Pescadores', inSec: 840, outSec: 1740, kind: 'episode_part', notes: 'Bloque central' },
        { id: 'seg-pat-3', label: 'Acto III — Epílogo Austral', inSec: 1740, outSec: 2700, kind: 'epilogue' },
      ],
      nodes: [
        { id: 'node-pat-1', atSec: 840, type: 'ad_break', podId: 'pod-prime-90', durationSec: 90, scte35EventId: '4101', note: 'Corte comercial acto I -> II' },
        { id: 'node-pat-2', atSec: 1740, type: 'ad_break', podId: 'pod-express-60', durationSec: 60, scte35EventId: '4102', note: 'Corte comercial acto II -> III' },
      ],
      updatedAt: now,
    },
    'asset-mag-cafe-musica': {
      assetId: 'asset-mag-cafe-musica',
      segments: [
        { id: 'seg-mag-1', label: 'Set Acústico Parte A', inSec: 0, outSec: 810, kind: 'episode_part' },
        { id: 'seg-mag-2', label: 'Entrevista y Tema Final', inSec: 810, outSec: 1620, kind: 'episode_part' },
      ],
      nodes: [
        { id: 'node-mag-1', atSec: 810, type: 'ad_break', podId: 'pod-express-60', durationSec: 60, scte35EventId: '4201', note: 'Pausa intermedia en estudio' },
      ],
      updatedAt: now,
    },
  };

  const initialCampaigns: AdCampaign[] = [
    {
      id: 'camp-austral',
      name: 'Café Austral Otoño',
      advertiser: 'Tostadores del Sur S.A.',
      priority: 10,
      active: true,
      targetImpressions: 12000,
      deliveredImpressions: 4320,
      startDate: '2026-11-01',
      endDate: '2026-12-31',
    },
    {
      id: 'camp-ebike',
      name: 'Movilidad Urbana Q4',
      advertiser: 'VeloCity Bikes',
      priority: 8,
      active: true,
      targetImpressions: 8500,
      deliveredImpressions: 3110,
      startDate: '2026-11-15',
      endDate: '2026-12-31',
    },
  ];

  const initialCreatives: AdCreative[] = [
    {
      id: 'crea-cafe-30',
      campaignId: 'camp-austral',
      assetId: 'asset-ad-cafe-sur',
      title: 'Café Austral Origen 30s',
      durationSec: 30,
      weight: 60,
      scteUpid: 'AD-CAFE-0030',
      active: true,
    },
    {
      id: 'crea-ebike-20',
      campaignId: 'camp-ebike',
      assetId: 'asset-ad-movilidad',
      title: 'Movilidad E-Bike 20s',
      durationSec: 20,
      weight: 40,
      scteUpid: 'AD-EBIKE-0020',
      active: true,
    },
    {
      id: 'crea-audio-15',
      campaignId: 'camp-ebike',
      assetId: 'asset-ad-audio-hi',
      title: 'Monitores Studio Pro 15s',
      durationSec: 15,
      weight: 30,
      scteUpid: 'AD-AUDIO-0015',
      active: true,
    },
  ];

  const initialPods: AdPod[] = [
    recalculateAdPod(
      {
        id: 'pod-express-60',
        name: 'Tanda Express 60s',
        targetDurationSec: 60,
        items: [
          { id: 'pi-1', role: 'bumper', assetId: 'asset-bumper-id', title: 'Margarita ID 10s', durationSec: 10 },
          { id: 'pi-2', role: 'commercial', creativeId: 'crea-cafe-30', assetId: 'asset-ad-cafe-sur', title: 'Café Austral Origen 30s', durationSec: 30 },
          { id: 'pi-3', role: 'promo', assetId: 'asset-promo-prime', title: 'Promo Prime Nocturno 20s', durationSec: 20 },
        ],
        actualContentSec: 60,
        slatePaddingSec: 0,
        overflowSec: 0,
        fallbackAssetId: 'asset-slate-margarita',
        scte35: {
          enabled: true,
          spliceEventId: 4201,
          upid: 'MARG-POD-60-01',
          segmentationTypeId: '0x34',
          preRollSec: 2,
          autoReturn: true,
        },
        updatedAt: now,
      },
      initialSources
    ),
    recalculateAdPod(
      {
        id: 'pod-prime-90',
        name: 'Tanda Prime 90s',
        targetDurationSec: 90,
        items: [
          { id: 'pi-4', role: 'bumper', assetId: 'asset-bumper-id', title: 'Margarita ID 10s', durationSec: 10 },
          { id: 'pi-5', role: 'commercial', creativeId: 'crea-cafe-30', assetId: 'asset-ad-cafe-sur', title: 'Café Austral Origen 30s', durationSec: 30 },
          { id: 'pi-6', role: 'commercial', creativeId: 'crea-ebike-20', assetId: 'asset-ad-movilidad', title: 'Movilidad E-Bike 20s', durationSec: 20 },
          { id: 'pi-7', role: 'commercial', creativeId: 'crea-audio-15', assetId: 'asset-ad-audio-hi', title: 'Monitores Studio Pro 15s', durationSec: 15 },
        ],
        actualContentSec: 75,
        slatePaddingSec: 15,
        overflowSec: 0,
        fallbackAssetId: 'asset-slate-margarita',
        scte35: {
          enabled: true,
          spliceEventId: 4101,
          upid: 'MARG-POD-90-01',
          segmentationTypeId: '0x34',
          preRollSec: 2,
          autoReturn: true,
        },
        updatedAt: now,
      },
      initialSources
    ),
  ];

  const initialTriggers: ScteTriggerRule[] = [
    {
      id: 'trig-pod-out',
      name: 'Splice Insert Comercial (CUE-OUT)',
      triggerType: 'CUE-OUT',
      segmentationTypeId: '0x34',
      upidPrefix: 'MARG-AD-',
      preRollMs: 2000,
      availDurationSec: 90,
      autoReturn: true,
      tagFormat: 'BOTH',
      enabled: true,
    },
    {
      id: 'trig-pod-in',
      name: 'Retorno a Programa (CUE-IN)',
      triggerType: 'CUE-IN',
      segmentationTypeId: '0x35',
      upidPrefix: 'MARG-PGM-',
      preRollMs: 0,
      availDurationSec: 0,
      autoReturn: false,
      tagFormat: 'EXT-X-DATERANGE',
      enabled: true,
    },
  ];

  const initialCursors: AdCursorsMap = {
    'camp-austral': { lastCreativeIndex: 0, totalServes: 148, updatedAt: now },
    'camp-ebike': { lastCreativeIndex: 1, totalServes: 96, updatedAt: now },
  };

  const initialLastDelivery: LastDeliveryState = {
    lastUpdatedAt: now,
    lastPodId: 'pod-prime-90',
    lastCreativeId: 'crea-cafe-30',
    lastScteEventId: '4101',
    asRunLog: [
      {
        id: 'ar-101',
        timestamp: now,
        eventType: 'PROGRAM',
        title: 'Patagonia Costa Sur — Bloque Estelar',
        assetId: 'asset-doc-patagonia',
        durationSec: 3600,
        status: 'AIRED',
      },
      {
        id: 'ar-102',
        timestamp: now,
        eventType: 'SCTE35_CUE_OUT',
        title: 'Tanda Prime 90s (CUE-OUT)',
        podId: 'pod-prime-90',
        scteEventId: '4101',
        durationSec: 90,
        status: 'AIRED',
      },
      {
        id: 'ar-103',
        timestamp: now,
        eventType: 'SLATE_FILL',
        title: 'Slate Continuidad Margarita Channel',
        assetId: 'asset-slate-margarita',
        durationSec: 15,
        status: 'AIRED',
      },
    ],
  };

  const initialPrograms: ProgramContainer[] = [
    recalculateProgram(
      {
        id: 'prog-patagonia-60',
        title: 'Especial Documental: Patagonia Costa Sur',
        category: 'Documentales',
        rating: 'ATP',
        targetMinutes: 60,
        targetSec: 3600,
        items: [
          { id: 'psi-1', itemType: 'bumper', assetId: 'asset-bumper-id', title: 'Margarita ID 10s', durationSec: 10 },
          { id: 'psi-2', itemType: 'asset', assetId: 'asset-doc-patagonia', title: 'Patagonia Costa Sur — Master 4K (con nodos)', durationSec: 2700, inSec: 0, outSec: 2700 },
          { id: 'psi-3', itemType: 'ad_pod', podId: 'pod-prime-90', title: 'Tanda Prime 90s', durationSec: 90 },
          { id: 'psi-4', itemType: 'virtual_segment', assetId: 'asset-mag-cafe-musica', segmentId: 'seg-mag-1', title: 'Bonus Acústico Margarita (in=0 out=720)', durationSec: 720, inSec: 0, outSec: 720 },
        ],
        contentDurationSec: 3520,
        fillerDurationSec: 80,
        overflowSec: 0,
        resolutionMode: 'auto_slate_padded',
        updatedAt: now,
      },
      'trim'
    ),
    recalculateProgram(
      {
        id: 'prog-sesion-30',
        title: 'Sesión Estudio Margarita Ep. 04',
        category: 'Música & Cultura',
        rating: '+13',
        targetMinutes: 30,
        targetSec: 1800,
        items: [
          { id: 'psi-5', itemType: 'bumper', assetId: 'asset-bumper-id', title: 'Margarita ID 10s', durationSec: 10 },
          { id: 'psi-6', itemType: 'asset', assetId: 'asset-mag-cafe-musica', title: 'Sesión Estudio Margarita Ep. 04', durationSec: 1620, inSec: 0, outSec: 1620 },
          { id: 'psi-7', itemType: 'ad_pod', podId: 'pod-express-60', title: 'Tanda Express 60s', durationSec: 60 },
        ],
        contentDurationSec: 1690,
        fillerDurationSec: 110,
        overflowSec: 0,
        resolutionMode: 'auto_slate_padded',
        updatedAt: now,
      },
      'trim'
    ),
    recalculateProgram(
      {
        id: 'prog-cine-30',
        title: 'Cine Nocturno — Cortos Independientes',
        category: 'Cine Independiente',
        rating: '+16',
        targetMinutes: 30,
        targetSec: 1800,
        items: [
          { id: 'psi-8', itemType: 'asset', assetId: 'asset-cine-nocturno', title: 'Archivo Cine Nocturno #12', durationSec: 1580, inSec: 0, outSec: 1580 },
          { id: 'psi-9', itemType: 'ad_pod', podId: 'pod-prime-90', title: 'Tanda Prime 90s', durationSec: 90 },
        ],
        contentDurationSec: 1670,
        fillerDurationSec: 130,
        overflowSec: 0,
        resolutionMode: 'auto_slate_padded',
        updatedAt: now,
      },
      'trim'
    ),
    recalculateProgram(
      {
        id: 'prog-capsula-05',
        title: 'Cápsula Arquitectura Urbana',
        category: 'Cultura',
        rating: 'ATP',
        targetMinutes: 5,
        targetSec: 300,
        items: [
          { id: 'psi-10', itemType: 'asset', assetId: 'asset-micro-diseno', title: 'Micro Arquitectura Urbana', durationSec: 270, inSec: 0, outSec: 270 },
          { id: 'psi-11', itemType: 'bumper', assetId: 'asset-bumper-id', title: 'Margarita ID 10s', durationSec: 10 },
        ],
        contentDurationSec: 280,
        fillerDurationSec: 20,
        overflowSec: 0,
        resolutionMode: 'auto_slate_padded',
        updatedAt: now,
      },
      'trim'
    ),
  ];

  // Seed a clean full-day 24h grid aligned to :00 and :05 boundaries
  const initialGrid: GridSlot[] = [
    { id: 'slot-0000', startTime: '00:00', endTime: '01:00', startMin: 0, endMin: 60, durationMin: 60, programId: 'prog-patagonia-60', programTitle: 'Especial Documental: Patagonia Costa Sur', category: 'Documentales', rating: 'ATP' },
    { id: 'slot-0100', startTime: '01:00', endTime: '01:30', startMin: 60, endMin: 90, durationMin: 30, programId: 'prog-cine-30', programTitle: 'Cine Nocturno — Cortos Independientes', category: 'Cine Independiente', rating: '+16' },
    { id: 'slot-0130', startTime: '01:30', endTime: '02:00', startMin: 90, endMin: 120, durationMin: 30, programId: 'prog-sesion-30', programTitle: 'Sesión Estudio Margarita Ep. 04', category: 'Música & Cultura', rating: '+13' },
    { id: 'slot-0200', startTime: '02:00', endTime: '02:05', startMin: 120, endMin: 125, durationMin: 5, programId: 'prog-capsula-05', programTitle: 'Cápsula Arquitectura Urbana', category: 'Cultura', rating: 'ATP' },
    { id: 'slot-0205', startTime: '02:05', endTime: '03:05', startMin: 125, endMin: 185, durationMin: 60, programId: 'prog-patagonia-60', programTitle: 'Especial Documental: Patagonia Costa Sur', category: 'Documentales', rating: 'ATP' },
    { id: 'slot-0305', startTime: '03:05', endTime: '03:35', startMin: 185, endMin: 215, durationMin: 30, programId: 'prog-sesion-30', programTitle: 'Sesión Estudio Margarita Ep. 04', category: 'Música & Cultura', rating: '+13' },
    { id: 'slot-0335', startTime: '03:35', endTime: '04:05', startMin: 215, endMin: 245, durationMin: 30, programId: 'prog-cine-30', programTitle: 'Cine Nocturno — Cortos Independientes', category: 'Cine Independiente', rating: '+16' },
  ];

  // Fill remaining hours up to 24:00 cleanly on :05 / :00 boundaries
  let cursorMin = 245;
  const cycle = [
    { id: 'prog-capsula-05', dur: 5 },
    { id: 'prog-patagonia-60', dur: 60 },
    { id: 'prog-sesion-30', dur: 30 },
    { id: 'prog-cine-30', dur: 30 },
  ];
  let cIdx = 0;
  while (cursorMin < 1440) {
    const remaining = 1440 - cursorMin;
    let pick = cycle[cIdx % cycle.length];
    if (remaining < pick.dur) {
      if (remaining >= 60) pick = { id: 'prog-patagonia-60', dur: 60 };
      else if (remaining >= 30) pick = { id: 'prog-sesion-30', dur: 30 };
      else pick = { id: 'prog-capsula-05', dur: 5 };
    }
    const dur = Math.min(pick.dur, remaining);
    const p = initialPrograms.find((pr) => pr.id === pick.id)!;
    initialGrid.push({
      id: `slot-${formatMinClock(cursorMin).replace(':', '')}`,
      startTime: formatMinClock(cursorMin),
      endTime: formatMinClock(cursorMin + dur),
      startMin: cursorMin,
      endMin: cursorMin + dur,
      durationMin: dur,
      programId: p.id,
      programTitle: p.title,
      category: p.category,
      rating: p.rating,
    });
    cursorMin += dur;
    cIdx++;
  }

  const metadataConfig: MetadataConfig = {
    channelName: INTERNAL_PROJECT_BASE,
    channelSlug: 'puig',
    internalBaseName: INTERNAL_PROJECT_BASE,
    enforceFiveMinBoundaries: true,
    overflowPolicy: 'trim',
    defaultRating: 'ATP',
    autoFillerAssetId: 'asset-slate-margarita',
    hlsSegmentDurationSec: 4,
    hlsWindowSegments: 12,
    targetResolution: '1280x720',
    targetFps: 30,
    targetFrameRateMode: 'CFR',
    strictProfileValidation: true,
    scte35Enabled: true,
    scte35DefaultPreRollSec: 2,
    updatedAt: now,
  };

  const epgConfig: EpgConfig = {
    channelId: 'puig.fast.tv',
    displayName: `${INTERNAL_PROJECT_BASE} HD`,
    language: 'es',
    timezone: 'America/Argentina/Buenos_Aires',
    lookaheadHours: 24,
    includeRatings: true,
    epgOutputUrl: '/api/hls/epg.xml',
    updatedAt: now,
  };

  const slateInfo: SlateInfo = {
    activeSlateId: 'asset-slate-margarita',
    title: `${INTERNAL_PROJECT_BASE} — Volvemos en instantes`,
    message: 'Continuidad automática de estación · Señal FAST lineal',
    subtitle: 'Playout Lab · Emisión 24/7',
    accentHex: '#F59E0B',
    audioMode: 'ambient_loop',
    updatedAt: now,
  };

  const loopConfig: LoopConfig = {
    active: false,
    activatedAt: null,
    reason: 'Standby operativo',
    items: [
      { id: 'loop-1', assetId: 'asset-bumper-id', title: 'Margarita ID 10s', durationSec: 10, order: 1 },
      { id: 'loop-2', assetId: 'asset-promo-prime', title: 'Promo Prime Nocturno 20s', durationSec: 20, order: 2 },
      { id: 'loop-3', assetId: 'asset-slate-margarita', title: 'Slate Continuidad Margarita Channel', durationSec: 300, order: 3 },
    ],
  };

  const vodMetaOverrides: VodMetaOverridesMap = {
    'asset-doc-patagonia': {
      overrideTitle: 'Patagonia Costa Sur (Edición Broadcast)',
      customTags: ['hdr-sdr-lut', 'closed-captions-es'],
      notes: 'Corte maestro sin destrucción en disco; nodos marcados a los 14m y 29m.',
    },
  };

  const compiled = compileLinearSchedule({
    grid: initialGrid,
    programs: initialPrograms,
    assets: initialSources,
    pods: initialPods,
    cues: initialCues,
    metadataConfig,
  });

  const liveNow: LiveNowState = computeLiveNowState(compiled, loopConfig, metadataConfig);

  writeJson(resolveConfinedPath(LAB_DIR, 'sources.json'), initialSources);
  writeJson(resolveConfinedPath(LAB_DIR, 'vod-durations.json'), vodDurations);
  writeJson(resolveConfinedPath(LAB_DIR, 'cues.json'), initialCues);
  writeJson(resolveConfinedPath(LAB_DIR, 'programs.json'), initialPrograms);
  writeJson(resolveConfinedPath(LAB_DIR, 'grid.json'), initialGrid);
  writeJson(resolveConfinedPath(LAB_DIR, 'schedule.json'), compiled);
  writeJson(resolveConfinedPath(LAB_DIR, 'loop.json'), loopConfig);
  writeJson(resolveConfinedPath(LAB_DIR, 'live-now.json'), liveNow);
  writeJson(resolveConfinedPath(LAB_DIR, 'slate-info.json'), slateInfo);
  writeJson(resolveConfinedPath(LAB_DIR, 'metadata-config.json'), metadataConfig);
  writeJson(resolveConfinedPath(LAB_DIR, 'epg-config.json'), epgConfig);
  writeJson(resolveConfinedPath(LAB_DIR, 'vod-meta-overrides.json'), vodMetaOverrides);

  writeJson(resolveConfinedPath(LAB_AD_DIR, 'campaigns.json'), initialCampaigns);
  writeJson(resolveConfinedPath(LAB_AD_DIR, 'creatives.json'), initialCreatives);
  writeJson(resolveConfinedPath(LAB_AD_DIR, 'pods.json'), initialPods);
  writeJson(resolveConfinedPath(LAB_AD_DIR, 'triggers.json'), initialTriggers);
  writeJson(resolveConfinedPath(LAB_AD_DIR, 'cursors.json'), initialCursors);
  writeJson(resolveConfinedPath(LAB_AD_DIR, 'last-delivery.json'), initialLastDelivery);

  for (const asset of initialSources) {
    syncVodSidecar(asset, initialCues[asset.id], vodMetaOverrides[asset.id]);
  }
}

export function computeLiveNowState(
  schedule: CompiledSchedule,
  loop: LoopConfig,
  metadataConfig: MetadataConfig
): LiveNowState {
  const nowDate = new Date();
  const secOfDay = nowDate.getHours() * 3600 + nowDate.getMinutes() * 60 + nowDate.getSeconds();

  if (loop.active) {
    return {
      channel: metadataConfig.channelName,
      mode: 'contingency_loop',
      hlsUrl: '/api/hls/live.m3u8',
      currentClock: formatClock(secOfDay),
      currentItem: null,
      nextItem: null,
      elapsedSec: 0,
      remainingSec: loop.items[0]?.durationSec ?? 60,
      scte35Active: false,
      activeScteEventId: null,
      updatedAt: nowDate.toISOString(),
    };
  }

  let currentItem: PlayoutQueueItem | null = null;
  let nextItem: PlayoutQueueItem | null = null;
  for (let i = 0; i < schedule.queue.length; i++) {
    const q = schedule.queue[i];
    if (secOfDay >= q.startSecOfDay && secOfDay < q.endSecOfDay) {
      currentItem = q;
      nextItem = schedule.queue[i + 1] ?? schedule.queue[0] ?? null;
      break;
    }
  }
  if (!currentItem && schedule.queue.length > 0) {
    currentItem = schedule.queue[0];
    nextItem = schedule.queue[1] ?? null;
  }

  const elapsedSec = currentItem ? Math.max(0, secOfDay - currentItem.startSecOfDay) : 0;
  const remainingSec = currentItem ? Math.max(0, currentItem.endSecOfDay - secOfDay) : 0;
  const scte35Active = Boolean(currentItem?.scte35 && currentItem.scte35.signal === 'CUE-OUT');

  return {
    channel: metadataConfig.channelName,
    mode: currentItem ? 'linear' : 'slate',
    hlsUrl: '/api/hls/live.m3u8',
    currentClock: formatClock(secOfDay),
    currentItem,
    nextItem,
    elapsedSec,
    remainingSec,
    scte35Active,
    activeScteEventId: scte35Active ? currentItem?.scte35?.eventId ?? null : null,
    updatedAt: nowDate.toISOString(),
  };
}

function listBackups(): BackupEntry[] {
  const entries: BackupEntry[] = [];
  const dirs: Array<{ dir: string; kind: BackupEntry['kind'] }> = [
    { dir: GRID_BACKUPS_DIR, kind: 'grid-backup' },
    { dir: AD_META_BACKUPS_DIR, kind: 'ad-meta-backup' },
    { dir: CHECKPOINTS_DIR, kind: 'checkpoint' },
  ];

  for (const { dir, kind } of dirs) {
    if (!fs.existsSync(dir)) continue;
    for (const fileName of fs.readdirSync(dir)) {
      if (!fileName.endsWith('.json')) continue;
      const fullPath = resolveConfinedPath(dir, fileName);
      const stat = fs.statSync(fullPath);
      const parsed = readJson<{ label?: string; createdAt?: string }>(fullPath, {});
      entries.push({
        id: `${kind}:${fileName}`,
        fileName,
        kind,
        label: parsed.label ?? fileName.replace('.json', ''),
        createdAt: parsed.createdAt ?? stat.mtime.toISOString(),
        sizeBytes: stat.size,
      });
    }
  }

  return entries.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export function getWorkspaceState(): LabWorkspaceState {
  seedInitialLab();

  const sources = readJson<MediaAsset[]>(resolveConfinedPath(LAB_DIR, 'sources.json'), []);
  const vodDurations = readJson<Record<string, number>>(resolveConfinedPath(LAB_DIR, 'vod-durations.json'), {});
  const cues = readJson<VodCueMap>(resolveConfinedPath(LAB_DIR, 'cues.json'), {});
  const programs = readJson<ProgramContainer[]>(resolveConfinedPath(LAB_DIR, 'programs.json'), []);
  const grid = readJson<GridSlot[]>(resolveConfinedPath(LAB_DIR, 'grid.json'), []);
  const schedule = readJson<CompiledSchedule>(resolveConfinedPath(LAB_DIR, 'schedule.json'), {
    compiledAt: new Date().toISOString(),
    channelName: INTERNAL_PROJECT_BASE,
    totalDurationSec: 0,
    itemCount: 0,
    validGrid: true,
    issues: [],
    queue: [],
  });
  const loop = readJson<LoopConfig>(resolveConfinedPath(LAB_DIR, 'loop.json'), {
    active: false,
    activatedAt: null,
    reason: '',
    items: [],
  });
  const slateInfo = readJson<SlateInfo>(resolveConfinedPath(LAB_DIR, 'slate-info.json'), {
    activeSlateId: 'asset-slate-margarita',
    title: 'Slate Estación',
    message: 'Continuidad automática',
    subtitle: INTERNAL_PROJECT_BASE,
    accentHex: '#F59E0B',
    audioMode: 'ambient_loop',
    updatedAt: new Date().toISOString(),
  });
  const rawMetadataConfig = readJson<MetadataConfig>(resolveConfinedPath(LAB_DIR, 'metadata-config.json'), {
    channelName: INTERNAL_PROJECT_BASE,
    channelSlug: 'puig',
    internalBaseName: INTERNAL_PROJECT_BASE,
    enforceFiveMinBoundaries: true,
    overflowPolicy: 'trim',
    defaultRating: 'ATP',
    autoFillerAssetId: 'asset-slate-margarita',
    hlsSegmentDurationSec: 4,
    hlsWindowSegments: 12,
    targetResolution: '1280x720',
    targetFps: 30,
    targetFrameRateMode: 'CFR',
    strictProfileValidation: true,
    scte35Enabled: true,
    scte35DefaultPreRollSec: 2,
    updatedAt: new Date().toISOString(),
  });
  const metadataConfig: MetadataConfig = {
    ...rawMetadataConfig,
    channelName: rawMetadataConfig.channelName?.trim() || INTERNAL_PROJECT_BASE,
    channelSlug: rawMetadataConfig.channelSlug?.trim() || 'puig',
    internalBaseName: rawMetadataConfig.internalBaseName?.trim() || INTERNAL_PROJECT_BASE,
    hlsSegmentDurationSec: rawMetadataConfig.hlsSegmentDurationSec || 4,
    targetResolution: rawMetadataConfig.targetResolution || '1280x720',
    targetFps: rawMetadataConfig.targetFps || 30,
    targetFrameRateMode: rawMetadataConfig.targetFrameRateMode || 'CFR',
    strictProfileValidation: rawMetadataConfig.strictProfileValidation ?? true,
  };
  const epgConfig = readJson<EpgConfig>(resolveConfinedPath(LAB_DIR, 'epg-config.json'), {
    channelId: 'puig.fast.tv',
    displayName: metadataConfig.channelName,
    language: 'es',
    timezone: 'America/Argentina/Buenos_Aires',
    lookaheadHours: 24,
    includeRatings: true,
    epgOutputUrl: '/api/hls/epg.xml',
    updatedAt: new Date().toISOString(),
  });
  const vodMetaOverrides = readJson<VodMetaOverridesMap>(resolveConfinedPath(LAB_DIR, 'vod-meta-overrides.json'), {});

  const campaigns = readJson<AdCampaign[]>(resolveConfinedPath(LAB_AD_DIR, 'campaigns.json'), []);
  const creatives = readJson<AdCreative[]>(resolveConfinedPath(LAB_AD_DIR, 'creatives.json'), []);
  const pods = readJson<AdPod[]>(resolveConfinedPath(LAB_AD_DIR, 'pods.json'), []);
  const triggers = readJson<ScteTriggerRule[]>(resolveConfinedPath(LAB_AD_DIR, 'triggers.json'), []);
  const cursors = readJson<AdCursorsMap>(resolveConfinedPath(LAB_AD_DIR, 'cursors.json'), {});
  const lastDelivery = readJson<LastDeliveryState>(resolveConfinedPath(LAB_AD_DIR, 'last-delivery.json'), {
    lastUpdatedAt: new Date().toISOString(),
    lastPodId: null,
    lastCreativeId: null,
    lastScteEventId: null,
    asRunLog: [],
  });

  const gridIssues = validateGrid(grid, programs, metadataConfig.enforceFiveMinBoundaries);
  const profileAudit = auditTechnicalProfiles(sources, programs, pods, loop, metadataConfig);
  const liveNow = computeLiveNowState(schedule, loop, metadataConfig);
  writeJson(resolveConfinedPath(LAB_DIR, 'live-now.json'), liveNow);

  return {
    sources,
    vodDurations,
    cues,
    programs,
    grid,
    gridIssues,
    schedule,
    loop,
    liveNow,
    slateInfo,
    metadataConfig,
    epgConfig,
    vodMetaOverrides,
    ad: {
      campaigns,
      creatives,
      pods,
      triggers,
      cursors,
      lastDelivery,
    },
    backups: listBackups(),
    hlsManifestPreview: buildHlsManifest(schedule, loop, metadataConfig, slateInfo),
    profileAudit,
  };
}

function auditTechnicalProfiles(
  sources: MediaAsset[],
  programs: ProgramContainer[],
  pods: AdPod[],
  loop: LoopConfig,
  metadataConfig: MetadataConfig
): TechnicalProfileIssue[] {
  if (metadataConfig.strictProfileValidation === false) return [];
  const targetRes = metadataConfig.targetResolution || '1280x720';
  const targetFps = metadataConfig.targetFps || 30;
  const targetRateMode: FrameRateMode = metadataConfig.targetFrameRateMode || 'CFR';
  const targetSegSec = metadataConfig.hlsSegmentDurationSec || 4;

  const programAssetIds = new Set<string>();
  for (const p of programs) {
    for (const item of p.items) {
      if (item.assetId) programAssetIds.add(item.assetId);
    }
  }
  const podAssetIds = new Set<string>();
  for (const pod of pods) {
    for (const pi of pod.items) {
      if (pi.assetId) podAssetIds.add(pi.assetId);
    }
    if (pod.fallbackAssetId) podAssetIds.add(pod.fallbackAssetId);
  }
  const loopAssetIds = new Set<string>(loop.items.map((li) => li.assetId));

  const issues: TechnicalProfileIssue[] = [];
  for (const asset of sources) {
    const reasons: string[] = [];
    const assetRateMode: FrameRateMode = asset.frameRateMode || 'CFR';
    if (asset.resolution !== targetRes) {
      reasons.push(`Resolución ${asset.resolution} ≠ ${targetRes}`);
    }
    if (Math.abs((asset.fps || 0) - targetFps) > 0.05) {
      reasons.push(`FPS ${asset.fps} ≠ ${targetFps}`);
    }
    if (assetRateMode !== targetRateMode) {
      reasons.push(`Modo FPS ${assetRateMode} ≠ ${targetRateMode}`);
    }
    if (asset.segmentDurationSec && asset.segmentDurationSec !== targetSegSec) {
      reasons.push(`Segmento ${asset.segmentDurationSec}s ≠ ${targetSegSec}s`);
    }
    if (reasons.length > 0) {
      issues.push({
        assetId: asset.id,
        title: asset.title,
        kind: asset.kind,
        actualResolution: asset.resolution,
        actualFps: asset.fps,
        actualFrameRateMode: assetRateMode,
        actualSegmentSec: asset.segmentDurationSec,
        reasons,
        usedInPrograms: programAssetIds.has(asset.id),
        usedInPods: podAssetIds.has(asset.id),
        usedInLoop: loopAssetIds.has(asset.id),
      });
    }
  }
  return issues;
}

export function recompileAndSaveSchedule(): LabWorkspaceState {
  const state = getWorkspaceState();
  const compiled = compileLinearSchedule({
    grid: state.grid,
    programs: state.programs,
    assets: state.sources,
    pods: state.ad.pods,
    cues: state.cues,
    metadataConfig: state.metadataConfig,
  });
  writeJson(resolveConfinedPath(LAB_DIR, 'schedule.json'), compiled);
  const liveNow = computeLiveNowState(compiled, state.loop, state.metadataConfig);
  writeJson(resolveConfinedPath(LAB_DIR, 'live-now.json'), liveNow);
  return getWorkspaceState();
}

export function ingestMediaAsset(input: {
  title: string;
  slug?: string;
  kind: MediaAsset['kind'];
  category: string;
  tags: string[];
  rating: ContentRating;
  durationSec: number;
  fileName?: string;
  mediaUrl?: string;
  resolution?: string;
  fps?: number;
  frameRateMode?: FrameRateMode;
  segmentDurationSec?: number;
}): LabWorkspaceState {
  const state = getWorkspaceState();
  const rawSlug =
    input.slug?.trim() ||
    input.title
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 60) ||
    `asset-${Date.now()}`;
  const safeSlug = assertSafeSlug(
    state.sources.some((s) => s.slug === rawSlug) ? `${rawSlug}-${Date.now().toString().slice(-4)}` : rawSlug
  );
  const now = new Date().toISOString();
  const id = `asset-${crypto.randomUUID().slice(0, 8)}`;

  const newAsset: MediaAsset = {
    id,
    slug: safeSlug,
    title: input.title.trim(),
    kind: input.kind,
    category: input.category.trim() || 'General',
    tags: input.tags.map((t) => t.trim()).filter(Boolean),
    rating: input.rating,
    durationSec: Math.max(1, Math.round(input.durationSec)),
    fileName: input.fileName || `${safeSlug}.mp4`,
    filePath: input.mediaUrl || `/vod-lab/${safeSlug}/master.mp4`,
    mediaUrl: input.mediaUrl,
    videoCodec: 'H.264 High@L4.1',
    audioCodec: 'AAC-LC 48kHz',
    resolution: input.resolution || state.metadataConfig.targetResolution || '1280x720',
    fps: input.fps || state.metadataConfig.targetFps || 30,
    frameRateMode: input.frameRateMode === 'VFR' ? 'VFR' : state.metadataConfig.targetFrameRateMode || 'CFR',
    segmentDurationSec: input.segmentDurationSec || state.metadataConfig.hlsSegmentDurationSec || 4,
    ingestedAt: now,
    updatedAt: now,
  };

  const nextSources = [newAsset, ...state.sources];
  const nextDurations = { ...state.vodDurations, [newAsset.id]: newAsset.durationSec };
  writeJson(resolveConfinedPath(LAB_DIR, 'sources.json'), nextSources);
  writeJson(resolveConfinedPath(LAB_DIR, 'vod-durations.json'), nextDurations);
  syncVodSidecar(newAsset);

  return getWorkspaceState();
}

export function renameAndUpdateAssetWithoutBreakingLinks(input: {
  assetId: string;
  title: string;
  slug: string;
  category: string;
  tags: string[];
  rating: ContentRating;
  durationSec?: number;
  resolution?: string;
  fps?: number;
  frameRateMode?: FrameRateMode;
  segmentDurationSec?: number;
}): LabWorkspaceState {
  const state = getWorkspaceState();
  const existing = state.sources.find((s) => s.id === input.assetId);
  if (!existing) throw new Error('Activo no encontrado.');

  const newSlug = assertSafeSlug(input.slug);
  const duplicateSlug = state.sources.find((s) => s.id !== input.assetId && s.slug === newSlug);
  if (duplicateSlug) {
    throw new Error(`El slug "${newSlug}" ya está asignado a otro archivo.`);
  }

  const oldSlug = assertSafeSlug(existing.slug);
  const now = new Date().toISOString();
  const nextTitle = input.title.trim() || existing.title;
  const nextDuration = input.durationSec ? Math.max(1, Math.round(input.durationSec)) : existing.durationSec;

  // Rename vod-lab/<oldSlug> folder atomically if slug changed
  if (oldSlug !== newSlug) {
    const oldFolder = resolveConfinedPath(VOD_LAB_DIR, oldSlug);
    const newFolder = resolveConfinedPath(VOD_LAB_DIR, newSlug);
    if (fs.existsSync(oldFolder) && !fs.existsSync(newFolder)) {
      fs.renameSync(oldFolder, newFolder);
    }
  }

  const updatedAsset: MediaAsset = {
    ...existing,
    slug: newSlug,
    title: nextTitle,
    category: input.category.trim() || existing.category,
    tags: input.tags.map((t) => t.trim()).filter(Boolean),
    rating: input.rating,
    durationSec: nextDuration,
    resolution: input.resolution?.trim() || existing.resolution,
    fps: input.fps && Number.isFinite(input.fps) && input.fps > 0 ? input.fps : existing.fps,
    frameRateMode:
      input.frameRateMode === 'CFR' || input.frameRateMode === 'VFR'
        ? input.frameRateMode
        : existing.frameRateMode || 'CFR',
    segmentDurationSec:
      input.segmentDurationSec && Number.isFinite(input.segmentDurationSec) && input.segmentDurationSec > 0
        ? Math.round(input.segmentDurationSec)
        : existing.segmentDurationSec,
    fileName: `${newSlug}.mp4`,
    filePath: existing.mediaUrl ? existing.mediaUrl : `/vod-lab/${newSlug}/master.mp4`,
    updatedAt: now,
  };

  const nextSources = state.sources.map((s) => (s.id === input.assetId ? updatedAsset : s));
  const nextDurations = { ...state.vodDurations, [input.assetId]: nextDuration };

  // Propagate title updates into programs, pods, creatives, and loop items without breaking IDs
  const nextPrograms = state.programs.map((p) =>
    recalculateProgram(
      {
        ...p,
        items: p.items.map((item) =>
          item.assetId === input.assetId && item.itemType === 'asset'
            ? { ...item, title: nextTitle, durationSec: item.segmentId ? item.durationSec : nextDuration }
            : item
        ),
      },
      state.metadataConfig.overflowPolicy
    )
  );

  const nextCreatives = state.ad.creatives.map((c) =>
    c.assetId === input.assetId ? { ...c, title: nextTitle, durationSec: nextDuration } : c
  );

  const nextPods = state.ad.pods.map((pod) =>
    recalculateAdPod(
      {
        ...pod,
        items: pod.items.map((pi) =>
          pi.assetId === input.assetId && !pi.autoFiller ? { ...pi, title: nextTitle, durationSec: nextDuration } : pi
        ),
      },
      nextSources
    )
  );

  const nextLoop: LoopConfig = {
    ...state.loop,
    items: state.loop.items.map((li) =>
      li.assetId === input.assetId ? { ...li, title: nextTitle, durationSec: nextDuration } : li
    ),
  };

  writeJson(resolveConfinedPath(LAB_DIR, 'sources.json'), nextSources);
  writeJson(resolveConfinedPath(LAB_DIR, 'vod-durations.json'), nextDurations);
  writeJson(resolveConfinedPath(LAB_DIR, 'programs.json'), nextPrograms);
  writeJson(resolveConfinedPath(LAB_AD_DIR, 'creatives.json'), nextCreatives);
  writeJson(resolveConfinedPath(LAB_AD_DIR, 'pods.json'), nextPods);
  writeJson(resolveConfinedPath(LAB_DIR, 'loop.json'), nextLoop);

  syncVodSidecar(updatedAsset, state.cues[updatedAsset.id], state.vodMetaOverrides[updatedAsset.id]);

  return recompileAndSaveSchedule();
}

export function normalizeAssetsToChannelProfile(assetIds?: string[]): LabWorkspaceState {
  const state = getWorkspaceState();
  const targetRes = state.metadataConfig.targetResolution || '1280x720';
  const targetFps = state.metadataConfig.targetFps || 30;
  const targetRateMode = state.metadataConfig.targetFrameRateMode || 'CFR';
  const targetSeg = state.metadataConfig.hlsSegmentDurationSec || 4;
  const idSet = assetIds && assetIds.length > 0 ? new Set(assetIds) : null;
  const now = new Date().toISOString();

  const nextSources = state.sources.map((asset) => {
    if (idSet && !idSet.has(asset.id)) return asset;
    const updated: MediaAsset = {
      ...asset,
      resolution: targetRes,
      fps: targetFps,
      frameRateMode: targetRateMode,
      segmentDurationSec: targetSeg,
      updatedAt: now,
    };
    syncVodSidecar(updated, state.cues[updated.id], state.vodMetaOverrides[updated.id]);
    return updated;
  });

  writeJson(resolveConfinedPath(LAB_DIR, 'sources.json'), nextSources);
  return recompileAndSaveSchedule();
}

export function saveVodCues(
  assetId: string,
  segments: VirtualSegment[],
  nodes: CueNode[],
  hiddenRanges: HiddenRange[] = []
): LabWorkspaceState {
  const state = getWorkspaceState();
  const asset = state.sources.find((s) => s.id === assetId);
  if (!asset) throw new Error('Activo maestro no encontrado.');

  const sanitizedSegments = segments
    .map((s) => ({
      ...s,
      inSec: Math.max(0, Math.min(asset.durationSec - 1, Math.round(s.inSec))),
      outSec: Math.max(1, Math.min(asset.durationSec, Math.round(s.outSec))),
    }))
    .filter((s) => s.outSec > s.inSec)
    .sort((a, b) => a.inSec - b.inSec);

  const sanitizedNodes = nodes
    .map((n) => ({
      ...n,
      atSec: Math.max(1, Math.min(asset.durationSec - 1, Math.round(n.atSec))),
      durationSec: Math.max(5, Math.round(n.durationSec)),
    }))
    .sort((a, b) => a.atSec - b.atSec);

  const sanitizedHiddenRanges = hiddenRanges
    .map((h) => ({
      ...h,
      startSec: Math.max(0, Math.min(asset.durationSec - 1, Math.round(h.startSec))),
      endSec: Math.max(1, Math.min(asset.durationSec, Math.round(h.endSec))),
    }))
    .filter((h) => h.endSec > h.startSec)
    .sort((a, b) => a.startSec - b.startSec);

  const nextCues: VodCueMap = {
    ...state.cues,
    [assetId]: {
      assetId,
      segments: sanitizedSegments,
      nodes: sanitizedNodes,
      hiddenRanges: sanitizedHiddenRanges,
      updatedAt: new Date().toISOString(),
    },
  };

  writeJson(resolveConfinedPath(LAB_DIR, 'cues.json'), nextCues);
  syncVodSidecar(asset, nextCues[assetId], state.vodMetaOverrides[assetId]);
  return recompileAndSaveSchedule();
}

export function saveProgramContainer(programInput: ProgramContainer): LabWorkspaceState {
  const state = getWorkspaceState();
  const mins = Number(programInput.targetMinutes);
  if (!Number.isFinite(mins) || mins < 5 || mins > 720 || mins % 5 !== 0) {
    throw new Error('El contenedor debe ser múltiplo exacto de 5 minutos (mínimo 5m, máximo 720m).');
  }

  const normalized = recalculateProgram(programInput, state.metadataConfig.overflowPolicy);
  const exists = state.programs.some((p) => p.id === normalized.id);
  const nextPrograms = exists
    ? state.programs.map((p) => (p.id === normalized.id ? normalized : p))
    : [normalized, ...state.programs];

  // Keep grid slot titles/durations synchronized if container duration changed
  const nextGrid = state.grid.map((slot) => {
    if (slot.programId !== normalized.id) return slot;
    const endMin = Math.min(1440, slot.startMin + normalized.targetMinutes);
    return {
      ...slot,
      programTitle: normalized.title,
      category: normalized.category,
      rating: normalized.rating,
      durationMin: endMin - slot.startMin,
      endMin,
      endTime: formatMinClock(endMin),
    };
  });

  writeJson(resolveConfinedPath(LAB_DIR, 'programs.json'), nextPrograms);
  writeJson(resolveConfinedPath(LAB_DIR, 'grid.json'), nextGrid);
  return recompileAndSaveSchedule();
}

export function saveAdPod(podInput: AdPod): LabWorkspaceState {
  const state = getWorkspaceState();
  // Backup ad metadata automatically before mutating
  const backupName = `ad-meta-${Date.now()}.json`;
  writeJson(resolveConfinedPath(AD_META_BACKUPS_DIR, backupName), {
    label: `Auto-backup previo a editar tanda ${podInput.name}`,
    createdAt: new Date().toISOString(),
    campaigns: state.ad.campaigns,
    creatives: state.ad.creatives,
    pods: state.ad.pods,
  });

  const normalized = recalculateAdPod(podInput, state.sources);
  const exists = state.ad.pods.some((p) => p.id === normalized.id);
  const nextPods = exists
    ? state.ad.pods.map((p) => (p.id === normalized.id ? normalized : p))
    : [normalized, ...state.ad.pods];

  // Sync programs that reference this pod
  const nextPrograms = state.programs.map((prog) =>
    recalculateProgram(
      {
        ...prog,
        items: prog.items.map((item) =>
          item.itemType === 'ad_pod' && item.podId === normalized.id
            ? { ...item, title: normalized.name, durationSec: normalized.targetDurationSec }
            : item
        ),
      },
      state.metadataConfig.overflowPolicy
    )
  );

  // Record delivery / cursor update
  const nextLastDelivery: LastDeliveryState = {
    ...state.ad.lastDelivery,
    lastUpdatedAt: new Date().toISOString(),
    lastPodId: normalized.id,
    lastScteEventId: String(normalized.scte35.spliceEventId),
  };

  writeJson(resolveConfinedPath(LAB_AD_DIR, 'pods.json'), nextPods);
  writeJson(resolveConfinedPath(LAB_DIR, 'programs.json'), nextPrograms);
  writeJson(resolveConfinedPath(LAB_AD_DIR, 'last-delivery.json'), nextLastDelivery);
  return recompileAndSaveSchedule();
}

export function saveAdCampaignsAndTriggers(payload: {
  campaigns?: AdCampaign[];
  creatives?: AdCreative[];
  triggers?: ScteTriggerRule[];
}): LabWorkspaceState {
  const state = getWorkspaceState();
  const backupName = `ad-meta-${Date.now()}.json`;
  writeJson(resolveConfinedPath(AD_META_BACKUPS_DIR, backupName), {
    label: 'Respaldo de campañas, creativos y triggers SCTE-35',
    createdAt: new Date().toISOString(),
    campaigns: state.ad.campaigns,
    creatives: state.ad.creatives,
    pods: state.ad.pods,
    triggers: state.ad.triggers,
  });

  if (payload.campaigns) writeJson(resolveConfinedPath(LAB_AD_DIR, 'campaigns.json'), payload.campaigns);
  if (payload.creatives) writeJson(resolveConfinedPath(LAB_AD_DIR, 'creatives.json'), payload.creatives);
  if (payload.triggers) writeJson(resolveConfinedPath(LAB_AD_DIR, 'triggers.json'), payload.triggers);
  return getWorkspaceState();
}

export function simulateAdRotationServe(podId: string): LabWorkspaceState {
  const state = getWorkspaceState();
  const pod = state.ad.pods.find((p) => p.id === podId);
  if (!pod) throw new Error('Tanda no encontrada.');

  const activeCreatives = state.ad.creatives.filter((c) => c.active);
  const cursors = { ...state.ad.cursors };
  const primaryCampaign = state.ad.campaigns.find((c) => c.active);

  let servedCreative = activeCreatives[0] ?? null;
  if (primaryCampaign && activeCreatives.length > 0) {
    const prevCursor = cursors[primaryCampaign.id]?.lastCreativeIndex ?? -1;
    const nextIndex = (prevCursor + 1) % activeCreatives.length;
    servedCreative = activeCreatives[nextIndex];
    cursors[primaryCampaign.id] = {
      lastCreativeIndex: nextIndex,
      totalServes: (cursors[primaryCampaign.id]?.totalServes ?? 0) + 1,
      updatedAt: new Date().toISOString(),
    };
  }

  const now = new Date().toISOString();
  const newAsRun: AsRunRecord = {
    id: `ar-${Date.now()}`,
    timestamp: now,
    eventType: pod.scte35.enabled ? 'SCTE35_CUE_OUT' : 'AD_POD',
    title: `${pod.name} · ${servedCreative?.title ?? 'Fallback'}`,
    podId: pod.id,
    scteEventId: pod.scte35.enabled ? String(pod.scte35.spliceEventId) : undefined,
    durationSec: pod.targetDurationSec,
    status: pod.slatePaddingSec > 0 ? 'AIRED' : 'AIRED',
  };

  const nextLastDelivery: LastDeliveryState = {
    lastUpdatedAt: now,
    lastPodId: pod.id,
    lastCreativeId: servedCreative?.id ?? null,
    lastScteEventId: String(pod.scte35.spliceEventId),
    asRunLog: [newAsRun, ...state.ad.lastDelivery.asRunLog].slice(0, 60),
  };

  writeJson(resolveConfinedPath(LAB_AD_DIR, 'cursors.json'), cursors);
  writeJson(resolveConfinedPath(LAB_AD_DIR, 'last-delivery.json'), nextLastDelivery);
  return getWorkspaceState();
}

export function saveGridSlots(slots: GridSlot[], createBackupLabel?: string): LabWorkspaceState {
  const state = getWorkspaceState();
  if (createBackupLabel) {
    const backupFile = `grid-${Date.now()}.json`;
    writeJson(resolveConfinedPath(GRID_BACKUPS_DIR, backupFile), {
      label: createBackupLabel,
      createdAt: new Date().toISOString(),
      grid: state.grid,
    });
  }

  const normalized = [...slots]
    .map((s) => {
      const startMin = parseClockToMin(s.startTime);
      const prog = state.programs.find((p) => p.id === s.programId);
      const durMin = prog ? prog.targetMinutes : Math.max(5, s.durationMin);
      const endMin = Math.min(1440, startMin + durMin);
      return {
        ...s,
        startMin,
        endMin,
        durationMin: endMin - startMin,
        startTime: formatMinClock(startMin),
        endTime: formatMinClock(endMin),
        programTitle: prog?.title ?? s.programTitle,
        category: prog?.category ?? s.category,
        rating: prog?.rating ?? s.rating,
      };
    })
    .sort((a, b) => a.startMin - b.startMin);

  writeJson(resolveConfinedPath(LAB_DIR, 'grid.json'), normalized);
  return recompileAndSaveSchedule();
}

export function saveLoopAndSlate(payload: { loop?: LoopConfig; slateInfo?: SlateInfo }): LabWorkspaceState {
  const state = getWorkspaceState();
  if (payload.loop) {
    const wasActive = state.loop.active;
    const nextLoop: LoopConfig = {
      ...payload.loop,
      activatedAt: payload.loop.active ? payload.loop.activatedAt ?? new Date().toISOString() : null,
    };
    writeJson(resolveConfinedPath(LAB_DIR, 'loop.json'), nextLoop);

    if (wasActive !== nextLoop.active) {
      const asRunRecord: AsRunRecord = {
        id: `ar-loop-${Date.now()}`,
        timestamp: new Date().toISOString(),
        eventType: 'LOOP_SWITCH',
        title: nextLoop.active
          ? `Activado Loop de Contingencia (${nextLoop.reason || 'Manual'})`
          : 'Retorno a Parrilla Lineal Automática',
        durationSec: 0,
        status: 'AIRED',
      };
      writeJson(resolveConfinedPath(LAB_AD_DIR, 'last-delivery.json'), {
        ...state.ad.lastDelivery,
        lastUpdatedAt: new Date().toISOString(),
        asRunLog: [asRunRecord, ...state.ad.lastDelivery.asRunLog].slice(0, 60),
      });
    }
  }
  if (payload.slateInfo) {
    writeJson(resolveConfinedPath(LAB_DIR, 'slate-info.json'), {
      ...payload.slateInfo,
      updatedAt: new Date().toISOString(),
    });
  }
  return recompileAndSaveSchedule();
}

export function saveEngineSettings(payload: {
  metadataConfig?: MetadataConfig;
  epgConfig?: EpgConfig;
  vodMetaOverrides?: VodMetaOverridesMap;
}): LabWorkspaceState {
  const state = getWorkspaceState();
  if (payload.metadataConfig) {
    const cleanName = String(payload.metadataConfig.channelName ?? '').trim().slice(0, 80);
    if (!cleanName) {
      throw new Error('El nombre del proyecto/canal es obligatorio.');
    }
    const cleanSlug = payload.metadataConfig.channelSlug?.trim()
      ? assertSafeSlug(payload.metadataConfig.channelSlug)
      : slugifyChannelName(cleanName);
    const cleanBase =
      String(payload.metadataConfig.internalBaseName ?? state.metadataConfig.internalBaseName ?? INTERNAL_PROJECT_BASE)
        .trim()
        .slice(0, 32) || INTERNAL_PROJECT_BASE;

    const nextMeta: MetadataConfig = {
      ...payload.metadataConfig,
      channelName: cleanName,
      channelSlug: cleanSlug,
      internalBaseName: cleanBase,
      updatedAt: new Date().toISOString(),
    };
    writeJson(resolveConfinedPath(LAB_DIR, 'metadata-config.json'), nextMeta);
    // Recalculate programs if overflowPolicy changed
    const nextPrograms = state.programs.map((p) => recalculateProgram(p, nextMeta.overflowPolicy));
    writeJson(resolveConfinedPath(LAB_DIR, 'programs.json'), nextPrograms);
  }
  if (payload.epgConfig) {
    writeJson(resolveConfinedPath(LAB_DIR, 'epg-config.json'), {
      ...payload.epgConfig,
      updatedAt: new Date().toISOString(),
    });
  }
  if (payload.vodMetaOverrides) {
    writeJson(resolveConfinedPath(LAB_DIR, 'vod-meta-overrides.json'), payload.vodMetaOverrides);
    for (const asset of state.sources) {
      if (payload.vodMetaOverrides[asset.id]) {
        syncVodSidecar(asset, state.cues[asset.id], payload.vodMetaOverrides[asset.id]);
      }
    }
  }
  return recompileAndSaveSchedule();
}

export function renameProject(input: {
  channelName: string;
  channelSlug?: string;
  internalBaseName?: string;
  syncEpg?: boolean;
  syncSlate?: boolean;
}): LabWorkspaceState {
  const state = getWorkspaceState();
  const cleanName = String(input.channelName ?? '').trim().slice(0, 80);
  if (!cleanName) {
    throw new Error('El nombre del proyecto/canal es obligatorio.');
  }

  const oldName = state.metadataConfig.channelName;
  const nextSlug = input.channelSlug?.trim()
    ? assertSafeSlug(input.channelSlug)
    : slugifyChannelName(cleanName);
  const nextBase =
    String(input.internalBaseName ?? state.metadataConfig.internalBaseName ?? INTERNAL_PROJECT_BASE)
      .trim()
      .slice(0, 32) || INTERNAL_PROJECT_BASE;

  const nextMeta: MetadataConfig = {
    ...state.metadataConfig,
    channelName: cleanName,
    channelSlug: nextSlug,
    internalBaseName: nextBase,
    updatedAt: new Date().toISOString(),
  };
  writeJson(resolveConfinedPath(LAB_DIR, 'metadata-config.json'), nextMeta);

  if (input.syncEpg ?? true) {
    const prevDisplay = state.epgConfig.displayName;
    const shouldUpdateDisplay =
      input.syncEpg === true ||
      prevDisplay === oldName ||
      prevDisplay === `${oldName} HD` ||
      prevDisplay === 'Margarita Channel HD' ||
      prevDisplay === 'Margarita Channel';
    writeJson(resolveConfinedPath(LAB_DIR, 'epg-config.json'), {
      ...state.epgConfig,
      displayName: shouldUpdateDisplay ? `${cleanName} HD` : prevDisplay,
      updatedAt: new Date().toISOString(),
    });
  }

  if (input.syncSlate ?? true) {
    const oldTitle = state.slateInfo.title;
    const nextTitle = oldTitle.includes(oldName)
      ? oldTitle.replace(oldName, cleanName)
      : oldTitle.includes('Margarita Channel')
        ? oldTitle.replace('Margarita Channel', cleanName)
        : `${cleanName} — Volvemos en instantes`;
    writeJson(resolveConfinedPath(LAB_DIR, 'slate-info.json'), {
      ...state.slateInfo,
      title: nextTitle,
      updatedAt: new Date().toISOString(),
    });
  }

  return recompileAndSaveSchedule();
}

export function createCheckpoint(label: string): LabWorkspaceState {
  const state = getWorkspaceState();
  const id = `checkpoint-${Date.now()}`;
  const filePath = resolveConfinedPath(CHECKPOINTS_DIR, `${id}.json`);
  writeJson(filePath, {
    id,
    label: label.trim() || `Checkpoint ${new Date().toLocaleString('es-AR')}`,
    createdAt: new Date().toISOString(),
    snapshot: {
      sources: state.sources,
      vodDurations: state.vodDurations,
      cues: state.cues,
      programs: state.programs,
      grid: state.grid,
      loop: state.loop,
      slateInfo: state.slateInfo,
      metadataConfig: state.metadataConfig,
      epgConfig: state.epgConfig,
      vodMetaOverrides: state.vodMetaOverrides,
      ad: state.ad,
    },
  });
  return getWorkspaceState();
}

export function restoreBackupOrCheckpoint(backupId: string): LabWorkspaceState {
  const [kind, fileName] = backupId.split(':');
  if (!fileName || !fileName.endsWith('.json') || fileName.includes('/') || fileName.includes('\\')) {
    throw new Error('Identificador de respaldo inválido.');
  }

  if (kind === 'grid-backup') {
    const data = readJson<{ grid?: GridSlot[] }>(resolveConfinedPath(GRID_BACKUPS_DIR, fileName), {});
    if (!data.grid) throw new Error('Archivo de respaldo de parrilla inválido.');
    writeJson(resolveConfinedPath(LAB_DIR, 'grid.json'), data.grid);
    return recompileAndSaveSchedule();
  }

  if (kind === 'ad-meta-backup') {
    const data = readJson<{
      campaigns?: AdCampaign[];
      creatives?: AdCreative[];
      pods?: AdPod[];
      triggers?: ScteTriggerRule[];
    }>(resolveConfinedPath(AD_META_BACKUPS_DIR, fileName), {});
    if (data.campaigns) writeJson(resolveConfinedPath(LAB_AD_DIR, 'campaigns.json'), data.campaigns);
    if (data.creatives) writeJson(resolveConfinedPath(LAB_AD_DIR, 'creatives.json'), data.creatives);
    if (data.pods) writeJson(resolveConfinedPath(LAB_AD_DIR, 'pods.json'), data.pods);
    if (data.triggers) writeJson(resolveConfinedPath(LAB_AD_DIR, 'triggers.json'), data.triggers);
    return recompileAndSaveSchedule();
  }

  if (kind === 'checkpoint') {
    const data = readJson<{ snapshot?: Record<string, unknown> }>(
      resolveConfinedPath(CHECKPOINTS_DIR, fileName),
      {}
    );
    if (!data.snapshot) throw new Error('Checkpoint inválido.');
    const s = data.snapshot as Partial<LabWorkspaceState>;
    if (s.sources) writeJson(resolveConfinedPath(LAB_DIR, 'sources.json'), s.sources);
    if (s.vodDurations) writeJson(resolveConfinedPath(LAB_DIR, 'vod-durations.json'), s.vodDurations);
    if (s.cues) writeJson(resolveConfinedPath(LAB_DIR, 'cues.json'), s.cues);
    if (s.programs) writeJson(resolveConfinedPath(LAB_DIR, 'programs.json'), s.programs);
    if (s.grid) writeJson(resolveConfinedPath(LAB_DIR, 'grid.json'), s.grid);
    if (s.loop) writeJson(resolveConfinedPath(LAB_DIR, 'loop.json'), s.loop);
    if (s.slateInfo) writeJson(resolveConfinedPath(LAB_DIR, 'slate-info.json'), s.slateInfo);
    if (s.metadataConfig) writeJson(resolveConfinedPath(LAB_DIR, 'metadata-config.json'), s.metadataConfig);
    if (s.epgConfig) writeJson(resolveConfinedPath(LAB_DIR, 'epg-config.json'), s.epgConfig);
    if (s.vodMetaOverrides) writeJson(resolveConfinedPath(LAB_DIR, 'vod-meta-overrides.json'), s.vodMetaOverrides);
    if (s.ad) {
      if (s.ad.campaigns) writeJson(resolveConfinedPath(LAB_AD_DIR, 'campaigns.json'), s.ad.campaigns);
      if (s.ad.creatives) writeJson(resolveConfinedPath(LAB_AD_DIR, 'creatives.json'), s.ad.creatives);
      if (s.ad.pods) writeJson(resolveConfinedPath(LAB_AD_DIR, 'pods.json'), s.ad.pods);
      if (s.ad.triggers) writeJson(resolveConfinedPath(LAB_AD_DIR, 'triggers.json'), s.ad.triggers);
      if (s.ad.cursors) writeJson(resolveConfinedPath(LAB_AD_DIR, 'cursors.json'), s.ad.cursors);
      if (s.ad.lastDelivery) writeJson(resolveConfinedPath(LAB_AD_DIR, 'last-delivery.json'), s.ad.lastDelivery);
    }
    return recompileAndSaveSchedule();
  }

  throw new Error('Tipo de respaldo desconocido.');
}

export function readRawLabFile(relPath: string): { path: string; content: string } {
  const cleanRel = relPath.replace(/^\/+/, '');
  let base = LAB_DIR;
  let sub = cleanRel;
  if (cleanRel.startsWith('lab/')) {
    base = LAB_DIR;
    sub = cleanRel.slice(4);
  } else if (cleanRel.startsWith('vod-lab/')) {
    base = VOD_LAB_DIR;
    sub = cleanRel.slice(8);
  } else {
    throw new Error('Solo se permite inspeccionar archivos dentro de lab/ o vod-lab/.');
  }
  const target = resolveConfinedPath(base, sub);
  if (!fs.existsSync(target) || !target.endsWith('.json')) {
    throw new Error('Archivo JSON no encontrado.');
  }
  return {
    path: cleanRel,
    content: fs.readFileSync(target, 'utf-8'),
  };
}

export function buildEpgXml(state: LabWorkspaceState): string {
  const today = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const baseName = state.metadataConfig.internalBaseName || INTERNAL_PROJECT_BASE;
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<tv generator-info-name="${escapeXml(state.metadataConfig.channelName)} (${escapeXml(baseName)}) Playout Lab">`,
    `  <channel id="${escapeXml(state.epgConfig.channelId)}">`,
    `    <display-name lang="${escapeXml(state.epgConfig.language)}">${escapeXml(state.epgConfig.displayName)}</display-name>`,
    '  </channel>',
  ];

  for (const slot of state.grid) {
    const startCompact = `${today}${slot.startTime.replace(':', '')}00`;
    const endCompact = `${today}${slot.endTime === '24:00' ? '235959' : slot.endTime.replace(':', '') + '00'}`;
    lines.push(`  <programme start="${startCompact}" stop="${endCompact}" channel="${escapeXml(state.epgConfig.channelId)}">`);
    lines.push(`    <title lang="${escapeXml(state.epgConfig.language)}">${escapeXml(slot.programTitle)}</title>`);
    lines.push(`    <category lang="${escapeXml(state.epgConfig.language)}">${escapeXml(slot.category)}</category>`);
    if (state.epgConfig.includeRatings) {
      lines.push(`    <rating><value>${escapeXml(slot.rating)}</value></rating>`);
    }
    lines.push('  </programme>');
  }
  lines.push('</tv>');
  return lines.join('\n');
}
