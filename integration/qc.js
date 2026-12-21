import {createHash, randomUUID} from 'node:crypto';
import {Parser} from './knowledge-codecs.js';
import {archiveEntries} from './plugin-archive.js';
import {multipart} from './files.js';
import {hasTable} from './ledger.js';

const badDoc = '无法解析该 Word 文件，请确认是有效的 .docx 文档。';
const maxUpload = 32 * 1024 * 1024;
const kinds = ['CRF', 'DS', 'ECS', 'DMP', '锁库包', '其他'];
const sliceStatuses = ['待开始', '质控中', '已提交'];
const sources = ['Word批注', '文本粘贴', '手动'];
const itemStatuses = ['待处理', '已修改', '待外部确认', '已处理', '不采纳'];
const marker = /^(?:\d{1,4}[.、.)）]|[(（]\d{1,4}[)）]|[-*•·▪])\s*/;

const now = () => new Date().toISOString();
const localName = name => {
  const value = String(name || '');
  return value.includes(':') ? value.slice(value.indexOf(':') + 1) : value;
};
function clean(value, max, required = false) {
  if (value == null) value = '';
  if (typeof value !== 'string') throw Error('请核对必填项和文字长度。');
  if (value.includes('\0')) throw Error('文本含有无效字符。');
  const text = value.trim();
  if ((required && !text) || text.length > max) throw Error('请核对必填项和文字长度。');
  return text;
}
function must(value, list, message) {
  if (!list.includes(value)) throw Error(message);
  return value;
}
function payload(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw Error('请求内容无效。');
  return input;
}
function roundNumber(value) {
  const n = typeof value === 'number' ? value : typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : NaN;
  if (!Number.isInteger(n) || n < 1 || n > 9999) throw Error('请选择本主题的质控轮次。');
  return n;
}
function fingerprintValue(value) {
  const text = clean(value, 64, false);
  if (text && !/^[a-f0-9]{64}$/.test(text)) throw Error('批注指纹无效。');
  return text;
}
function digest(author, date, text, quote) {
  return createHash('sha256').update(JSON.stringify([author.trim(), date.trim().slice(0, 19), text.trim(), quote.trim().slice(0, 120)])).digest('hex');
}

export function parseBatchText(value) {
  if (value == null) value = '';
  if (typeof value !== 'string') throw Error('请粘贴文本。');
  if (value.includes('\0')) throw Error('文本含有无效字符。');
  if (value.length > 200000) throw Error('粘贴文本过长。');
  const items = [];
  for (const raw of value.split(/\r\n|\n|\r/)) {
    const stripped = raw.trim().replace(marker, '').trim();
    if (!stripped) continue;
    let location = '', body = stripped;
    const tagged = /^【([^】]{1,20})】(.*)$/.exec(stripped);
    if (tagged) {
      location = tagged[1].trim();
      body = tagged[2].trim();
      if (!location) { location = ''; body = stripped; }
    }
    if (!body) continue;
    items.push({location, description: body});
  }
  return items;
}

