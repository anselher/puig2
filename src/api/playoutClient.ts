import type {
  AdCampaign,
  AdCreative,
  AdPod,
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
  VodMetaOverridesMap,
} from '../types/playout';

async function handleJson<T>(res: Response): Promise<T> {
  const rawText = await res.text();
  let data: { error?: string } | null = null;
  try {
    data = rawText ? (JSON.parse(rawText) as { error?: string }) : null;
  } catch {
    if (res.status === 413) {
      throw new Error('El video superó el límite de tamaño por petición HTTP.');
    }
    throw new Error(`El servidor devolvió una respuesta inesperada (HTTP ${res.status}).`);
  }
  if (!res.ok) {
    throw new Error(data?.error || `Error HTTP ${res.status}`);
  }
  return data as T;
}

const CHUNK_SIZE_BYTES = 4 * 1024 * 1024; // 4 MB chunks to avoid proxy 413 limits

export const playoutApi = {
  getWorkspace(): Promise<LabWorkspaceState> {
    return fetch('/api/workspace').then((r) => handleJson<LabWorkspaceState>(r));
  },

  async ingestMedia(formData: FormData): Promise<LabWorkspaceState> {
    const fileEntry = formData.get('file');
    if (fileEntry instanceof File && fileEntry.size > 2 * 1024 * 1024) {
      const totalChunks = Math.ceil(fileEntry.size / CHUNK_SIZE_BYTES);
      const uploadId = `up-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
      let uploadedFileName = '';
      let originalFileName = fileEntry.name;

      for (let i = 0; i < totalChunks; i++) {
        const start = i * CHUNK_SIZE_BYTES;
        const end = Math.min(fileEntry.size, start + CHUNK_SIZE_BYTES);
        const chunk = fileEntry.slice(start, end);
        const params = new URLSearchParams({
          uploadId,
          chunkIndex: String(i),
          totalChunks: String(totalChunks),
          fileName: fileEntry.name,
        });
        const chunkRes = await fetch(`/api/media/upload-chunk?${params.toString()}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/octet-stream' },
          body: chunk,
        });
        const chunkData = await handleJson<{
          completed: boolean;
          uploadedFileName?: string;
          originalFileName?: string;
        }>(chunkRes);
        if (chunkData.completed && chunkData.uploadedFileName) {
          uploadedFileName = chunkData.uploadedFileName;
          originalFileName = chunkData.originalFileName || fileEntry.name;
        }
      }

      const metaFd = new FormData();
      formData.forEach((value, key) => {
        if (key !== 'file') metaFd.append(key, value);
      });
      metaFd.append('uploadedFileName', uploadedFileName);
      metaFd.append('originalFileName', originalFileName);

      const ingestRes = await fetch('/api/media/ingest', { method: 'POST', body: metaFd });
      return handleJson<LabWorkspaceState>(ingestRes);
    }

    const res = await fetch('/api/media/ingest', { method: 'POST', body: formData });
    return handleJson<LabWorkspaceState>(res);
  },

  renameAsset(payload: {
    assetId: string;
    title: string;
    slug: string;
    category: string;
    tags: string[];
    rating: string;
    durationSec?: number;
    resolution?: string;
    fps?: number;
    frameRateMode?: 'CFR' | 'VFR';
    segmentDurationSec?: number;
  }): Promise<LabWorkspaceState> {
    return fetch('/api/media/rename', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }).then((r) => handleJson<LabWorkspaceState>(r));
  },

  normalizeProfile(assetIds?: string[]): Promise<LabWorkspaceState> {
    return fetch('/api/media/normalize-profile', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ assetIds }),
    }).then((r) => handleJson<LabWorkspaceState>(r));
  },

  saveCues(
    assetId: string,
    segments: VirtualSegment[],
    nodes: CueNode[],
    hiddenRanges: HiddenRange[] = []
  ): Promise<LabWorkspaceState> {
    return fetch(`/api/cues/${encodeURIComponent(assetId)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ segments, nodes, hiddenRanges }),
    }).then((r) => handleJson<LabWorkspaceState>(r));
  },

  saveProgram(program: ProgramContainer): Promise<LabWorkspaceState> {
    return fetch('/api/programs', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(program),
    }).then((r) => handleJson<LabWorkspaceState>(r));
  },

  saveAdPod(pod: AdPod): Promise<LabWorkspaceState> {
    return fetch('/api/ad/pods', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(pod),
    }).then((r) => handleJson<LabWorkspaceState>(r));
  },

  saveAdConfig(payload: {
    campaigns?: AdCampaign[];
    creatives?: AdCreative[];
    triggers?: ScteTriggerRule[];
  }): Promise<LabWorkspaceState> {
    return fetch('/api/ad/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }).then((r) => handleJson<LabWorkspaceState>(r));
  },

  serveAdTest(podId: string): Promise<LabWorkspaceState> {
    return fetch('/api/ad/serve-test', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ podId }),
    }).then((r) => handleJson<LabWorkspaceState>(r));
  },

  saveGrid(slots: GridSlot[], backupLabel?: string): Promise<LabWorkspaceState> {
    return fetch('/api/grid', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ slots, backupLabel }),
    }).then((r) => handleJson<LabWorkspaceState>(r));
  },

  compileSchedule(): Promise<LabWorkspaceState> {
    return fetch('/api/compile', { method: 'POST' }).then((r) => handleJson<LabWorkspaceState>(r));
  },

  saveContingency(payload: { loop?: LoopConfig; slateInfo?: SlateInfo }): Promise<LabWorkspaceState> {
    return fetch('/api/contingency', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }).then((r) => handleJson<LabWorkspaceState>(r));
  },

  saveEngineSettings(payload: {
    metadataConfig?: MetadataConfig;
    epgConfig?: EpgConfig;
    vodMetaOverrides?: VodMetaOverridesMap;
  }): Promise<LabWorkspaceState> {
    return fetch('/api/engine/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }).then((r) => handleJson<LabWorkspaceState>(r));
  },

  renameProject(payload: {
    channelName: string;
    channelSlug?: string;
    internalBaseName?: string;
    syncEpg?: boolean;
    syncSlate?: boolean;
  }): Promise<LabWorkspaceState> {
    return fetch('/api/project/rename', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }).then((r) => handleJson<LabWorkspaceState>(r));
  },

  createCheckpoint(label: string): Promise<LabWorkspaceState> {
    return fetch('/api/backups/checkpoint', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ label }),
    }).then((r) => handleJson<LabWorkspaceState>(r));
  },

  restoreBackup(backupId: string): Promise<LabWorkspaceState> {
    return fetch('/api/backups/restore', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ backupId }),
    }).then((r) => handleJson<LabWorkspaceState>(r));
  },

  readRawFile(filePath: string): Promise<{ path: string; content: string }> {
    return fetch(`/api/raw-file?path=${encodeURIComponent(filePath)}`).then((r) =>
      handleJson<{ path: string; content: string }>(r)
    );
  },
};
