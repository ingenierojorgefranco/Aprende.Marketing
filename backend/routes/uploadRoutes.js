import express from 'express';
import multer from 'multer';
import { Storage } from '@google-cloud/storage';
import path from 'path';
import pool from '../db.js';
import { authMiddleware } from '../authMiddleware.js';

const router = express.Router();

// Initialize GCS client
const storage = new Storage();
const bucketName = process.env.GCS_BUCKET_NAME || 'am-multimedia-assets';

// Use memory storage for multer (support up to 50MB for PDFs/documents and images)
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: 50 * 1024 * 1024, // 50MB limit
  },
});

const sanitizeSegment = (raw, fallback) => {
  if (raw === undefined || raw === null) return fallback;
  const trimmed = String(raw).trim();
  if (!trimmed || trimmed === 'undefined' || trimmed === 'null') return fallback;
  const cleaned = trimmed.replace(/[^a-zA-Z0-9_-]/g, '');
  return cleaned || fallback;
};

const getUserTempProjectId = (userId) => `temp_user_${sanitizeSegment(userId, '0')}`;

const verifyProjectOwnership = async (projectId, user) => {
  if (!user) return { allowed: false, status: 401, error: 'Usuario no autenticado' };
  if (user.role === 'admin') return { allowed: true };

  // Carpeta temporal estrictamente aislada por usuario: temp_user_<userId>
  const tempUserMatch = String(projectId).match(/^temp_user_(\d+)$/);
  if (tempUserMatch) {
    if (tempUserMatch[1] === String(user.id)) {
      return { allowed: true };
    }
    return { allowed: false, status: 403, error: 'No tienes permiso para gestionar archivos temporales de otro usuario' };
  }

  // Bloquear acceso de usuarios estándar a la carpeta temporal compartida heredada ("temp")
  if (projectId === 'temp') {
    return { allowed: false, status: 403, error: 'Acceso no autorizado a carpeta temporal compartida' };
  }

  if (/^\d+$/.test(String(projectId))) {
    const [rows] = await pool.query(
      'SELECT id, user_id, is_master FROM projects WHERE id = ?',
      [parseInt(String(projectId), 10)]
    );
    if (rows.length === 0) {
      return { allowed: false, status: 404, error: 'Proyecto no encontrado' };
    }
    const proj = rows[0];
    if (proj.is_master || String(proj.user_id) !== String(user.id)) {
      return { allowed: false, status: 403, error: 'No tienes permiso para gestionar archivos de este proyecto' };
    }
    return { allowed: true };
  }

  return { allowed: false, status: 403, error: 'Identificador de proyecto no autorizado' };
};

/**
 * Helper para extraer bucketName y blobName desde URLs de GCS
 */
function extractGcsInfo(inputUrl, defaultBucket) {
  if (!inputUrl || typeof inputUrl !== 'string') return null;
  const clean = inputUrl.trim();

  // Si es un path directo como "Proyect/..." o "images/..."
  if (!clean.startsWith('http://') && !clean.startsWith('https://')) {
    if (clean.startsWith('images/') || clean.startsWith('Proyect/')) {
      return { bucketName: defaultBucket, blobName: clean };
    }
    return { bucketName: defaultBucket, blobName: clean };
  }

  try {
    const parsed = new URL(clean);
    
    // storage.googleapis.com/<bucket>/<blob...> o storage.cloud.google.com/<bucket>/<blob...>
    if (parsed.hostname === 'storage.googleapis.com' || parsed.hostname === 'storage.cloud.google.com') {
      const parts = parsed.pathname.replace(/^\/+/, '').split('/');
      if (parts.length >= 2) {
        const bName = parts[0];
        const blobName = decodeURIComponent(parts.slice(1).join('/'));
        return { bucketName: bName, blobName };
      }
    }

    // <bucket>.storage.googleapis.com/<blob...>
    if (parsed.hostname.endsWith('.storage.googleapis.com')) {
      const bName = parsed.hostname.replace('.storage.googleapis.com', '');
      const blobName = decodeURIComponent(parsed.pathname.replace(/^\/+/, ''));
      if (blobName) {
        return { bucketName: bName, blobName };
      }
    }

    return null;
  } catch (e) {
    return null;
  }
}

