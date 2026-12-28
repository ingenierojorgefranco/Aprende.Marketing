
import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import bodyParser from 'body-parser';
import path from 'path';
import { fileURLToPath } from 'url';

import initDb from './initDb.js';

// Import Modules
import { router as authRoutes } from './routes/authRoutes.js';
import adminRoutes from './routes/adminRoutes.js';
import { studentRouter as courseStudentRouter } from './routes/courseRoutes.js';
import projectRoutes from './routes/projectRoutes.js';
import pageRoutes from './routes/pageRoutes.js';
import articleRoutes from './routes/articleRoutes.js';
import crmRoutes from './routes/crmRoutes.js';
import webhookRoutes from './routes/webhookRoutes.js';
import systemRoutes from './routes/systemRoutes.js';
import whatsappRoutes from './routes/whatsappRoutes.js';
import hookRoutes from './routes/hookRoutes.js';
import carouselRoutes from './routes/carouselRoutes.js';
import masterStepVideoRoutes from './routes/masterStepVideoRoutes.js';
import uploadRoutes from "./routes/uploadRoutes.js";
import biRoutes from './routes/biRoutes.js';
import hostingAnalyticsRoutes from './routes/hostingAnalyticsRoutes.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 8080;
const BASE_DOMAIN = process.env.BASE_DOMAIN || 'aprende.marketing';
const SERVER_VERSION = 'v29_clean_modular'; 

// En Google Cloud Run hay 1 salto de proxy gestionado (GFE); usar `1` en lugar de `true`
// evita que cabeceras X-Forwarded-For inyectadas por el cliente a la izquierda suplanten req.ip.
app.set('trust proxy', 1);
app.use(cors());

// ======================================================
//  WEBHOOKS (MUST BE BEFORE GLOBAL BODY PARSERS)
// ======================================================
////////// Actualización: Asegurando la carga de webhooks antes de los parsers globales para soporte de HMAC SHA256 - 27/06/2025 11:45 //////////
app.use('/api', webhookRoutes);
////////// Fin de actualización - 27/06/2025 11:45 //////////

// ======================================================
//  GLOBAL MIDDLEWARE (Body Parsers)
// ======================================================
// Evita parsear cuerpos en `/api/bi/v1/*` y `/api/hosting-analytics/*` con el parser global de 50 MB:
// cada módulo aplica su propio parser estricto (<= 1 KB en BI lookup, <= 16 KB en ingesta /hosting, <= 2 KB en stitch).
const skipForStrictBodyRoutes = (middleware) => (req, res, next) => {
  if (
    req.path === '/api/bi/v1' ||
    req.path.startsWith('/api/bi/v1/') ||
    req.path === '/api/hosting-analytics' ||
    req.path.startsWith('/api/hosting-analytics/')
  ) {
    return next();
  }
  return middleware(req, res, next);
};
app.use(skipForStrictBodyRoutes(express.json({ limit: '50mb' })));
app.use(skipForStrictBodyRoutes(express.urlencoded({ limit: '50mb', extended: true })));
app.use(skipForStrictBodyRoutes(bodyParser.json({ limit: '50mb' })));
app.use(skipForStrictBodyRoutes(bodyParser.urlencoded({ limit: '50mb', extended: true })));

// ======================================================
//  REDIRECCIÓN WWW → DOMINIO RAÍZ (GENÉRICO)
// ======================================================
app.use((req, res, next) => {
  const host = req.hostname || req.headers.host || '';
  if (host.startsWith('www.')) {
    const newHost = host.slice(4); // Removemos 'www.'
    const targetUrl = `https://${newHost}${req.originalUrl || ''}`;
    return res.redirect(301, targetUrl);
  }
  next();
});

// ======================================================
//  MULTI-TENANT: DETECTAR SUBDOMINIO
// ======================================================
app.use((req, res, next) => {
  const host = req.hostname || req.headers.host || '';
  let tenant = null;

  try {
    if (host === BASE_DOMAIN || host === `www.${BASE_DOMAIN}`) {
      tenant = null;
    } else if (host.endsWith(`.${BASE_DOMAIN}`)) {
      const sub = host.replace(`.${BASE_DOMAIN}`, '');
      tenant = sub.split('.')[0];
    }
  } catch (e) {
    tenant = null;
  }

  req.tenantSubdomain = tenant;
  next();
});

// ======================================================
//  ROUTES MOUNTING (MODULAR INFRASTRUCTURE)
// ======================================================
app.use('/api/auth', authRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api', courseStudentRouter);
app.use('/api/projects', projectRoutes);
app.use('/api', pageRoutes);
app.use('/api', articleRoutes);
app.use('/api', crmRoutes);
app.use('/api', systemRoutes);
app.use('/api/whatsapp-launch', whatsappRoutes);
app.use('/api/hooks', hookRoutes);
app.use('/api/carousels', carouselRoutes);
app.use('/api/master-step-videos', masterStepVideoRoutes);
app.use('/api/upload', uploadRoutes);
app.use('/api/bi/v1', biRoutes);
app.use('/api/hosting-analytics', hostingAnalyticsRoutes);

// ======================================================
//  REDIRECCIONES DIRECTAS EN SERVIDOR
// ======================================================
const SESION_WHATSAPP_URL = 'https://wa.me/573146270784?text=Hola%20Jorge%2C%20me%20gustar%C3%ADa%20postularme%20a%20la%20sesi%C3%B3n%20personalizada%20para%20construir%20mi%20negocio%20digital%20a%20trav%C3%A9s%20de%20Aprende.Marketing.%20Env%C3%ADame%20por%20favor%20el%20formulario%20para%20postularme';

app.get('/sesion', (req, res, next) => {
  if (req.tenantSubdomain) return next();
  return res.redirect(302, SESION_WHATSAPP_URL);
});

// ======================================================
//  STATIC FILES & SPA FALLBACK
// ======================================================
const frontendDistPath = path.join(__dirname, '..', 'dist');
app.use(express.static(frontendDistPath));

app.get('*', (req, res) => {
  // If it's an API request that wasn't caught, return 404
  if (req.path.startsWith('/api')) {
      return res.status(404).json({ error: 'API Endpoint Not Found', version: SERVER_VERSION });
  }
  // Otherwise serve index.html for React Router
  res.sendFile(path.join(frontendDistPath, 'index.html'));
});

// ======================================================
//  SERVER STARTUP
// ======================================================
app.listen(PORT, () => {
    console.log(`🚀 Servidor ${SERVER_VERSION} escuchando en puerto ${PORT}`);
    
    // Inicializamos la base de datos en segundo plano. 
    // Esto permite que el contenedor responda al "startup probe" de Cloud Run de inmediato,
    // evitando el error de timeout en el puerto 8080.
    initDb().then(() => {
        console.log('✅ Base de datos inicializada correctamente.');
    }).catch(err => {
        console.error("⚠️ Error inicializando base de datos:", err.message);
    });
});
