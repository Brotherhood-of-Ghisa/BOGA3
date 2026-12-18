'use strict';
const { Pool } = require('pg');

function setting(name) {
  const value = process.env[name];
  if (!value) throw new Error('Missing ' + name);
  return value;
}

// Each process receives only its own login. Never use a URL that can
// override certificate validation or fall back to a local socket.
function database(role) {
  const host = setting('CONTROLLER_HOST');
  if (!/^[a-z0-9.-]+$/.test(host) || process.env.PGCONNECTIONSTRING) throw new Error('Invalid host');
  const pool = new Pool({
    host, database: 'postgres', port: 5432, user: 'boga_incident_' + role,
    password: setting('CONTROLLER_PASSWORD'), ssl: { ca: setting('CONTROLLER_CA'), rejectUnauthorized: true },
    connectionTimeoutMillis: 4000, statement_timeout: 8000, query_timeout: 10000, max: 3,
  }).on('error', () => console.error('Controller unreachable'));
  return bounded(pool);
}

// A lost reply is an unknown result. Discard the connection without retrying.
function bounded(pool) {
  return {async query(...args) {
    const client = await pool.connect();
    let discard = true;
    try {
      const result = await client.query(...args);
      discard = false;
      return result;
    } finally { client.release(discard); }
  }};
}

module.exports = { database, setting, bounded };