router.post('/', authMiddleware, upload.single('file'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'No file uploaded' });
    }

    const file = req.file;
    const ext = path.extname(file.originalname).replace(/[^a-zA-Z0-9.]/g, '') || '';
    const baseName = path.basename(file.originalname, path.extname(file.originalname)).replace(/[^a-zA-Z0-9_-]/g, '_').substring(0, 60);
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1e4);
    const cleanFileName = baseName ? `${uniqueSuffix}-${baseName}${ext}` : `${uniqueSuffix}${ext}`;

    // Estructura: Proyect/{projectId}/{folderType}/{fileName}
    // Las subidas temporales se aíslan automáticamente por usuario (temp_user_<userId>)
    const requestedProjectId = sanitizeSegment(req.body?.projectId || req.query?.projectId, 'temp');
    const projectId = requestedProjectId === 'temp'
      ? getUserTempProjectId(req.user.id)
      : requestedProjectId;

    // Validar propiedad del proyecto o de la carpeta temporal del usuario
    const ownership = await verifyProjectOwnership(projectId, req.user);
    if (!ownership.allowed) {
      return res.status(ownership.status).json({ error: ownership.error });
    }

    const rawFolder = req.body?.folderType || req.query?.folderType || 'images';
    const folderType = String(rawFolder).trim().toLowerCase();

    let destinationBlobName;
    if (folderType.includes('leadmagnet')) {
      destinationBlobName = `Proyect/${projectId}/leadmagnets/${cleanFileName}`;
    } else if (folderType === 'articles') {
      const articleId = sanitizeSegment(req.body?.articleId || req.query?.articleId, 'temp_article');
      destinationBlobName = `Proyect/${projectId}/images/articles/${articleId}/${cleanFileName}`;
    } else if (folderType === 'carrouseles' || folderType === 'carousels') {
      const carouselId = sanitizeSegment(
        req.body?.carouselId || req.query?.carouselId || req.body?.carrouselId || req.query?.carrouselId,
        'temp_carousel'
      );
      destinationBlobName = `Proyect/${projectId}/carrouseles/${carouselId}/${cleanFileName}`;
    } else {
      destinationBlobName = `Proyect/${projectId}/images/${cleanFileName}`;
    }

    const bucket = storage.bucket(bucketName);
    const blob = bucket.file(destinationBlobName);

    const blobStream = blob.createWriteStream({
      resumable: false,
      metadata: {
        contentType: file.mimetype,
      },
    });

    blobStream.on('error', (err) => {
      console.error('Error uploading to GCS:', err);
      res.status(500).json({ error: 'Failed to upload to Google Cloud Storage' });
    });

    blobStream.on('finish', () => {
      // Return the public URL
      const publicUrl = `https://storage.googleapis.com/${bucketName}/${destinationBlobName}`;
      res.status(200).json({ 
        url: publicUrl, 
        fileName: file.originalname,
        destinationBlobName,
        projectId,
        folderType
      });
    });

    blobStream.end(file.buffer);
  } catch (error) {
    console.error('Upload Error:', error);
    res.status(500).json({ error: 'Internal Server Error' });
  }
});

/**
 * Controlador para eliminar un archivo físicamente de Google Cloud Storage
 */
const handleDeleteGcsFile = async (req, res) => {
  try {
    const url = req.body?.url || req.query?.url;
    if (!url) {
      return res.status(400).json({ error: 'URL del archivo no proporcionada' });
    }

    const gcsInfo = extractGcsInfo(url, bucketName);
    if (!gcsInfo) {
      // Si la URL es externa (ej: jorgefran.co), no se puede borrar de GCS pero no es un error crítico
      return res.json({
        success: true,
        deleted: false,
        isExternal: true,
        message: 'La URL es externa y no reside en Google Cloud Storage'
      });
    }

    // Restringir borrado al bucket configurado y validar propiedad del proyecto si corresponde
    if (gcsInfo.bucketName && gcsInfo.bucketName !== bucketName) {
      return res.status(403).json({ error: 'Bucket no autorizado' });
    }
    if (gcsInfo.blobName.includes('..')) {
      return res.status(400).json({ error: 'Ruta de archivo inválida' });
    }

    const projectMatch = gcsInfo.blobName.match(/^Proyect\/([^/]+)\//);
    if (projectMatch) {
      const targetProjectId = projectMatch[1];
      const ownership = await verifyProjectOwnership(targetProjectId, req.user);
      if (!ownership.allowed) {
        return res.status(ownership.status).json({ error: ownership.error });
      }
    } else if (req.user?.role !== 'admin') {
      return res.status(403).json({ error: 'No tienes permiso para eliminar este archivo' });
    }

    const targetBucket = storage.bucket(gcsInfo.bucketName || bucketName);
    const file = targetBucket.file(gcsInfo.blobName);

    const [exists] = await file.exists();
    if (exists) {
      await file.delete();
      console.log(`[GCS] Archivo eliminado físicamente del bucket: ${gcsInfo.blobName} (${gcsInfo.bucketName})`);
      return res.json({
        success: true,
        deleted: true,
        file: gcsInfo.blobName,
        bucket: gcsInfo.bucketName
      });
    } else {
      console.log(`[GCS] El archivo no existe en el bucket: ${gcsInfo.blobName}`);
      return res.json({
        success: true,
        deleted: false,
        message: 'El archivo ya no existía en el bucket'
      });
    }
  } catch (error) {
    console.error('[GCS] Error al eliminar archivo de Cloud Storage:', error);
    return res.status(500).json({
      error: 'Error al eliminar el archivo del bucket: ' + error.message
    });
  }
};

// Soporta tanto DELETE /api/upload como POST /api/upload/delete
router.delete('/', authMiddleware, handleDeleteGcsFile);
router.post('/delete', authMiddleware, handleDeleteGcsFile);

export default router;