function unescapeXml(value) {
  return String(value).replace(/&#(\d+);|&#x([0-9a-f]+);|&(amp|lt|gt|quot|apos);/gi, (all, dec, hex, named) => {
    if (named) return {amp: '&', lt: '<', gt: '>', quot: '"', apos: "'"}[named.toLowerCase()];
    const code = dec ? Number(dec) : parseInt(hex, 16);
    return Number.isInteger(code) && code >= 0 && code <= 0x10FFFF ? String.fromCodePoint(code) : all;
  });
}
function parseXml(xml, hooks) {
  if (typeof xml !== 'string' || /<!DOCTYPE|<!ENTITY/i.test(xml)) throw Error(badDoc);
  const parser = new Parser();
  parser.on('error', () => { throw Error(badDoc); });
  parser.on('openTag', (name, getAttrs, decode) => {
    const decodeValue = typeof decode === 'function' ? decode : unescapeXml;
    const attrs = {};
    for (const [key, attr] of Object.entries(getAttrs() || {})) attrs[localName(key)] = decodeValue(String(attr));
    hooks.open?.(localName(name), attrs);
  });
  parser.on('closeTag', name => hooks.close?.(localName(name)));
  parser.on('text', (value, decode) => hooks.text?.((typeof decode === 'function' ? decode : unescapeXml)(value)));
  try { parser.parse(xml); }
  catch (error) {
    if (error?.message === badDoc) throw error;
    throw Error(badDoc);
  }
}
function readComments(xml) {
  const comments = [];
  let current = null, para = null, inText = 0;
  parseXml(xml, {
    open(name, attrs) {
      if (name === 'comment') current = {id: attrs.id || '', author: attrs.author || '', date: attrs.date || '', paras: [], paraIds: []};
      else if (current && name === 'p') {
        para = {text: ''};
        if (attrs.paraId) current.paraIds.push(attrs.paraId);
      } else if (para && name === 't') inText++;
      else if (para && name === 'tab') para.text += ' ';
      else if (para && (name === 'br' || name === 'cr')) para.text += '\n';
    },
    close(name) {
      if (name === 't' && inText) inText--;
      else if (name === 'p' && current && para) { current.paras.push(para.text); para = null; inText = 0; }
      else if (name === 'comment' && current) {
        current.text = current.paras.join('\n').trim();
        comments.push(current);
        current = null; para = null; inText = 0;
      }
    },
    text(value) { if (para && inText) para.text += value; }
  });
  return comments;
}
function readParents(xml) {
  const parents = new Map();
  parseXml(xml, {open(name, attrs) {
    if (name === 'commentEx' && attrs.paraId && attrs.paraIdParent) parents.set(attrs.paraId, attrs.paraIdParent);
  }});
  return parents;
}
function readAnchors(xml, forced) {
  const map = new Map(), active = new Set();
  let para = null, inText = 0, heading = false, lastHeading = '';
  function add(chunk) {
    if (!para || !chunk) return;
    para.text += chunk;
    for (const id of active) {
      const row = map.get(id);
      if (!row || row.quote.length >= 400) continue;
      row.quote += chunk.slice(0, 400 - row.quote.length);
    }
  }
  parseXml(xml, {
    open(name, attrs) {
      if (name === 'p') { para = {text: ''}; heading = false; }
      else if (para && name === 't') inText++;
      else if (para && name === 'tab') add(' ');
      else if (para && (name === 'br' || name === 'cr')) add('\n');
      else if (para && name === 'pStyle' && /^(?:heading|标题|[1-9]级标题)/i.test((attrs.val || '').trim())) heading = true;
      else if (para && name === 'outlineLvl') {
        const lvl = Number(attrs.val);
        if (Number.isInteger(lvl) && lvl >= 0 && lvl <= 8) heading = true;
      }
      else if (name === 'commentRangeStart' && attrs.id) {
        active.add(attrs.id);
        if (!map.has(attrs.id)) map.set(attrs.id, {quote: '', location: forced || lastHeading});
      } else if (name === 'commentRangeEnd' && attrs.id) active.delete(attrs.id);
    },
    close(name) {
      if (name === 't' && inText) inText--;
      else if (name === 'p' && para) {
        const text = para.text.trim().slice(0, 80);
        if (heading && text) lastHeading = text;
        para = null; heading = false; inText = 0;
      }
    },
    text(value) { if (inText) add(value); }
  });
  return map;
}
function readXml(entries, name) {
  const key = [...entries.keys()].find(item => item.toLowerCase() === name.toLowerCase());
  if (!key) return null;
  let bytes;
  try { bytes = entries.get(key)(); }
  catch { throw Error(badDoc); }
  try { return new TextDecoder('utf-8', {fatal: true}).decode(bytes).replace(/^\uFEFF/, ''); }
  catch { throw Error(badDoc); }
}
function anchorsFor(entries, ids) {
  const found = new Map();
  const take = (xml, forced) => {
    if (!xml) return;
    for (const [id, row] of readAnchors(xml, forced)) if (!found.has(id)) found.set(id, row);
  };
  take(readXml(entries, 'word/document.xml'), '');
  const names = kind => [...entries.keys()].filter(name => new RegExp('^word/' + kind + '\\d*\\.xml$', 'i').test(name)).sort((a, b) => a.localeCompare(b, 'en'));
  if (ids.some(id => !found.has(id))) for (const name of names('header')) {
    take(readXml(entries, name), '页眉');
    if (ids.every(id => found.has(id))) break;
  }
  if (ids.some(id => !found.has(id))) for (const name of names('footer')) {
    take(readXml(entries, name), '页脚');
    if (ids.every(id => found.has(id))) break;
  }
  return found;
}
function assemble(comments, parents, anchors) {
  const byPara = new Map();
  comments.forEach((comment, order) => {
    comment.order = order;
    for (const paraId of comment.paraIds) if (!byPara.has(paraId)) byPara.set(paraId, comment);
  });
  function rootOf(paraId) {
    const visited = new Set();
    let current = paraId;
    while (current && parents.has(current) && !visited.has(current)) {
      visited.add(current);
      const next = parents.get(current);
      if (!next || next === current) break;
      current = next;
    }
    return current;
  }
  const grouped = new Map(), tops = [];
  for (const comment of comments) {
    const start = comment.paraIds.find(id => parents.has(id)) || '';
    const root = start ? byPara.get(rootOf(start)) : null;
    if (root && root !== comment) {
      if (!grouped.has(root)) grouped.set(root, []);
      grouped.get(root).push(comment);
    } else tops.push(comment);
  }
  return tops.map(comment => {
    const anchor = anchors.get(comment.id) || {quote: '', location: ''};
    const author = comment.author.trim().slice(0, 80);
    const date = comment.date.trim().slice(0, 40);
    const description = comment.text.trim().slice(0, 4000);
    const quote = anchor.quote.trim().slice(0, 240);
    const location = (anchor.location || '').trim().slice(0, 80);
    const replies = (grouped.get(comment) || [])
      .slice()
      .sort((a, b) => a.date.trim().localeCompare(b.date.trim()) || a.order - b.order)
      .map(reply => `${reply.author.trim() || '未署名'}: ${reply.text.trim()}`)
      .join('\n')
      .slice(0, 8000);
    return {id: String(comment.id || '').slice(0, 40), author, date, location, quote, description, replies, fingerprint: digest(author, date, description, quote)};
  }).filter(item => item.description);
}
function extractComments(bytes) {
  let entries;
  try { entries = archiveEntries(bytes, {maxExpanded: 128 * 1024 * 1024, maxEntry: 64 * 1024 * 1024}); }
  catch { throw Error(badDoc); }
  const commentsXml = readXml(entries, 'word/comments.xml');
  if (!commentsXml || !commentsXml.trim()) return [];
  const comments = readComments(commentsXml);
  if (!comments.length) return [];
  const extended = readXml(entries, 'word/commentsExtended.xml');
  return assemble(comments, extended ? readParents(extended) : new Map(), anchorsFor(entries, comments.map(comment => comment.id)));
}
function fileBase(name) {
  const base = String(name || '').split(/[/\\]/).pop() || '';
  if (!base || base.length > 180 || /[\x00-\x1f]/.test(base)) throw Error('文件名无效。');
  if (!base.toLowerCase().endsWith('.docx')) throw Error('请选择 .docx 文件。');
  return base;
}

