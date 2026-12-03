import { expect, it } from 'vitest';
import Database from 'better-sqlite3';
import * as sqliteVec from 'sqlite-vec';
import path from 'node:path';
import { migrationsFolderUpTo, migrationTags } from '@/test/fixtures/migrations';
import { initDatabase } from './index';
import { runMigrations } from './migrate';

it('upgrades a populated Home for Send later with columns only: queued messages, chats and preferences keep every row and rowid', () => {
  const previous = migrationsFolderUpTo('0046_empty_sister_grimm');
  const db = new Database(':memory:');
  try {
    sqliteVec.load(db);
    initDatabase(db, previous.folder);
    db.exec(`
      INSERT OR REPLACE INTO user_state(id, name, voice_auto_send) VALUES (1, 'Sam', 0);
      INSERT INTO chat_sessions(rowid,id,harness,type,status,permission_mode,label) VALUES (19,'chat','claude','execution','active','ask','Release blockers');
      INSERT INTO chat_events(rowid,id,session_id,role,source,content) VALUES (42,'reply','chat','assistant','agent','quartz reply');
      INSERT INTO queued_messages(rowid,id,chat_session_id,content,attachments,draft) VALUES (7,'queued','chat','then write the tests','[]','{"type":"doc"}');
    `);
    const history = db.prepare('SELECT * FROM __drizzle_migrations ORDER BY id').all();
    expect(runMigrations(db, path.resolve('drizzle')).applied).toBe(migrationTags().length - history.length);
    expect(db.prepare('SELECT * FROM __drizzle_migrations ORDER BY id').all().slice(0, history.length)).toEqual(history);

    // The queued message is untouched, waiting behind the turn as before.
    expect(db.prepare("SELECT rowid, content, send_at, limit_event_id, automatic FROM queued_messages WHERE id='queued'").get())
      .toEqual({ rowid: 7, content: 'then write the tests', send_at: null, limit_event_id: null, automatic: null });
    // The chat has no limit, and the person never chose: Continue is on by default at read time.
    expect(db.prepare("SELECT rowid, label, limit_state FROM chat_sessions WHERE id='chat'").get()).toEqual({ rowid: 19, label: 'Release blockers', limit_state: null });
    expect(db.prepare('SELECT name, voice_auto_send, limit_auto_continue FROM user_state WHERE id = 1').get()).toEqual({ name: 'Sam', voice_auto_send: 0, limit_auto_continue: null });
    // Chat search is intact: no table was rebuilt.
    expect(db.prepare("SELECT rowid FROM chat_events_fts WHERE chat_events_fts MATCH 'quartz'").pluck().all()).toEqual([42]);
    // The scheduler's due lookup has its index.
    const plan = db.prepare("EXPLAIN QUERY PLAN SELECT DISTINCT chat_session_id FROM queued_messages WHERE send_at IS NOT NULL AND send_at <= '2026-11-30T00:00:00.000Z'").all() as Array<{ detail: string }>;
    expect(plan.map((row) => row.detail).join(' ')).toContain('idx_queued_messages_send_at');
    // PR #77's column never ships.
    const triggerColumns = (db.prepare("SELECT name FROM pragma_table_info('triggers')").all() as Array<{ name: string }>).map((c) => c.name);
    expect(triggerColumns).not.toContain('resume_event_id');
    expect(db.pragma('foreign_key_check')).toEqual([]);
    expect(db.pragma('integrity_check', { simple: true })).toBe('ok');
  } finally { db.close(); previous.cleanup(); }
});
