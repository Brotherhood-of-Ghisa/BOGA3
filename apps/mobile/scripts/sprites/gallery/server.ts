import { readFileSync } from 'node:fs';
import { createServer, type Server, type ServerResponse } from 'node:http';
import { networkInterfaces } from 'node:os';
import { join } from 'node:path';

import { bundleGallery } from './bundle';

const send = (response: ServerResponse, status: number, type: string, body: string) => {
  response.writeHead(status, { 'content-type': `${type}; charset=utf-8`, 'cache-control': 'no-store' });
  response.end(body);
};

/**
 * Serves the page and its script, and nothing from disk. The script is built on
 * each load, so a reload shows the sprite sources as they are now.
 */
export const startGallery = (port: number, host = '0.0.0.0'): Promise<Server> => {
  const server = createServer((request, response) => {
    const path = (request.url ?? '/').split('?')[0];
    if (path === '/') {
      send(response, 200, 'text/html', readFileSync(join(__dirname, 'web', 'index.html'), 'utf8'));
    } else if (path === '/gallery.js') {
      bundleGallery().then(
        (script) => send(response, 200, 'text/javascript', script),
        (error: unknown) => send(response, 500, 'text/plain', String(error)),
      );
    } else {
      send(response, 404, 'text/plain', 'Not found');
    }
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => resolve(server));
  });
};

/** Where the gallery answers: this machine, then each LAN address. */
export const galleryUrls = (port: number, interfaces = networkInterfaces()): string[] => [
  `http://localhost:${port}/`,
  ...Object.values(interfaces).flatMap((addresses) => addresses ?? [])
    .filter(({ family, internal }) => family === 'IPv4' && !internal)
    .map(({ address }) => `http://${address}:${port}/`),
];