const schema = `CREATE TABLE IF NOT EXISTS qc_topics(id TEXT PRIMARY KEY, project_id TEXT NOT NULL, title TEXT NOT NULL, kind TEXT NOT NULL, next_seq INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS qc_rounds(id TEXT PRIMARY KEY, topic_id TEXT NOT NULL, round_no INTEGER NOT NULL, label TEXT NOT NULL DEFAULT '', file_version_id TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, UNIQUE(topic_id, round_no));
CREATE TABLE IF NOT EXISTS qc_slices(id TEXT PRIMARY KEY, topic_id TEXT NOT NULL, name TEXT NOT NULL, owner TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT '待开始', note TEXT NOT NULL DEFAULT '', sort_order INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS qc_items(id TEXT PRIMARY KEY, topic_id TEXT NOT NULL, code TEXT NOT NULL, round_no INTEGER NOT NULL, slice TEXT NOT NULL DEFAULT '', location TEXT NOT NULL DEFAULT '', quote TEXT NOT NULL DEFAULT '', reporter TEXT NOT NULL DEFAULT '', source TEXT NOT NULL DEFAULT '手动', source_file TEXT NOT NULL DEFAULT '', description TEXT NOT NULL, replies TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT '待处理', note TEXT NOT NULL DEFAULT '', fingerprint TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL, UNIQUE(topic_id, code))`;

