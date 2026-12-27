// PARKED — nothing routes here. /api/projects answers 404 (worker/index.js).
//
// This is the D1-backed project API from the v2 "phase 1" experiment
// (docs/V2-CLOUDFLARE.md). The app never called it: project data lives in the
// browser's encrypted vault. It was reachable in production without any login,
// which let anyone write rows into the database, so it was switched off. The
// code and the tables (migrations/0001_init.sql) are kept for the day a
// server-side data layer is actually built.
//
// Do NOT route this again until both of these are true:
//   1. Cloudflare Access (or another login) protects the hostname, AND
//   2. the owner comes from a verified identity — validate the
//      Cf-Access-Jwt-Assertion token. The header read below is only
//      trustworthy when Access itself sets it; with no Access in front, any
//      caller can send it and read or delete another owner's rows.
// It also needs the same body-size and rate limits as the other endpoints
// (worker/http.js).

import { fail, json } from './http.js';

// Cloudflare Access injects the authenticated email after gating the app.
// Locally that header is absent, so fall back to a dev identity.
const ownerEmail = (request) =>
  request.headers.get('Cf-Access-Authenticated-User-Email') || 'dev@localhost';

export async function handleProjects(request, env, url) {
  const owner = ownerEmail(request);
  const { pathname } = url;
  const method = request.method;

  if (pathname === '/api/projects') {
    if (method === 'GET') {
      const { results } = await env.DB
        .prepare('SELECT * FROM projects WHERE owner_email = ? ORDER BY updated_at DESC')
        .bind(owner)
        .all();
      return json(results.map(deserializeProject));
    }
    if (method === 'POST') {
      const body = await request.json().catch(() => ({}));
      const name = String(body.name || '').trim();
      if (!name) return fail(400, 'name is required');
      const id = body.id || crypto.randomUUID();
      const tolerance = body.tolerance ? JSON.stringify(body.tolerance) : null;
      await env.DB
        .prepare('INSERT INTO projects (id, owner_email, name, description, tolerance) VALUES (?, ?, ?, ?, ?)')
        .bind(id, owner, name, body.description || null, tolerance)
        .run();
      const row = await env.DB.prepare('SELECT * FROM projects WHERE id = ?').bind(id).first();
      return json(deserializeProject(row), { status: 201 });
    }
    return fail(405, 'method not allowed');
  }

  const projectMatch = pathname.match(/^\/api\/projects\/([^/]+)$/);
  if (projectMatch) {
    const id = projectMatch[1];
    const row = await env.DB
      .prepare('SELECT * FROM projects WHERE id = ? AND owner_email = ?')
      .bind(id, owner)
      .first();
    if (!row) return fail(404, 'project not found');
    if (method === 'GET') return json(deserializeProject(row));
    if (method === 'DELETE') {
      await env.DB.prepare('DELETE FROM projects WHERE id = ?').bind(id).run();
      return json({ deleted: id });
    }
    return fail(405, 'method not allowed');
  }

  return fail(404, 'unknown endpoint');
}

function deserializeProject(row) {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    tolerance: row.tolerance ? JSON.parse(row.tolerance) : null,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}
