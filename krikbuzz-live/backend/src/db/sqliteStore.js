import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export function createSqliteStore(dbPath) {
  const dir = path.dirname(dbPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA synchronous = NORMAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 5000;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'fan' CHECK(role IN ('fan', 'admin')),
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS matches (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      format TEXT NOT NULL DEFAULT 'T20 Demo',
      venue TEXT NOT NULL DEFAULT 'M. Chinnaswamy Stadium, Bengaluru',
      overs_limit INTEGER NOT NULL DEFAULT 5,
      team_a_json TEXT NOT NULL,
      team_b_json TEXT NOT NULL,
      toss TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'live',
      edition INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS balls (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      match_id TEXT NOT NULL,
      seq INTEGER NOT NULL,
      innings INTEGER NOT NULL DEFAULT 1,
      over_num INTEGER NOT NULL,
      ball_in_over INTEGER NOT NULL,
      over_label TEXT NOT NULL,
      batter TEXT NOT NULL,
      non_striker TEXT NOT NULL DEFAULT '',
      bowler TEXT NOT NULL,
      runs_off_bat INTEGER NOT NULL DEFAULT 0,
      extras INTEGER NOT NULL DEFAULT 0,
      extra_type TEXT NOT NULL DEFAULT 'none',
      total_runs INTEGER NOT NULL DEFAULT 0,
      is_legal INTEGER NOT NULL DEFAULT 1,
      is_wicket INTEGER NOT NULL DEFAULT 0,
      wicket_type TEXT,
      dismissed_player TEXT,
      commentary TEXT NOT NULL DEFAULT '',
      commentary_source TEXT NOT NULL DEFAULT 'pending',
      event_tag TEXT,
      created_at TEXT NOT NULL,
      UNIQUE(match_id, seq),
      FOREIGN KEY(match_id) REFERENCES matches(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_balls_match_seq ON balls(match_id, seq);
    CREATE INDEX IF NOT EXISTS idx_balls_match_inn_over ON balls(match_id, innings, over_num);

    CREATE TABLE IF NOT EXISTS predictions (
      id TEXT PRIMARY KEY,
      match_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      user_name TEXT NOT NULL,
      innings INTEGER NOT NULL,
      over_num INTEGER NOT NULL,
      bucket TEXT NOT NULL CHECK(bucket IN ('0-5', '6-10', '11+')),
      actual_runs INTEGER,
      actual_bucket TEXT,
      points INTEGER,
      scored INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      scored_at TEXT,
      UNIQUE(match_id, user_id, innings, over_num),
      FOREIGN KEY(match_id) REFERENCES matches(id) ON DELETE CASCADE,
      FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_predictions_match_user ON predictions(match_id, user_id);
    CREATE INDEX IF NOT EXISTS idx_predictions_match_inn_over ON predictions(match_id, innings, over_num);

    CREATE TABLE IF NOT EXISTS chat_messages (
      id TEXT PRIMARY KEY,
      match_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      user_name TEXT NOT NULL,
      user_role TEXT NOT NULL DEFAULT 'fan',
      text TEXT NOT NULL,
      created_at TEXT NOT NULL,
      FOREIGN KEY(match_id) REFERENCES matches(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_chat_match_created ON chat_messages(match_id, created_at);

    CREATE TABLE IF NOT EXISTS innings_summaries (
      match_id TEXT NOT NULL,
      innings INTEGER NOT NULL,
      summary TEXT NOT NULL,
      highlights_json TEXT NOT NULL,
      source TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY(match_id, innings),
      FOREIGN KEY(match_id) REFERENCES matches(id) ON DELETE CASCADE
    );
  `);

  function mapUser(row) {
    if (!row) return null;
    return {
      id: row.id,
      email: row.email,
      name: row.name,
      passwordHash: row.password_hash,
      role: row.role,
      createdAt: row.created_at,
    };
  }

  function mapMatch(row) {
    if (!row) return null;
    return {
      id: row.id,
      title: row.title,
      format: row.format,
      venue: row.venue,
      oversLimit: row.overs_limit,
      teamA: JSON.parse(row.team_a_json),
      teamB: JSON.parse(row.team_b_json),
      toss: row.toss,
      status: row.status,
      edition: row.edition,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  function mapBall(row) {
    if (!row) return null;
    return {
      matchId: row.match_id,
      seq: row.seq,
      innings: row.innings,
      over: row.over_num,
      ballInOver: row.ball_in_over,
      overLabel: row.over_label,
      batter: row.batter,
      nonStriker: row.non_striker,
      bowler: row.bowler,
      runsOffBat: row.runs_off_bat,
      extras: row.extras,
      extraType: row.extra_type,
      totalRuns: row.total_runs,
      isLegal: Boolean(row.is_legal),
      isWicket: Boolean(row.is_wicket),
      wicketType: row.wicket_type || null,
      dismissedPlayer: row.dismissed_player || null,
      commentary: row.commentary || '',
      commentarySource: row.commentary_source || 'pending',
      eventTag: row.event_tag || null,
      createdAt: row.created_at,
    };
  }

  function mapPrediction(row) {
    if (!row) return null;
    return {
      id: row.id,
      matchId: row.match_id,
      userId: row.user_id,
      userName: row.user_name,
      innings: row.innings,
      over: row.over_num,
      bucket: row.bucket,
      actualRuns: row.actual_runs,
      actualBucket: row.actual_bucket,
      points: row.points,
      scored: Boolean(row.scored),
      createdAt: row.created_at,
      scoredAt: row.scored_at,
    };
  }

  function mapChat(row) {
    if (!row) return null;
    return {
      id: row.id,
      matchId: row.match_id,
      userId: row.user_id,
      userName: row.user_name,
      userRole: row.user_role,
      text: row.text,
      createdAt: row.created_at,
    };
  }

  return {
    driver: 'sqlite',
    raw: db,

    // Users
    createUser({ id, email, name, passwordHash, role = 'fan' }) {
      const uid = id || crypto.randomUUID();
      const now = new Date().toISOString();
      const safeRole = role === 'admin' ? 'admin' : 'fan';
      db.prepare(`
        INSERT INTO users (id, email, name, password_hash, role, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(uid, email.toLowerCase(), name.trim(), passwordHash, safeRole, now);
      return this.getUserById(uid);
    },

    getUserByEmail(email) {
      const row = db.prepare('SELECT * FROM users WHERE email = ?').get(email.toLowerCase());
      return mapUser(row);
    },

    getUserById(id) {
      const row = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
      return mapUser(row);
    },

    // Matches
    upsertMatch(match) {
      const now = new Date().toISOString();
      const existing = this.getMatch(match.id);
      if (existing) {
        return existing;
      }
      db.prepare(`
        INSERT INTO matches (id, title, format, venue, overs_limit, team_a_json, team_b_json, toss, status, edition, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        match.id,
        match.title,
        match.format || 'T5 Demo',
        match.venue || 'M. Chinnaswamy Stadium, Bengaluru',
        Number(match.oversLimit || 5),
        JSON.stringify(match.teamA),
        JSON.stringify(match.teamB),
        match.toss || '',
        match.status || 'live',
        Number(match.edition || 1),
        now,
        now
      );
      return this.getMatch(match.id);
    },

    updateMatchMeta(id, patch) {
      const current = this.getMatch(id);
      if (!current) return null;
      const now = new Date().toISOString();
      db.prepare(`
        UPDATE matches
        SET status = ?, edition = ?, toss = ?, updated_at = ?
        WHERE id = ?
      `).run(
        patch.status ?? current.status,
        patch.edition ?? current.edition,
        patch.toss ?? current.toss,
        now,
        id
      );
      return this.getMatch(id);
    },

    getMatch(id) {
      const row = db.prepare('SELECT * FROM matches WHERE id = ?').get(id);
      return mapMatch(row);
    },

    listMatches() {
      const rows = db.prepare('SELECT * FROM matches ORDER BY id = \'demo\' DESC, created_at ASC').all();
      return rows.map(mapMatch);
    },

    // Balls
    appendBall(ball) {
      const now = ball.createdAt || new Date().toISOString();
      db.exec('BEGIN IMMEDIATE');
      try {
        const seqRow = db.prepare('SELECT COALESCE(MAX(seq), 0) AS maxSeq FROM balls WHERE match_id = ?').get(ball.matchId);
        const nextSeq = ball.seq != null ? Number(ball.seq) : Number(seqRow.maxSeq) + 1;

        db.prepare(`
          INSERT INTO balls (
            match_id, seq, innings, over_num, ball_in_over, over_label,
            batter, non_striker, bowler, runs_off_bat, extras, extra_type,
            total_runs, is_legal, is_wicket, wicket_type, dismissed_player,
            commentary, commentary_source, event_tag, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          ball.matchId,
          nextSeq,
          Number(ball.innings || 1),
          Number(ball.over),
          Number(ball.ballInOver),
          ball.overLabel,
          ball.batter,
          ball.nonStriker || '',
          ball.bowler,
          Number(ball.runsOffBat || 0),
          Number(ball.extras || 0),
          ball.extraType || 'none',
          Number(ball.totalRuns || 0),
          ball.isLegal ? 1 : 0,
          ball.isWicket ? 1 : 0,
          ball.wicketType || null,
          ball.dismissedPlayer || null,
          ball.commentary || '',
          ball.commentarySource || 'pending',
          ball.eventTag || null,
          now
        );

        db.prepare('UPDATE matches SET updated_at = ? WHERE id = ?').run(now, ball.matchId);
        db.exec('COMMIT');

        return this.getBall(ball.matchId, nextSeq);
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    },

    updateBallCommentary(matchId, seq, commentary, source = 'ai') {
      db.prepare(`
        UPDATE balls SET commentary = ?, commentary_source = ?
        WHERE match_id = ? AND seq = ?
      `).run(commentary, source, matchId, Number(seq));
      return this.getBall(matchId, seq);
    },

    getBall(matchId, seq) {
      const row = db.prepare('SELECT * FROM balls WHERE match_id = ? AND seq = ?').get(matchId, Number(seq));
      return mapBall(row);
    },

    getBallsSince(matchId, sinceSeq = 0, limit = null) {
      const seqNum = Math.max(0, Number.isFinite(Number(sinceSeq)) ? Math.floor(Number(sinceSeq)) : 0);
      if (limit && Number(limit) > 0) {
        const rows = db
          .prepare('SELECT * FROM balls WHERE match_id = ? AND seq > ? ORDER BY seq ASC LIMIT ?')
          .all(matchId, seqNum, Number(limit));
        return rows.map(mapBall);
      }
      const rows = db
        .prepare('SELECT * FROM balls WHERE match_id = ? AND seq > ? ORDER BY seq ASC')
        .all(matchId, seqNum);
      return rows.map(mapBall);
    },

    getAllBalls(matchId) {
      const rows = db
        .prepare('SELECT * FROM balls WHERE match_id = ? ORDER BY seq ASC')
        .all(matchId);
      return rows.map(mapBall);
    },

    getLastSeq(matchId) {
      const row = db.prepare('SELECT COALESCE(MAX(seq), 0) AS maxSeq FROM balls WHERE match_id = ?').get(matchId);
      return Number(row?.maxSeq || 0);
    },

    resetMatchData(matchId, { bumpEdition = true } = {}) {
      db.exec('BEGIN IMMEDIATE');
      try {
        db.prepare('DELETE FROM balls WHERE match_id = ?').run(matchId);
        db.prepare('DELETE FROM predictions WHERE match_id = ?').run(matchId);
        db.prepare('DELETE FROM innings_summaries WHERE match_id = ?').run(matchId);
        if (bumpEdition) {
          db.prepare("UPDATE matches SET status = 'live', edition = edition + 1, updated_at = ? WHERE id = ?")
            .run(new Date().toISOString(), matchId);
        } else {
          db.prepare("UPDATE matches SET status = 'live', updated_at = ? WHERE id = ?")
            .run(new Date().toISOString(), matchId);
        }
        db.exec('COMMIT');
        return this.getMatch(matchId);
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    },

    // Predictions
    createPrediction({ matchId, userId, userName, innings, over, bucket }) {
      const id = crypto.randomUUID();
      const now = new Date().toISOString();
      db.prepare(`
        INSERT INTO predictions (id, match_id, user_id, user_name, innings, over_num, bucket, scored, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?)
      `).run(id, matchId, userId, userName, Number(innings), Number(over), bucket, now);
      return mapPrediction(db.prepare('SELECT * FROM predictions WHERE id = ?').get(id));
    },

    getUserPredictions(matchId, userId) {
      const rows = db
        .prepare('SELECT * FROM predictions WHERE match_id = ? AND user_id = ? ORDER BY innings DESC, over_num DESC')
        .all(matchId, userId);
      return rows.map(mapPrediction);
    },

    getUnscoredPredictionsForOver(matchId, innings, over) {
      const rows = db
        .prepare('SELECT * FROM predictions WHERE match_id = ? AND innings = ? AND over_num = ? AND scored = 0')
        .all(matchId, Number(innings), Number(over));
      return rows.map(mapPrediction);
    },

    scorePredictionRow(id, { actualRuns, actualBucket, points }) {
      const now = new Date().toISOString();
      db.prepare(`
        UPDATE predictions
        SET actual_runs = ?, actual_bucket = ?, points = ?, scored = 1, scored_at = ?
        WHERE id = ?
      `).run(Number(actualRuns), actualBucket, Number(points), now, id);
      return mapPrediction(db.prepare('SELECT * FROM predictions WHERE id = ?').get(id));
    },

    getLeaderboard(matchId, limit = 50) {
      const rows = db.prepare(`
        SELECT
          user_id,
          MAX(user_name) AS user_name,
          COALESCE(SUM(CASE WHEN scored = 1 THEN points ELSE 0 END), 0) AS total_points,
          SUM(CASE WHEN scored = 1 AND points = 10 THEN 1 ELSE 0 END) AS exact_hits,
          SUM(CASE WHEN scored = 1 AND points = 3 THEN 1 ELSE 0 END) AS adjacent_hits,
          SUM(CASE WHEN scored = 1 THEN 1 ELSE 0 END) AS scored_count,
          COUNT(*) AS total_predictions
        FROM predictions
        WHERE match_id = ?
        GROUP BY user_id
        ORDER BY total_points DESC, exact_hits DESC, adjacent_hits DESC, MIN(created_at) ASC
        LIMIT ?
      `).all(matchId, Number(limit));

      return rows.map((row, idx) => ({
        rank: idx + 1,
        userId: row.user_id,
        name: row.user_name,
        points: Number(row.total_points || 0),
        exactHits: Number(row.exact_hits || 0),
        adjacentHits: Number(row.adjacent_hits || 0),
        scoredCount: Number(row.scored_count || 0),
        totalPredictions: Number(row.total_predictions || 0),
      }));
    },

    // Chat
    createChatMessage({ matchId, userId, userName, userRole, text }) {
      const id = crypto.randomUUID();
      const now = new Date().toISOString();
      db.prepare(`
        INSERT INTO chat_messages (id, match_id, user_id, user_name, user_role, text, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(id, matchId, userId, userName, userRole || 'fan', text, now);
      return mapChat(db.prepare('SELECT * FROM chat_messages WHERE id = ?').get(id));
    },

    getRecentChat(matchId, limit = 50) {
      const rows = db
        .prepare('SELECT * FROM (SELECT * FROM chat_messages WHERE match_id = ? ORDER BY created_at DESC LIMIT ?) ORDER BY created_at ASC')
        .all(matchId, Number(limit));
      return rows.map(mapChat);
    },

    // Innings summaries (G2)
    saveInningsSummary({ matchId, innings, summary, highlights, source }) {
      const now = new Date().toISOString();
      db.prepare(`
        INSERT INTO innings_summaries (match_id, innings, summary, highlights_json, source, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(match_id, innings) DO UPDATE SET
          summary = excluded.summary,
          highlights_json = excluded.highlights_json,
          source = excluded.source,
          created_at = excluded.created_at
      `).run(matchId, Number(innings), summary, JSON.stringify(highlights), source, now);
      return this.getInningsSummary(matchId, innings);
    },

    getInningsSummary(matchId, innings) {
      const row = db
        .prepare('SELECT * FROM innings_summaries WHERE match_id = ? AND innings = ?')
        .get(matchId, Number(innings));
      if (!row) return null;
      return {
        matchId: row.match_id,
        innings: row.innings,
        summary: row.summary,
        highlights: JSON.parse(row.highlights_json),
        source: row.source,
        createdAt: row.created_at,
      };
    },

    getInningsSummaries(matchId) {
      const rows = db
        .prepare('SELECT * FROM innings_summaries WHERE match_id = ? ORDER BY innings ASC')
        .all(matchId);
      return rows.map((row) => ({
        matchId: row.match_id,
        innings: row.innings,
        summary: row.summary,
        highlights: JSON.parse(row.highlights_json),
        source: row.source,
        createdAt: row.created_at,
      }));
    },

    close() {
      db.close();
    },
  };
}