export function qcZone(store) {
  function project(db, id, write) {
    if (!/^[\w-]+$/.test(id) || !db.prepare('SELECT 1 FROM projects WHERE id=?').get(id)) throw Error('未找到当前项目。');
    if (write && hasTable(db, 'project_details') && db.prepare('SELECT status FROM project_details WHERE id=?').get(id)?.status === 'archived') throw Error('归档项目只可查看。');
  }
  function ensure(db) { db.exec(schema); }
  function read(projectId, fn) {
    return store.withDb(db => { project(db, projectId, false); return fn(db); });
  }
  function mutate(projectId, fn) {
    return store.withDb(db => {
      ensure(db);
      db.exec('BEGIN IMMEDIATE');
      try {
        project(db, projectId, true);
        const result = fn(db);
        db.exec('COMMIT');
        return result;
      } catch (error) {
        if (db.isTransaction) db.exec('ROLLBACK');
        throw error;
      }
    }, false);
  }
  function versionId(db, projectId, raw) {
    if (raw == null || raw === '') return '';
    const id = clean(raw, 80, true);
    if (!hasTable(db, 'ws_files') || !db.prepare('SELECT v.id FROM ws_versions v JOIN ws_files f ON f.id=v.file WHERE v.id=? AND f.project=?').get(id, projectId)) throw Error('关联的文件版本不存在。');
    return id;
  }
  function fileVersions(db, projectId) {
    if (!hasTable(db, 'ws_files')) return [];
    const rows = db.prepare('SELECT v.id, f.name, v.version, f.kind FROM ws_versions v JOIN ws_files f ON f.id=v.file WHERE f.project=? ORDER BY f.name, v.version DESC').all(projectId);
    if (!hasTable(db, 'ws_version_info')) return rows;
    const info = db.prepare('SELECT info FROM ws_version_info WHERE version_id=?');
    return rows.filter(row => {
      const extra = info.get(row.id);
      if (!extra) return true;
      try { return JSON.parse(extra.info).state !== 'invalid'; }
      catch { return true; }
    });
  }
  function loadTopics(db, projectId) {
    if (!hasTable(db, 'qc_topics')) return [];
    const topics = db.prepare('SELECT * FROM qc_topics WHERE project_id=? ORDER BY rowid').all(projectId);
    const rounds = db.prepare('SELECT * FROM qc_rounds WHERE topic_id=? ORDER BY round_no');
    const slices = db.prepare('SELECT * FROM qc_slices WHERE topic_id=? ORDER BY sort_order, rowid');
    const items = db.prepare('SELECT * FROM qc_items WHERE topic_id=? ORDER BY rowid');
    const file = hasTable(db, 'ws_files') ? db.prepare('SELECT f.name AS file_name, v.version FROM ws_versions v JOIN ws_files f ON f.id=v.file WHERE v.id=? AND f.project=?') : null;
    return topics.map(topic => ({
      ...topic,
      rounds: rounds.all(topic.id).map(round => {
        const linked = round.file_version_id && file ? file.get(round.file_version_id, projectId) : null;
        return {...round, file_name: linked?.file_name || '', version: linked?.version ?? null};
      }),
      slices: slices.all(topic.id),
      items: items.all(topic.id)
    }));
  }
  function bundle(db, projectId, extra = {}) {
    return {ok: true, ...extra, topics: loadTopics(db, projectId), fileVersions: fileVersions(db, projectId)};
  }
  function topicIn(db, projectId, id) {
    const row = db.prepare('SELECT * FROM qc_topics WHERE id=? AND project_id=?').get(clean(id, 80, true), projectId);
    if (!row) throw Error('记录不属于当前项目。');
    return row;
  }
  function roundIn(db, projectId, id) {
    const row = db.prepare('SELECT r.* FROM qc_rounds r JOIN qc_topics t ON t.id=r.topic_id WHERE r.id=? AND t.project_id=?').get(clean(id, 80, true), projectId);
    if (!row) throw Error('记录不属于当前项目。');
    return row;
  }
  function sliceIn(db, projectId, id) {
    const row = db.prepare('SELECT s.* FROM qc_slices s JOIN qc_topics t ON t.id=s.topic_id WHERE s.id=? AND t.project_id=?').get(clean(id, 80, true), projectId);
    if (!row) throw Error('记录不属于当前项目。');
    return row;
  }
  function itemIn(db, projectId, id) {
    const row = db.prepare('SELECT i.* FROM qc_items i JOIN qc_topics t ON t.id=i.topic_id WHERE i.id=? AND t.project_id=?').get(clean(id, 80, true), projectId);
    if (!row) throw Error('记录不属于当前项目。');
    return row;
  }
  function boundSlice(db, topicId, name) {
    const value = clean(name, 80, false);
    if (value && !db.prepare('SELECT 1 FROM qc_slices WHERE topic_id=? AND name=?').get(topicId, value)) throw Error('请选择已有分工切片。');
    return value;
  }
  function allocCode(db, topicId) {
    const row = db.prepare('SELECT next_seq FROM qc_topics WHERE id=?').get(topicId);
    db.prepare('UPDATE qc_topics SET next_seq=next_seq+1, updated_at=? WHERE id=?').run(now(), topicId);
    return 'QC-' + String(row.next_seq).padStart(3, '0');
  }
  function knownFingerprints(db, projectId, topicKey) {
    project(db, projectId, false);
    if (!topicKey) return new Set();
    if (!hasTable(db, 'qc_topics') || !db.prepare('SELECT 1 FROM qc_topics WHERE id=? AND project_id=?').get(topicKey, projectId)) throw Error('记录不属于当前项目。');
    if (!hasTable(db, 'qc_items')) return new Set();
    return new Set(db.prepare("SELECT fingerprint FROM qc_items WHERE topic_id=? AND fingerprint<>''").all(topicKey).map(row => row.fingerprint));
  }

  function list(projectId) {
    return read(projectId, db => ({topics: loadTopics(db, projectId), fileVersions: fileVersions(db, projectId)}));
  }
  function saveTopic(projectId, input) {
    input = payload(input);
    return mutate(projectId, db => {
      const title = clean(input.title, 120, true);
      const at = now();
      if (input.id) {
        const topic = topicIn(db, projectId, input.id);
        const kind = input.kind == null || input.kind === '' ? topic.kind : must(input.kind, kinds, '质控类型无效。');
        db.prepare('UPDATE qc_topics SET title=?, kind=?, updated_at=? WHERE id=?').run(title, kind, at, topic.id);
        return bundle(db, projectId, {id: topic.id});
      }
      const kind = input.kind == null || input.kind === '' ? 'CRF' : must(input.kind, kinds, '质控类型无效。');
      const id = randomUUID();
      db.prepare('INSERT INTO qc_topics(id,project_id,title,kind,next_seq,created_at,updated_at) VALUES(?,?,?,?,1,?,?)').run(id, projectId, title, kind, at, at);
      db.prepare('INSERT INTO qc_rounds(id,topic_id,round_no,label,file_version_id,created_at) VALUES(?,?,1,?,?,?)').run(randomUUID(), id, clean(input.label, 80, false), versionId(db, projectId, input.file_version_id), at);
      return bundle(db, projectId, {id});
    });
  }
  function deleteTopic(projectId, input) {
    input = payload(input);
    return mutate(projectId, db => {
      const topic = topicIn(db, projectId, input.id);
      db.prepare('DELETE FROM qc_items WHERE topic_id=?').run(topic.id);
      db.prepare('DELETE FROM qc_slices WHERE topic_id=?').run(topic.id);
      db.prepare('DELETE FROM qc_rounds WHERE topic_id=?').run(topic.id);
      db.prepare('DELETE FROM qc_topics WHERE id=?').run(topic.id);
      return bundle(db, projectId);
    });
  }
  function saveRound(projectId, input) {
    input = payload(input);
    return mutate(projectId, db => {
      if (input.id) {
        const round = roundIn(db, projectId, input.id);
        const label = Object.hasOwn(input, 'label') ? clean(input.label, 80, false) : round.label;
        const fileVersion = Object.hasOwn(input, 'file_version_id') ? versionId(db, projectId, input.file_version_id) : round.file_version_id;
        db.prepare('UPDATE qc_rounds SET label=?, file_version_id=? WHERE id=?').run(label, fileVersion, round.id);
        return bundle(db, projectId, {id: round.id, round_no: round.round_no});
      }
      const topic = topicIn(db, projectId, input.topicId);
      const roundNo = db.prepare('SELECT COALESCE(MAX(round_no),0)+1 n FROM qc_rounds WHERE topic_id=?').get(topic.id).n;
      const id = randomUUID();
      db.prepare('INSERT INTO qc_rounds(id,topic_id,round_no,label,file_version_id,created_at) VALUES(?,?,?,?,?,?)').run(id, topic.id, roundNo, clean(input.label, 80, false), versionId(db, projectId, input.file_version_id), now());
      return bundle(db, projectId, {id, round_no: roundNo});
    });
  }
  function saveSlice(projectId, input) {
    input = payload(input);
    return mutate(projectId, db => {
      const at = now();
      if (input.id) {
        const slice = sliceIn(db, projectId, input.id);
        const name = Object.hasOwn(input, 'name') ? clean(input.name, 80, true) : slice.name;
        const owner = Object.hasOwn(input, 'owner') ? clean(input.owner, 40, false) : slice.owner;
        const status = Object.hasOwn(input, 'status') ? must(input.status, sliceStatuses, '分工进度无效。') : slice.status;
        const note = Object.hasOwn(input, 'note') ? clean(input.note, 500, false) : slice.note;
        db.prepare('UPDATE qc_slices SET name=?, owner=?, status=?, note=?, updated_at=? WHERE id=?').run(name, owner, status, note, at, slice.id);
        if (name !== slice.name) db.prepare('UPDATE qc_items SET slice=? WHERE topic_id=? AND slice=?').run(name, slice.topic_id, slice.name);
        return bundle(db, projectId, {id: slice.id});
      }
      const topic = topicIn(db, projectId, input.topicId);
      const id = randomUUID();
      const sort = db.prepare('SELECT COALESCE(MAX(sort_order),0)+1 n FROM qc_slices WHERE topic_id=?').get(topic.id).n;
      db.prepare('INSERT INTO qc_slices(id,topic_id,name,owner,status,note,sort_order,updated_at) VALUES(?,?,?,?,?,?,?,?)').run(
        id, topic.id, clean(input.name, 80, true), clean(input.owner, 40, false),
        input.status == null || input.status === '' ? '待开始' : must(input.status, sliceStatuses, '分工进度无效。'),
        clean(input.note, 500, false), sort, at);
      return bundle(db, projectId, {id});
    });
  }
  function deleteSlice(projectId, input) {
    input = payload(input);
    return mutate(projectId, db => {
      const slice = sliceIn(db, projectId, input.id);
      db.prepare('DELETE FROM qc_slices WHERE id=?').run(slice.id);
      return bundle(db, projectId);
    });
  }
  // Uploaded .docx bytes are parsed in memory only. Comments may be unredacted and are never written to disk or ws_files.
  async function parseDocx(projectId, req) {
    const form = await multipart(req, maxUpload);
    const file = form.get('file');
    if (!file || typeof file === 'string') throw Error('请选择 .docx 文件。');
    const fileName = fileBase(file.name);
    if (!file.size) throw Error('请选择非空的 .docx 文件。');
    if (file.size > maxUpload) throw Error('请选择 32 MB 以内的 .docx 文件。');
    const bytes = Buffer.from(await file.arrayBuffer());
    if (bytes.length > maxUpload) throw Error('请选择 32 MB 以内的 .docx 文件。');
    const topicKey = typeof form.get('topicId') === 'string' ? form.get('topicId').trim() : '';
    const known = store.withDb(db => knownFingerprints(db, projectId, topicKey));
    const comments = extractComments(bytes).map(row => ({...row, duplicate: known.has(row.fingerprint)}));
    return {fileName, comments};
  }
  function parseText(projectId, input) {
    input = payload(input);
    return read(projectId, () => ({items: parseBatchText(input.text).map(item => ({...item, reporter: clean(input.reporter, 80, false)}))}));
  }
  function importItems(projectId, input) {
    input = payload(input);
    return mutate(projectId, db => {
      const topic = topicIn(db, projectId, input.topicId);
      const roundNo = roundNumber(input.roundNo);
      if (!db.prepare('SELECT 1 FROM qc_rounds WHERE topic_id=? AND round_no=?').get(topic.id, roundNo)) throw Error('请选择本主题的质控轮次。');
      if (!Array.isArray(input.items) || !input.items.length) throw Error('请选择要导入的条目。');
      if (input.items.length > 500) throw Error('一次最多导入 500 条。');
      const slice = boundSlice(db, topic.id, input.slice);
      const at = now();
      const insert = db.prepare('INSERT INTO qc_items(id,topic_id,code,round_no,slice,location,quote,reporter,source,source_file,description,replies,status,note,fingerprint,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)');
      const ids = [];
      for (const raw of input.items) {
        if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw Error('条目内容无效。');
        const source = raw.source == null || raw.source === '' ? '手动' : must(raw.source, sources, '条目来源无效。');
        const status = raw.status == null || raw.status === '' ? '待处理' : must(raw.status, itemStatuses, '条目状态无效。');
        const id = randomUUID();
        insert.run(id, topic.id, allocCode(db, topic.id), roundNo, slice, clean(raw.location, 200, false), clean(raw.quote, 240, false), clean(raw.reporter, 80, false), source, clean(raw.sourceFile ?? raw.source_file, 180, false), clean(raw.description, 4000, true), clean(raw.replies, 8000, false), status, clean(raw.note, 500, false), fingerprintValue(raw.fingerprint), at, at);
        ids.push(id);
      }
      return bundle(db, projectId, {ids});
    });
  }
  function saveItem(projectId, input) {
    input = payload(input);
    return mutate(projectId, db => {
      const at = now();
      if (input.id) {
        const item = itemIn(db, projectId, input.id);
        const location = Object.hasOwn(input, 'location') ? clean(input.location, 200, false) : item.location;
        let slice = item.slice;
        if (Object.hasOwn(input, 'slice')) {
          const nextSlice = clean(input.slice, 80, false);
          slice = nextSlice !== item.slice ? boundSlice(db, item.topic_id, nextSlice) : item.slice;
        }
        const reporter = Object.hasOwn(input, 'reporter') ? clean(input.reporter, 80, false) : item.reporter;
        const description = Object.hasOwn(input, 'description') ? clean(input.description, 4000, true) : item.description;
        const status = Object.hasOwn(input, 'status') ? must(input.status, itemStatuses, '条目状态无效。') : item.status;
        const note = Object.hasOwn(input, 'note') ? clean(input.note, 500, false) : item.note;
        db.prepare('UPDATE qc_items SET location=?, slice=?, reporter=?, description=?, status=?, note=?, updated_at=? WHERE id=?').run(location, slice, reporter, description, status, note, at, item.id);
        return bundle(db, projectId, {id: item.id});
      }
      const topic = topicIn(db, projectId, input.topicId);
      const roundNo = roundNumber(input.roundNo);
      if (!db.prepare('SELECT 1 FROM qc_rounds WHERE topic_id=? AND round_no=?').get(topic.id, roundNo)) throw Error('请选择本主题的质控轮次。');
      const id = randomUUID();
      const code = allocCode(db, topic.id);
      const status = input.status == null || input.status === '' ? '待处理' : must(input.status, itemStatuses, '条目状态无效。');
      db.prepare('INSERT INTO qc_items(id,topic_id,code,round_no,slice,location,quote,reporter,source,source_file,description,replies,status,note,fingerprint,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)').run(id, topic.id, code, roundNo, boundSlice(db, topic.id, input.slice), clean(input.location, 200, false), '', clean(input.reporter, 80, false), '手动', '', clean(input.description, 4000, true), '', status, clean(input.note, 500, false), '', at, at);
      return bundle(db, projectId, {id, code});
    });
  }
  function batchStatus(projectId, input) {
    input = payload(input);
    return mutate(projectId, db => {
      if (!Array.isArray(input.ids) || !input.ids.length || input.ids.length > 500) throw Error('请选择要更新的条目。');
      const status = must(input.status, itemStatuses, '条目状态无效。');
      const ids = [...new Set(input.ids.map(id => clean(id, 80, true)))];
      const topic = input.topicId ? topicIn(db, projectId, input.topicId).id : '';
      const rows = db.prepare(`SELECT i.id, i.topic_id FROM qc_items i JOIN qc_topics t ON t.id=i.topic_id WHERE t.project_id=? AND i.id IN (${ids.map(() => '?').join(',')})`).all(projectId, ...ids);
      if (rows.length !== ids.length || (topic && rows.some(row => row.topic_id !== topic))) throw Error('记录不属于当前项目。');
      const update = db.prepare('UPDATE qc_items SET status=?, updated_at=? WHERE id=?');
      const at = now();
      for (const id of ids) update.run(status, at, id);
      return bundle(db, projectId);
    });
  }
  function deleteItem(projectId, input) {
    input = payload(input);
    return mutate(projectId, db => {
      const item = itemIn(db, projectId, input.id);
      db.prepare('DELETE FROM qc_items WHERE id=?').run(item.id);
      return bundle(db, projectId);
    });
  }
  return {list, saveTopic, deleteTopic, saveRound, saveSlice, deleteSlice, parseDocx, parseText, importItems, saveItem, batchStatus, deleteItem};
}
