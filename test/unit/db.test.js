// RageClickRadar — unit tests for opening and upgrading the database file.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

import { openDb } from '../../server/db.js';
import { getHeatmap } from '../../server/queries.js';

function withTempFile(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rcr-db-'));
  try {
    fn(path.join(dir, 'radar.db'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('a 0.2.0 database is upgraded in place and its clicks keep their width', () => {
  withTempFile((file) => {
    const old = new DatabaseSync(file);
    old.exec(`
      CREATE TABLE sessions (id TEXT PRIMARY KEY, started_at INTEGER, last_seen INTEGER, vw INTEGER, vh INTEGER);
      CREATE TABLE events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        session_id TEXT NOT NULL, page TEXT NOT NULL, type TEXT NOT NULL,
        ts INTEGER NOT NULL,
        x REAL, y REAL, doc_w INTEGER, doc_h INTEGER,
        selector TEXT, count INTEGER DEFAULT 1, meta TEXT,
        received_at INTEGER NOT NULL
      );
      INSERT INTO sessions VALUES ('s_old00000001', 1, 1, 375, 800);
      INSERT INTO events (session_id, page, type, ts, x, y, doc_w, doc_h, received_at)
        VALUES ('s_old00000001', '/a', 'dead', 1, 5, 6, 375, 900, 1);
    `);
    old.close();

    // Twice: the upgrade must be a no-op on a database that already has it.
    for (let i = 0; i < 2; i++) {
      const db = openDb(file);
      const { points } = getHeatmap(db, { page: '/a', vwMax: 600 });
      assert.equal(points.length, 1);
      assert.equal(points[0].vw, 375);
      db.close();
    }
  });
});

test('writes wait for a lock held by another process instead of failing at once', () => {
  const db = openDb(':memory:');
  assert.equal(db.prepare('PRAGMA busy_timeout').get().timeout, 2000);
  db.close();
});
