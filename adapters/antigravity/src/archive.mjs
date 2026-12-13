import { homedir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { open, realpath, readdir } from 'node:fs/promises';
import { post, target, uuid } from './client.mjs';
import { authorize, digest, openState, startCapture } from './state.mjs';
import { createHash } from 'node:crypto';
import { transcriptFrames } from './transcript.mjs';

const hosts = ['antigravity-cli', 'antigravity', 'antigravity-ide'];
const names = ['transcript_full.jsonl', 'transcript.jsonl'];

export async function logs(wanted) {
  const found = [];
  for (const host of hosts) {
    const root = join(homedir(), '.gemini', host, 'brain');
    let sessions;
    try {
      sessions = await readdir(root);
    } catch (e) {
      if (e.code === 'ENOENT') continue;
      throw e;
    }
    for (const id of sessions.filter((id) => uuid.test(id) && (!wanted || wanted.includes(id)))) {
      for (const name of names) {
        const path = join(root, id, '.system_generated', 'logs', name);
        try {
          await verifiedPath(id, path);
          found.push({ id, path });
          break;
        } catch (e) {
          if (e.code !== 'ENOENT') throw e;
        }
      }
    }
  }
  return found;
}
export async function verifiedPath(id, file) {
  if (!uuid.test(id)) throw Error('Invalid conversation ID');
  if (typeof file !== 'string' || !isAbsolute(file)) throw Error('Invalid transcript path');
  const root = await realpath(join(homedir(), '.gemini'));
  const path = await realpath(file);
  if (
    !hosts.some((h) => names.some((n) => path === join(root, h, 'brain', id, '.system_generated', 'logs', n)))
  )
    throw Error('Unexpected transcript path');
  return path;
}

// The host appends JSONL, but can also rotate, truncate or replace it. Check the
// file identity and samples at both ends of the confirmed prefix before seeking.
async function witness(file, offset) {
  const hash = createHash('sha256');
  for (const pos of new Set([0, Math.max(0, offset - 4096)])) {
    const bytes = Buffer.alloc(Math.min(offset, 4096));
    const read = await file.read(bytes, 0, bytes.length, pos);
    if (read.bytesRead !== bytes.length) throw Error('LOG_CHANGED');
    hash.update(bytes);
  }
  return hash.digest('hex');
}

// Group local receipt lookups into short read transactions. Opening one SQLite
// snapshot per message can exhaust the first Stop after upgrading a long log.
// No file or network I/O runs while a read transaction is held.
async function* checkedFrames(frames, cursors, cfg, binding, db) {
  const seen = db?.prepare('SELECT 1 FROM confirmed WHERE key=?');
  let group = [];
  function check() {
    db?.exec('BEGIN');
    try {
      for (const frame of group) {
        frame.checks = new Map();
        for (const cursor of cursors) {
          if (frame.end <= cursor.offset) continue;
          const { channel } = cursor.stream;
          const checks = [];
          for (const event of frame.events ?? []) {
            if (event.role === 'tool_pair' && channel === 'chat') continue;
            const key = digest('v1', cfg?.panel, cfg?.service, binding, channel, event);
            const confirmed = seen?.get(key);
            const legacy =
              !confirmed && seen?.get(digest(cfg.panel, cfg.service, cfg.key, binding, channel, event));
            checks.push({ event, key, confirmed, legacy });
          }
          frame.checks.set(channel, checks);
        }
      }
    } finally {
      db?.exec('COMMIT');
    }
  }
  for await (const frame of frames) {
    group.push(frame);
    if (group.length < 128 && frame.end - group[0].start < 256 * 1024) continue;
    check();
    yield* group;
    group = [];
  }
  if (group.length) {
    check();
    yield* group;
  }
}

async function scanFile(path, streams, { id, cfg, db, retry, binding, errors, send, unavailable }) {
  const file = await open(path, 'r');
  try {
    const stat = await file.stat();
    const identity = digest(stat.dev, stat.ino, stat.birthtimeMs);
    const progress = {};
    const cursors = [];
    for (const stream of streams) {
      const source = digest('jsonl-1', path, cfg?.panel, cfg?.service, binding, stream.channel);
      // Explicit sync/import rescans to reconcile copies, repaired records and
      // historical counts. Only Stop seeks past a verified prefix.
      const last = !retry && !unavailable && db?.prepare('SELECT * FROM offsets WHERE source=?').get(source);
      let offset = 0;
      if (
        last &&
        last.identity === identity &&
        last.size <= stat.size &&
        last.offset <= stat.size &&
        (last.size < stat.size || last.modified === stat.mtimeMs) &&
        last.witness === (await witness(file, last.offset))
      )
        offset = last.offset;
      cursors.push({ stream, source, offset, saved: offset, from: offset, issues: [] });
    }
    const start = Math.min(...cursors.map((c) => c.offset));
    async function save() {
      if (!db || unavailable) return;
      for (const cursor of cursors) {
        const { stream, offset, source } = cursor;
        if (offset === cursor.saved) continue;
        const anchor = await witness(file, offset);
        // An older Stop cannot overwrite the cursor owned by a newer attempt.
        db.prepare(
          'INSERT OR REPLACE INTO offsets(source,identity,offset,witness,size,modified) ' +
            'SELECT ?,?,?,?,?,? WHERE EXISTS (SELECT 1 FROM pending WHERE attempt=?)',
        ).run(source, identity, offset, anchor, stat.size, stat.mtimeMs, stream.marker.attempt);
        cursor.saved = offset;
      }
    }
    let frames = 0;
    try {
      const records = transcriptFrames(path, progress, { file, start, end: stat.size, signal: cfg?.signal });
      for await (const frame of checkedFrames(records, cursors, cfg, binding, db)) {
        cfg?.signal?.throwIfAborted();
        for (const cursor of cursors) {
          const { stream, source } = cursor;
          if (frame.end <= cursor.offset || (stream.blocked && !retry)) continue;
          if (frame.issue && (!frame.toolOnly || stream.channel === 'skill')) {
            const issue = {
              id,
              channel: stream.channel,
              offset: frame.start,
              step: frame.step,
              message: frame.issue,
            };
            errors.push(issue);
            cursor.issues.push(issue);
            // Persist only the position and a fixed reason. A repaired record
            // remains recoverable via sync even after newer rows are archived.
            db?.prepare('INSERT OR REPLACE INTO isolated VALUES (?,?,?,?,?,?)').run(
              source,
              id,
              stream.channel,
              frame.start,
              frame.step ?? null,
              frame.issue,
            );
          }
          for (const item of frame.checks.get(stream.channel)) await send(stream, item);
          if (!stream.blocked) cursor.offset = frame.end;
        }
        if (!retry && streams.every((s) => s.blocked)) break;
        // Bound rework during the first pass over a large, pre-upgrade log.
        if (++frames % 512 === 0) await save();
      }
    } finally {
      await save();
    }
    for (const { stream, source, from, issues } of cursors) {
      if (progress.incomplete) stream.incomplete = true;
      if (db && !from && !issues.length && !stream.blocked && !progress.incomplete) {
        db.prepare(
          'DELETE FROM isolated WHERE source=? AND EXISTS (SELECT 1 FROM pending WHERE attempt=?)',
        ).run(source, stream.marker.attempt);
      }
    }
  } finally {
    await file.close();
  }
}

export async function archive(cfg, id, files, mode, { dry = false, retry = false, background = false } = {}) {
  const paths = await Promise.all([files].flat().map((file) => verifiedPath(id, file)));
  const counts = { chat: 0, skill: 0, confirmed: 0, skipped: 0 };
  const errors = [];
  const channels = mode === 'both' ? ['chat', 'skill'] : [mode === 'memory' ? 'chat' : 'skill'];
  const db = dry ? null : openState({ directory: cfg.directory });
  try {
    const binding = !dry && target(cfg, id);
    const markers = db ? startCapture(db, cfg, binding, id, channels) : [];
    const streams = channels.map((channel, i) => ({ channel, marker: markers[i], positions: new Map() }));
    let unavailable;
    if (db) {
      try {
        await authorize(db, cfg, binding, retry);
      } catch (err) {
        unavailable = err;
      }
    }
    const ack = db?.prepare('INSERT OR IGNORE INTO confirmed(key) VALUES (?)');
    let budget = retry ? Infinity : 100;
    function fail(stream, err, event) {
      if (stream.blocked) return;
      stream.blocked = true;
      stream.marker?.position(event, err);
      errors.push({
        id,
        channel: stream.channel,
        step: event?.step,
        fragment: event?.fragment,
        message: err.name === 'TimeoutError' ? 'STOP_TIMEOUT' : err.code || err.message,
        trace_id: err.trace_id,
      });
    }
    async function send(stream, { event, key, confirmed, legacy }) {
      const { channel, positions, marker } = stream;
      const event_id = ['agy-' + id, event.step, event.fragment].join(':');
      if (positions.has(event_id)) {
        if (positions.get(event_id) !== key) fail(stream, Error('EVENT_CONFLICT'), event);
        return;
      }
      positions.set(event_id, key);
      counts[channel]++;
      if (dry) return;
      if (confirmed) {
        counts.skipped++;
        return;
      }
      if (legacy) {
        if (!unavailable) ack.run(key);
        counts.skipped++;
        return;
      }
      if (stream.blocked) return;
      if (unavailable) return fail(stream, unavailable, event);
      marker.position(event);
      if (!budget) {
        stream.blocked = true;
        return;
      }
      budget--;
      try {
        const receipt = await post(cfg, binding, 'capture/append', { event, event_id, channel }, retry);
        if (
          receipt?.event_id !== event_id ||
          receipt.channel !== channel ||
          typeof receipt.duplicate !== 'boolean' ||
          !(channel === 'chat' ? receipt.record_id : receipt.result)
        )
          throw Error('Unconfirmed ' + channel + ' receipt');
        ack.run(key);
        if (receipt.duplicate) counts.skipped++;
        else counts.confirmed++;
      } catch (err) {
        fail(stream, err, event);
      }
    }
    for (const path of paths) {
      try {
        await scanFile(path, streams, { id, cfg, db, retry, binding, errors, send, unavailable });
      } catch (err) {
        for (const stream of streams) fail(stream, err);
      }
    }
    for (const stream of streams) {
      if (unavailable) fail(stream, unavailable);
      if (!stream.blocked && !stream.incomplete && !background) stream.marker?.complete();
    }
    return { counts, errors };
  } finally {
    db?.close();
  }
}
