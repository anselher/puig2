import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import multer from 'multer';
import { createServer as createViteServer } from 'vite';
import {
  MEDIA_UPLOADS_DIR,
  buildEpgXml,
  buildHlsManifest,
  createCheckpoint,
  getWorkspaceState,
  ingestMediaAsset,
  normalizeAssetsToChannelProfile,
  readRawLabFile,
  recompileAndSaveSchedule,
  renameAndUpdateAssetWithoutBreakingLinks,
  renameProject,
  resolveConfinedPath,
  restoreBackupOrCheckpoint,
  saveAdCampaignsAndTriggers,
  saveAdPod,
  saveEngineSettings,
  saveGridSlots,
  saveLoopAndSlate,
  saveProgramContainer,
  saveVodCues,
  simulateAdRotationServe,
} from './server/playoutStore.ts';

const PORT = 3000;

if (!fs.existsSync(MEDIA_UPLOADS_DIR)) {
  fs.mkdirSync(MEDIA_UPLOADS_DIR, { recursive: true });
}

const ALLOWED_MEDIA_EXTS = new Set(['.mp4', '.webm', '.mov', '.m4v', '.ts']);

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    cb(null, MEDIA_UPLOADS_DIR);
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const safeExt = ALLOWED_MEDIA_EXTS.has(ext) ? ext : '.mp4';
    const base = path
      .basename(file.originalname, ext)
      .toLowerCase()
      .replace(/[^a-z0-9-_]+/g, '-')
      .slice(0, 48);
    cb(null, `${base || 'media'}-${Date.now()}${safeExt}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 250 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (!ALLOWED_MEDIA_EXTS.has(ext)) {
      cb(new Error('Extensión no soportada. Usa .mp4, .webm, .mov, .m4v o .ts.'));
      return;
    }
    cb(null, true);
  },
});

async function startServer(): Promise<void> {
  const app = express();
  app.use(express.json({ limit: '5mb' }));

  // Initialize workspace on startup
  getWorkspaceState();

  app.get('/api/workspace', (_req, res) => {
    try {
      res.json(getWorkspaceState());
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post(
    '/api/media/upload-chunk',
    express.raw({ type: 'application/octet-stream', limit: '8mb' }),
    (req, res) => {
      try {
        const uploadId = String(req.query.uploadId ?? '');
        const chunkIndex = Number(req.query.chunkIndex);
        const totalChunks = Number(req.query.totalChunks);
        const originalName = String(req.query.fileName ?? 'video.mp4');

        if (!/^[a-zA-Z0-9_-]{8,64}$/.test(uploadId)) {
          res.status(400).json({ error: 'uploadId inválido.' });
          return;
        }
        if (
          !Number.isInteger(chunkIndex) ||
          !Number.isInteger(totalChunks) ||
          chunkIndex < 0 ||
          totalChunks <= 0 ||
          chunkIndex >= totalChunks ||
          totalChunks > 120
        ) {
          res.status(400).json({ error: 'Índices de fragmento inválidos.' });
          return;
        }

        const ext = path.extname(originalName).toLowerCase();
        if (!ALLOWED_MEDIA_EXTS.has(ext)) {
          res.status(400).json({ error: 'Extensión no soportada. Usa .mp4, .webm, .mov, .m4v o .ts.' });
          return;
        }

        const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
        if (buf.length === 0) {
          res.status(400).json({ error: 'Fragmento vacío.' });
          return;
        }

        const tempName = `.part-${uploadId}${ext}`;
        const tempPath = resolveConfinedPath(MEDIA_UPLOADS_DIR, tempName);

        if (chunkIndex === 0) {
          fs.writeFileSync(tempPath, buf);
        } else {
          if (!fs.existsSync(tempPath)) {
            res.status(400).json({ error: 'Sesión de subida no encontrada o expirada.' });
            return;
          }
          const stat = fs.statSync(tempPath);
          if (stat.size + buf.length > 260 * 1024 * 1024) {
            fs.unlinkSync(tempPath);
            res.status(400).json({ error: 'El video excede el máximo permitido de 250 MB.' });
            return;
          }
          fs.appendFileSync(tempPath, buf);
        }

        if (chunkIndex === totalChunks - 1) {
          const base = path
            .basename(originalName, ext)
            .toLowerCase()
            .replace(/[^a-z0-9-_]+/g, '-')
            .slice(0, 48);
          const finalFileName = `${base || 'media'}-${Date.now()}${ext}`;
          const finalPath = resolveConfinedPath(MEDIA_UPLOADS_DIR, finalFileName);
          fs.renameSync(tempPath, finalPath);
          res.json({
            completed: true,
            uploadedFileName: finalFileName,
            originalFileName: path.basename(originalName),
          });
          return;
        }

        res.json({ completed: false, chunkIndex });
      } catch (err) {
        res.status(400).json({ error: (err as Error).message });
      }
    }
  );

  app.post('/api/media/ingest', upload.single('file'), (req, res) => {
    try {
      const body = req.body as Record<string, string | undefined>;
      const title = String(body.title ?? '').trim();
      if (!title) {
        res.status(400).json({ error: 'El título del medio es obligatorio.' });
        return;
      }

      const durationSec = Number(body.durationSec ?? 60);
      if (!Number.isFinite(durationSec) || durationSec <= 0) {
        res.status(400).json({ error: 'La duración en segundos debe ser mayor a 0.' });
        return;
      }

      const tags = String(body.tags ?? '')
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);

      const uploadedFile = req.file;
      let resolvedFileName = uploadedFile?.originalname;
      let mediaUrl = uploadedFile ? `/api/media/${uploadedFile.filename}` : undefined;

      if (!uploadedFile && body.uploadedFileName) {
        const safeUploaded = path.basename(String(body.uploadedFileName));
        const target = resolveConfinedPath(MEDIA_UPLOADS_DIR, safeUploaded);
        if (!fs.existsSync(target)) {
          res.status(400).json({ error: 'No se encontró el archivo subido en el servidor.' });
          return;
        }
        mediaUrl = `/api/media/${safeUploaded}`;
        resolvedFileName = body.originalFileName ? path.basename(body.originalFileName) : safeUploaded;
      }

      const state = ingestMediaAsset({
        title,
        slug: body.slug,
        kind: (body.kind as 'program' | 'long_vod' | 'ad' | 'promo' | 'bumper' | 'slate') || 'program',
        category: body.category || 'General',
        tags,
        rating: (body.rating as 'ATP' | '+13' | '+16' | '+18') || 'ATP',
        durationSec,
        fileName: resolvedFileName,
        mediaUrl,
        resolution: body.resolution || undefined,
        fps: body.fps ? Number(body.fps) : undefined,
        frameRateMode: body.frameRateMode === 'VFR' ? 'VFR' : body.frameRateMode === 'CFR' ? 'CFR' : undefined,
        segmentDurationSec: body.segmentDurationSec ? Number(body.segmentDurationSec) : undefined,
      });

      res.json(state);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/media/rename', (req, res) => {
    try {
      const {
        assetId,
        title,
        slug,
        category,
        tags,
        rating,
        durationSec,
        resolution,
        fps,
        frameRateMode,
        segmentDurationSec,
      } = req.body ?? {};
      if (!assetId || typeof assetId !== 'string') {
        res.status(400).json({ error: 'assetId requerido.' });
        return;
      }
      const state = renameAndUpdateAssetWithoutBreakingLinks({
        assetId,
        title: String(title ?? ''),
        slug: String(slug ?? ''),
        category: String(category ?? 'General'),
        tags: Array.isArray(tags) ? tags.map(String) : [],
        rating: rating || 'ATP',
        durationSec: durationSec ? Number(durationSec) : undefined,
        resolution: typeof resolution === 'string' ? resolution : undefined,
        fps: fps ? Number(fps) : undefined,
        frameRateMode: frameRateMode === 'VFR' ? 'VFR' : frameRateMode === 'CFR' ? 'CFR' : undefined,
        segmentDurationSec: segmentDurationSec ? Number(segmentDurationSec) : undefined,
      });
      res.json(state);
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/media/normalize-profile', (req, res) => {
    try {
      const { assetIds } = req.body ?? {};
      const list = Array.isArray(assetIds) ? assetIds.map(String) : undefined;
      res.json(normalizeAssetsToChannelProfile(list));
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/cues/:assetId', (req, res) => {
    try {
      const assetId = req.params.assetId;
      const { segments, nodes, hiddenRanges } = req.body ?? {};
      if (!Array.isArray(segments) || !Array.isArray(nodes)) {
        res.status(400).json({ error: 'segments y nodes deben ser arreglos.' });
        return;
      }
      res.json(saveVodCues(assetId, segments, nodes, Array.isArray(hiddenRanges) ? hiddenRanges : []));
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/programs', (req, res) => {
    try {
      res.json(saveProgramContainer(req.body));
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/ad/pods', (req, res) => {
    try {
      res.json(saveAdPod(req.body));
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/ad/config', (req, res) => {
    try {
      res.json(saveAdCampaignsAndTriggers(req.body ?? {}));
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/ad/serve-test', (req, res) => {
    try {
      const { podId } = req.body ?? {};
      if (!podId) {
        res.status(400).json({ error: 'podId requerido.' });
        return;
      }
      res.json(simulateAdRotationServe(String(podId)));
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/grid', (req, res) => {
    try {
      const { slots, backupLabel } = req.body ?? {};
      if (!Array.isArray(slots)) {
        res.status(400).json({ error: 'slots debe ser un arreglo.' });
        return;
      }
      res.json(saveGridSlots(slots, backupLabel));
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/compile', (_req, res) => {
    try {
      res.json(recompileAndSaveSchedule());
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  app.post('/api/contingency', (req, res) => {
    try {
      res.json(saveLoopAndSlate(req.body ?? {}));
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/engine/settings', (req, res) => {
    try {
      res.json(saveEngineSettings(req.body ?? {}));
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/project/rename', (req, res) => {
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const channelName = String(body.channelName ?? '').trim();
      if (!channelName) {
        res.status(400).json({ error: 'El nombre del proyecto/canal es obligatorio.' });
        return;
      }
      res.json(
        renameProject({
          channelName,
          channelSlug: typeof body.channelSlug === 'string' ? body.channelSlug : undefined,
          internalBaseName: typeof body.internalBaseName === 'string' ? body.internalBaseName : undefined,
          syncEpg: typeof body.syncEpg === 'boolean' ? body.syncEpg : true,
          syncSlate: typeof body.syncSlate === 'boolean' ? body.syncSlate : true,
        })
      );
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/backups/checkpoint', (req, res) => {
    try {
      const { label } = req.body ?? {};
      res.json(createCheckpoint(String(label ?? 'Snapshot Manual')));
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.post('/api/backups/restore', (req, res) => {
    try {
      const { backupId } = req.body ?? {};
      if (!backupId) {
        res.status(400).json({ error: 'backupId requerido.' });
        return;
      }
      res.json(restoreBackupOrCheckpoint(String(backupId)));
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.get('/api/raw-file', (req, res) => {
    try {
      const relPath = String(req.query.path ?? '');
      res.json(readRawLabFile(relPath));
    } catch (err) {
      res.status(400).json({ error: (err as Error).message });
    }
  });

  app.get('/api/hls/live.m3u8', (_req, res) => {
    const state = getWorkspaceState();
    const m3u8 = buildHlsManifest(state.schedule, state.loop, state.metadataConfig, state.slateInfo);
    res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.send(m3u8);
  });

  app.get('/api/hls/epg.xml', (_req, res) => {
    const state = getWorkspaceState();
    const xml = buildEpgXml(state);
    res.setHeader('Content-Type', 'application/xml; charset=utf-8');
    res.send(xml);
  });

  const MAX_MEDIA_CHUNK_BYTES = 4 * 1024 * 1024;
  const MEDIA_MIME_TYPES: Record<string, string> = {
    '.mp4': 'video/mp4',
    '.m4v': 'video/mp4',
    '.webm': 'video/webm',
    '.mov': 'video/quicktime',
    '.ts': 'video/mp2t',
  };

  app.get('/api/media/:fileName', (req, res) => {
    try {
      const safeName = path.basename(req.params.fileName);
      const target = resolveConfinedPath(MEDIA_UPLOADS_DIR, safeName);
      if (!fs.existsSync(target)) {
        res.status(404).json({ error: 'Archivo no encontrado.' });
        return;
      }

      const stat = fs.statSync(target);
      const fileSize = stat.size;
      const ext = path.extname(safeName).toLowerCase();
      const contentType = MEDIA_MIME_TYPES[ext] || 'application/octet-stream';
      const rangeHeader = req.headers.range;

      if (rangeHeader) {
        const match = /^bytes=(\d+)-(\d*)$/.exec(rangeHeader.trim());
        if (!match) {
          res.status(416).setHeader('Content-Range', `bytes */${fileSize}`).end();
          return;
        }
        const start = Number(match[1]);
        const requestedEnd = match[2] ? Number(match[2]) : fileSize - 1;
        if (!Number.isFinite(start) || start < 0 || start >= fileSize) {
          res.status(416).setHeader('Content-Range', `bytes */${fileSize}`).end();
          return;
        }
        const end = Math.min(
          fileSize - 1,
          Number.isFinite(requestedEnd) && requestedEnd >= start ? requestedEnd : fileSize - 1,
          start + MAX_MEDIA_CHUNK_BYTES - 1
        );
        const chunkSize = end - start + 1;

        res.status(206);
        res.setHeader('Content-Range', `bytes ${start}-${end}/${fileSize}`);
        res.setHeader('Accept-Ranges', 'bytes');
        res.setHeader('Content-Length', String(chunkSize));
        res.setHeader('Content-Type', contentType);
        res.setHeader('Cache-Control', 'public, max-age=3600');

        if (req.method === 'HEAD') {
          res.end();
          return;
        }

        const stream = fs.createReadStream(target, { start, end });
        stream.on('error', () => {
          if (!res.headersSent) res.status(500).end();
          else res.destroy();
        });
        res.on('close', () => {
          if (!res.writableEnded) stream.destroy();
        });
        stream.pipe(res);
        return;
      }

      if (fileSize > MAX_MEDIA_CHUNK_BYTES) {
        const end = MAX_MEDIA_CHUNK_BYTES - 1;
        res.status(206);
        res.setHeader('Content-Range', `bytes 0-${end}/${fileSize}`);
        res.setHeader('Accept-Ranges', 'bytes');
        res.setHeader('Content-Length', String(end + 1));
        res.setHeader('Content-Type', contentType);
        res.setHeader('Cache-Control', 'public, max-age=3600');
        if (req.method === 'HEAD') {
          res.end();
          return;
        }
        const stream = fs.createReadStream(target, { start: 0, end });
        stream.on('error', () => {
          if (!res.headersSent) res.status(500).end();
          else res.destroy();
        });
        res.on('close', () => {
          if (!res.writableEnded) stream.destroy();
        });
        stream.pipe(res);
        return;
      }

      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Content-Length', String(fileSize));
      res.setHeader('Content-Type', contentType);
      res.setHeader('Cache-Control', 'public, max-age=3600');
      if (req.method === 'HEAD') {
        res.end();
        return;
      }
      const stream = fs.createReadStream(target);
      stream.on('error', () => {
        if (!res.headersSent) res.status(500).end();
        else res.destroy();
      });
      res.on('close', () => {
        if (!res.writableEnded) stream.destroy();
      });
      stream.pipe(res);
    } catch {
      res.status(400).json({ error: 'Ruta inválida.' });
    }
  });

  app.use(
    '/api',
    (
      err: unknown,
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction
    ) => {
      const msg = err instanceof Error ? err.message : 'Error en la petición al servidor.';
      res.status(400).json({ error: msg });
    }
  );

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Playout Lab (PUIG) escuchando en http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Error iniciando Playout Lab:', err);
  process.exit(1);
});
