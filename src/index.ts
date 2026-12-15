import http from 'http';
import https from 'https';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { config } from './config';
import { logger } from './logger';
import app from './app';
import { checkLicense } from './services/licenseService';
import { getLocalToken } from './localToken';

function getNetworkUrl(port: number): string {
  const interfaces = os.networkInterfaces();
  for (const iface of Object.values(interfaces)) {
    if (!iface) continue;
    for (const addr of iface) {
      if (addr.family === 'IPv4' && !addr.internal) {
        return `http://${addr.address}:${port}`;
      }
    }
  }
  return '';
}

function startServer(port: number, onReady?: (err: Error | null, actualPort?: number, isHttps?: boolean) => void): http.Server {
  const certPath = path.join(config.appDataDir, 'cert.pem');
  const keyPath = path.join(config.appDataDir, 'key.pem');
  const hasCert = fs.existsSync(certPath) && fs.existsSync(keyPath);

  function tryPort(p: number): http.Server {
    const server = hasCert
      ? https.createServer({
          cert: fs.readFileSync(certPath),
          key: fs.readFileSync(keyPath),
        }, app)
      : http.createServer(app);

    server.listen(p, config.host, () => {
      const loopbackOnly = ['127.0.0.1', 'localhost', '::1'].includes(config.host);
      logger.info('=========================================');
      logger.info(`PayrollHQ active on port: ${p}`);
      logger.info(`  >>>  http://localhost:${p}/?t=${getLocalToken()}  <<<`);
      if (!loopbackOnly) {
        const networkUrl = getNetworkUrl(p);
        if (networkUrl) logger.info(`Network: ${networkUrl}`);
      }
      logger.info('Data hosted on Supabase');

      checkLicense().then((licCheck) => {
        if (licCheck.activated) {
          logger.info('License: Activated');
        } else {
          logger.warn('License: NOT ACTIVATED - Open the app to activate');
        }
      });

      if (onReady) onReady(null, p, hasCert);
    });

    server.on('error', (err: any) => {
      if (err.code === 'EADDRINUSE') {
        logger.warn(`Port ${p} in use, trying ${p + 1}...`);
        server.close();
        tryPort(p + 1);
      } else {
        logger.error({ err }, 'Server error');
        if (onReady) onReady(err);
      }
    });

    return server;
  }

  return tryPort(port);
}

if (!process.env.ELECTRON_RUN) {
  startServer(config.port);
}

export { startServer };
