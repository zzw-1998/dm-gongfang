import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {once} from 'node:events';
import {DatabaseSync} from 'node:sqlite';
import {zipSync} from 'fflate';
import {parseBatchText} from '../integration/qc.js';
import {createServer} from '../integration/server.js';

const markup = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const pack = files => Buffer.from(zipSync(Object.fromEntries(Object.entries(files).map(([name, text]) => [name, Buffer.from(text)]))));

function boot(t) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'dm-qc-'));
  const options = {software: path.join(temp, 'app'), settingsFile: path.join(temp, 'prefs.json'), defaultRoot: path.join(temp, 'storage'), override: ''};
  fs.mkdirSync(options.software);
  const server = createServer(options);
  server.listen(0, '127.0.0.1');
  return once(server, 'listening').then(() => {
    t.after(async () => {
      await new Promise(resolve => server.close(resolve));
      fs.rmSync(temp, {recursive: true, force: true});
    });
    const origin = 'http://127.0.0.1:' + server.address().port;
    async function call(route, data) {
      const response = await fetch(origin + '/api/' + route, data instanceof FormData
        ? {method: 'POST', headers: {origin}, body: data}
        : data ? {method: 'POST', headers: {origin, 'content-type': 'application/json'}, body: JSON.stringify(data)} : {});
      const text = await response.text();
      let body = null;
      try { body = text ? JSON.parse(text) : null; } catch { body = {raw: text}; }
      return {status: response.status, body};
    }
    async function project(name, code) {
      const created = await call('projects', {name, code, short_name: code});
      assert.equal(created.status, 201, JSON.stringify(created.body));
      return created.body.createdProjectId;
    }
    return {call, project};
  });
}
const topicOf = (body, id) => body.topics.find(topic => topic.id === id);
const countRows = (root, sql, ...args) => {
  const db = new DatabaseSync(path.join(root, 'db', 'integrated.sqlite'), {readOnly: true});
  try { return db.prepare(sql).get(...args).n; }
  finally { db.close(); }
};
function snapshot(dir) {
  if (!fs.existsSync(dir)) return [];
  const files = [];
  for (const rel of fs.readdirSync(dir, {recursive: true})) {
    const file = path.join(dir, rel);
    if (fs.statSync(file).isFile()) files.push(String(rel).split(path.sep).join('/'));
  }
  return files.sort();
}
function assertError(result, pattern) {
  assert.equal(result.status, 400);
  assert.equal(typeof result.body?.error, 'string');
  assert.match(result.body.error, pattern);
  assert.match(result.body.error, /[\u4e00-\u9fff]/);
  assert.doesNotMatch(result.body.error, /\n\s*at\s+/);
}

const comment = (id, author, date, paraId, text) => `<w:comment w:id="${id}" w:author="${author}" w:date="${date}"><w:p w14:paraId="${paraId}"><w:r><w:t>${text}</w:t></w:r></w:p></w:comment>`;
function docx({extra = false} = {}) {
  const document = `<w:document ${markup}><w:body>
    <w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>入排与访视</w:t></w:r></w:p>
    <w:p><w:pPr><w:outlineLvl w:val="9"/></w:pPr><w:r><w:t>正文不是标题</w:t></w:r></w:p>
    <w:p><w:commentRangeStart w:id="0"/><w:r><w:t>入选标准第一段</w:t></w:r><w:r><w:t>与第二段</w:t></w:r><w:commentRangeEnd w:id="0"/></w:p>
    <w:p><w:pPr><w:pStyle w:val="标题 1"/></w:pPr><w:r><w:t>访视窗口</w:t></w:r></w:p>
    <w:p><w:commentRangeStart w:id="1"/><w:r><w:t>窗口说明</w:t></w:r><w:commentRangeEnd w:id="1"/></w:p>
    ${extra ? '<w:p><w:commentRangeStart w:id="4"/><w:r><w:t>新增未导入意见</w:t></w:r><w:commentRangeEnd w:id="4"/></w:p>' : ''}
  </w:body></w:document>`;
  const comments = `<w:comments ${markup} xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml">
    ${comment('0', '测试人员甲', '2026-03-01T08:00:00Z', 'A1000001', '请核对1&amp;&#x4E2D;与&lt;标签&gt;及&quot;引号&quot;')}
    ${comment('1', '测试人员乙', '2026-03-02T09:30:00Z', 'A1000002', '访视窗口需补充说明')}
    ${comment('2', '测试人员甲', '2026-03-03T10:00:00Z', 'A1000003', '已补充窗口说明')}
    ${comment('3', '测试人员乙', '2026-03-04T11:00:00Z', 'A1000004', '页眉编号请统一')}
    ${comment('5', '测试人员甲', '2026-03-05T12:00:00Z', 'A1000006', '   ')}
    ${extra ? comment('4', '测试人员乙', '2026-04-01T12:00:00Z', 'A1000007', '新增未导入意见') : ''}
  </w:comments>`;
  const extended = `<w15:commentsEx xmlns:w15="http://schemas.microsoft.com/office/word/2012/wordml">
    <w15:commentEx w15:paraId="A1000001"/>
    <w15:commentEx w15:paraId="A1000002"/>
    <w15:commentEx w15:paraId="A1000003" w15:paraIdParent="A1000002"/>
    <w15:commentEx w15:paraId="A1000004"/>
    <w15:commentEx w15:paraId="A1000006"/>
    ${extra ? '<w15:commentEx w15:paraId="A1000007"/>' : ''}
  </w15:commentsEx>`;
  const header = `<w:hdr ${markup}><w:p><w:commentRangeStart w:id="3"/><w:r><w:t>页眉文字</w:t></w:r><w:commentRangeEnd w:id="3"/></w:p></w:hdr>`;
  return pack({'word/document.xml': document, 'word/comments.xml': comments, 'word/commentsExtended.xml': extended, 'word/header1.xml': header});
}
function upload(bytes, name, fields = {}) {
  const form = new FormData();
  form.set('file', new Blob([bytes]), name);
  for (const [key, value] of Object.entries(fields)) form.set(key, value);
  return form;
}

test('质控主题、轮次、分工与条目保持编号、隔离和归档只读', async t => {
  const {call, project} = await boot(t);
  const a = await project('质控样本甲', 'QCA');
  const b = await project('质控样本乙', 'QCB');
  const qa = 'projects/' + a + '/qc';
  const qb = 'projects/' + b + '/qc';
  const created = await call(qa + '/save-topic', {title: '入排与访视', kind: 'CRF'});
  assert.equal(created.status, 200);
  const topicId = created.body.id;
  let topic = topicOf(created.body, topicId);
  assert.equal(topic.rounds.length, 1);
  assert.equal(topic.rounds[0].round_no, 1);
  assert.equal(topic.rounds[0].label, '');
  const renamed = await call(qa + '/save-topic', {id: topicId, title: '入排与访视修订', kind: 'DS'});
  topic = topicOf(renamed.body, topicId);
  assert.equal(topic.title, '入排与访视修订');
  assert.equal(topic.kind, 'DS');
  assert.equal(topic.rounds[0].round_no, 1);

  const word = pack({'word/document.xml': `<w:document ${markup}><w:body><w:p><w:r><w:t>入排与访视</w:t></w:r></w:p></w:body></w:document>`});
  const own = await call('projects/' + a + '/workspace/import', upload(word, '对照文件.docx', {approved: 'yes', kind: '其他资料'}));
  const other = await call('projects/' + b + '/workspace/import', upload(word, '对照文件乙.docx', {approved: 'yes', kind: '其他资料'}));
  assert.equal(own.status, 201, JSON.stringify(own.body));
  assert.equal(other.status, 201);
  assertError(await call(qa + '/save-round', {topicId, file_version_id: 'missing-version'}), /关联的文件版本不存在/);
  assertError(await call(qa + '/save-round', {topicId, label: '不应关联', file_version_id: other.body.id}), /关联的文件版本不存在/);
  assert.equal(topicOf((await call(qa)).body, topicId).rounds.length, 1);
  const second = await call(qa + '/save-round', {topicId, label: 'V1.0 初稿', file_version_id: own.body.id});
  assert.equal(second.status, 200);
  assert.equal(second.body.round_no, 2);
  const linked = topicOf(second.body, topicId).rounds.find(round => round.round_no === 2);
  assert.equal(linked.label, 'V1.0 初稿');
  assert.equal(linked.file_name, '对照文件.docx');
  assert.equal(linked.version, 1);
  const third = await call(qa + '/save-round', {topicId, label: ''});
  assert.equal(third.body.round_no, 3);
  assert.equal(topicOf(third.body, topicId).rounds.find(round => round.round_no === 3).label, '');

  let slice = await call(qa + '/save-slice', {topicId, name: '入排与访视', owner: '测试人员甲', note: '先核对'});
  assert.equal(slice.status, 200);
  let sliceRow = topicOf(slice.body, topicId).slices[0];
  assert.equal(sliceRow.status, '待开始');
  slice = await call(qa + '/save-slice', {id: sliceRow.id, status: '质控中'});
  sliceRow = topicOf(slice.body, topicId).slices[0];
  assert.equal(sliceRow.status, '质控中');
  assert.equal(sliceRow.name, '入排与访视');
  slice = await call(qa + '/save-slice', {id: sliceRow.id, status: '已提交'});
  assert.equal(topicOf(slice.body, topicId).slices[0].status, '已提交');

  const descriptions = ['核对入选标准', '补充访视窗口', '统一页眉编号'];
  const made = [];
  for (const description of descriptions) {
    const saved = await call(qa + '/save-item', {topicId, roundNo: 1, slice: '入排与访视', location: '第3页', reporter: '测试人员甲', description, note: '初稿', status: '待处理'});
    assert.equal(saved.status, 200, JSON.stringify(saved.body));
    made.push(saved.body.code);
  }
  assert.deepEqual(made, ['QC-001', 'QC-002', 'QC-003']);
  let current = topicOf((await call(qa)).body, topicId).items;
  const secondItem = current.find(item => item.code === 'QC-002');
  assert.equal((await call(qa + '/delete-item', {id: secondItem.id})).status, 200);
  const next = await call(qa + '/save-item', {topicId, roundNo: 1, slice: '入排与访视', description: '删除后的新意见', reporter: '测试人员乙'});
  assert.equal(next.body.code, 'QC-004');
  current = topicOf(next.body, topicId).items;
  assert.deepEqual(current.map(item => item.code), ['QC-001', 'QC-003', 'QC-004']);

  const first = current.find(item => item.code === 'QC-001');
  const statusOnly = await call(qa + '/save-item', {id: first.id, status: '已修改'});
  const kept = topicOf(statusOnly.body, topicId).items.find(item => item.id === first.id);
  assert.equal(kept.status, '已修改');
  assert.equal(kept.location, '第3页');
  assert.equal(kept.reporter, '测试人员甲');
  assert.equal(kept.description, '核对入选标准');
  assert.equal(kept.note, '初稿');
  assert.equal(kept.slice, '入排与访视');
  assert.equal(kept.code, 'QC-001');

  const renamedSlice = await call(qa + '/save-slice', {id: sliceRow.id, name: '访视窗口'});
  assert.equal(renamedSlice.status, 200);
  assert.ok(topicOf(renamedSlice.body, topicId).items.every(item => item.slice === '访视窗口'));

  const ids = topicOf(renamedSlice.body, topicId).items.filter(item => item.code !== 'QC-004').map(item => item.id);
  const batched = await call(qa + '/batch-status', {ids, status: '待外部确认', topicId});
  assert.equal(batched.status, 200);
  for (const item of topicOf(batched.body, topicId).items) {
    if (ids.includes(item.id)) assert.equal(item.status, '待外部确认');
    else assert.equal(item.status, '待处理');
    assert.ok(item.description);
  }
  assertError(await call(qb + '/save-item', {id: first.id, status: '不采纳'}), /不属于当前项目/);
  assertError(await call(qb + '/batch-status', {ids: [first.id], status: '不采纳', topicId}), /不属于当前项目/);
  assert.equal((await call(qb)).body.topics.length, 0);
  assert.equal(topicOf((await call(qa)).body, topicId).items.find(item => item.id === first.id).status, '待外部确认');

  assert.equal((await call(qa + '/delete-slice', {id: sliceRow.id})).status, 200);
  const editable = topicOf((await call(qa)).body, topicId).items.find(item => item.id === first.id);
  const still = await call(qa + '/save-item', {id: editable.id, location: editable.location, slice: editable.slice, reporter: editable.reporter, description: editable.description + '已改', note: editable.note, status: editable.status});
  assert.equal(still.status, 200, JSON.stringify(still.body));
  const afterDelete = topicOf(still.body, topicId).items.find(item => item.id === first.id);
  assert.equal(afterDelete.slice, '访视窗口');
  assert.match(afterDelete.description, /已改/);
  assert.equal(topicOf(still.body, topicId).slices.length, 0);

  const extra = await call(qa + '/save-topic', {title: '临时主题', kind: '其他'});
  const extraId = extra.body.id;
  const extraSlice = await call(qa + '/save-slice', {topicId: extraId, name: '临时切片', owner: '测试人员乙'});
  assert.equal(extraSlice.status, 200);
  assert.equal((await call(qa + '/save-item', {topicId: extraId, roundNo: 1, description: '随主题删除'})).status, 200);
  assert.equal((await call(qa + '/delete-topic', {id: extraId})).status, 200);
  assert.equal(topicOf((await call(qa)).body, extraId), undefined);
  const root = (await call('state')).body.root;
  assert.equal(countRows(root, 'SELECT COUNT(*) n FROM qc_topics WHERE id=?', extraId), 0);
  assert.equal(countRows(root, 'SELECT COUNT(*) n FROM qc_rounds WHERE topic_id=?', extraId), 0);
  assert.equal(countRows(root, 'SELECT COUNT(*) n FROM qc_slices WHERE topic_id=?', extraId), 0);
  assert.equal(countRows(root, 'SELECT COUNT(*) n FROM qc_items WHERE topic_id=?', extraId), 0);
  assert.ok(countRows(root, 'SELECT COUNT(*) n FROM qc_items WHERE topic_id=?', topicId) > 0);

  assert.equal((await call('projects/' + a + '/archive', {})).status, 200);
  assertError(await call(qa + '/save-item', {id: first.id, status: '不采纳'}), /归档项目只可查看/);
  assertError(await call(qa + '/save-topic', {title: '不应写入'}), /归档项目只可查看/);
  const readable = await call(qa);
  assert.equal(readable.status, 200);
  assert.equal(topicOf(readable.body, topicId).items.find(item => item.id === first.id).status, '待外部确认');
});

test('Word 批注只在内存解析，回复并入父项且不写入工作区', async t => {
  const {call, project} = await boot(t);
  const id = await project('质控样本甲', 'QCA');
  const base = 'projects/' + id + '/qc';
  const topicId = (await call(base + '/save-topic', {title: '入排与访视', kind: 'CRF'})).body.id;
  const stored = pack({'word/document.xml': `<w:document ${markup}><w:body><w:p><w:r><w:t>对照</w:t></w:r></w:p></w:body></w:document>`});
  assert.equal((await call('projects/' + id + '/workspace/import', upload(stored, '对照文件.docx', {approved: 'yes', kind: '其他资料'}))).status, 201);
  const root = (await call('state')).body.root;
  const dir = path.join(root, 'projects', id);
  const before = snapshot(dir);
  const filesBefore = countRows(root, 'SELECT COUNT(*) n FROM ws_files WHERE project=?', id);
  assert.equal(filesBefore, 1);
  assert.equal(before.some(name => name.endsWith('批注样本.docx')), false);

  const parsed = await call(base + '/parse-docx', upload(docx(), '批注样本.docx', {topicId}));
  assert.equal(parsed.status, 200, JSON.stringify(parsed.body));
  assert.equal(parsed.body.fileName, '批注样本.docx');
  assert.equal(parsed.body.comments.length, 3);
  assert.deepEqual(parsed.body.comments.map(row => row.author).sort(), ['测试人员乙', '测试人员乙', '测试人员甲']);
  const main = parsed.body.comments.find(row => row.author === '测试人员甲' && row.description.startsWith('请核对'));
  assert.equal(main.date, '2026-03-01T08:00:00Z');
  assert.equal(main.description, '请核对1&中与<标签>及"引号"');
  assert.equal(main.quote, '入选标准第一段与第二段');
  assert.equal(main.location, '入排与访视');
  assert.equal(main.duplicate, false);
  assert.ok(!parsed.body.comments.some(row => row.location === '正文不是标题' || row.description === '正文不是标题'));
  const visit = parsed.body.comments.find(row => row.description === '访视窗口需补充说明');
  assert.equal(visit.author, '测试人员乙');
  assert.equal(visit.date, '2026-03-02T09:30:00Z');
  assert.equal(visit.location, '访视窗口');
  assert.equal(visit.quote, '窗口说明');
  assert.equal(visit.replies, '测试人员甲: 已补充窗口说明');
  assert.equal(parsed.body.comments.some(row => row.description === '已补充窗口说明'), false);
  const header = parsed.body.comments.find(row => row.description === '页眉编号请统一');
  assert.equal(header.location, '页眉');
  assert.equal(header.quote, '页眉文字');
  assert.ok(parsed.body.comments.every(row => row.description.trim()));

  const imported = await call(base + '/import-items', {topicId, roundNo: 1, slice: '', items: [{
    location: main.location, quote: main.quote, reporter: main.author, source: 'Word批注', sourceFile: parsed.body.fileName,
    description: main.description, replies: main.replies, status: '待处理', note: '', fingerprint: main.fingerprint
  }]});
  assert.equal(imported.status, 200, JSON.stringify(imported.body));
  const again = await call(base + '/parse-docx', upload(docx({extra: true}), '批注样本.docx', {topicId}));
  assert.equal(again.status, 200);
  assert.equal(again.body.comments.find(row => row.fingerprint === main.fingerprint).duplicate, true);
  const added = again.body.comments.find(row => row.description === '新增未导入意见');
  assert.equal(added.duplicate, false);
  assert.equal(added.author, '测试人员乙');

  const silent = await call(base + '/parse-docx', upload(pack({'word/document.xml': `<w:document ${markup}><w:body><w:p><w:r><w:t>无批注</w:t></w:r></w:p></w:body></w:document>`}), '无批注.docx', {topicId}));
  assert.equal(silent.status, 200);
  assert.deepEqual(silent.body.comments, []);
  assertError(await call(base + '/parse-docx', upload(Buffer.from('not-a-zip'), '损坏.docx', {topicId})), /无法解析该 Word 文件/);
  assertError(await call(base + '/parse-docx', upload(Buffer.from('plain'), '记录.txt', {topicId})), /请选择 \.docx 文件/);
  assert.deepEqual(snapshot(dir), before);
  assert.equal(countRows(root, 'SELECT COUNT(*) n FROM ws_files WHERE project=?', id), filesBefore);
  assert.equal((await call('projects/' + id + '/workspace')).body.files.length, filesBefore);
});

test('批量文本去掉序号和空行，并识别短位置', async t => {
  const text = ['1. 第一条意见', '', '2、第二条意见', '(3) 第三条意见', '- 第四条意见', '   ', '【位置】描述', '【入排】标准需要补充'].join('\n');
  assert.deepEqual(parseBatchText(text), [
    {location: '', description: '第一条意见'},
    {location: '', description: '第二条意见'},
    {location: '', description: '第三条意见'},
    {location: '', description: '第四条意见'},
    {location: '位置', description: '描述'},
    {location: '入排', description: '标准需要补充'}
  ]);
  const {call, project} = await boot(t);
  const id = await project('质控样本甲', 'QCA');
  const parsed = await call('projects/' + id + '/qc/parse-text', {text, reporter: '测试人员甲'});
  assert.equal(parsed.status, 200, JSON.stringify(parsed.body));
  assert.equal(parsed.body.items.length, 6);
  assert.ok(parsed.body.items.every(item => item.reporter === '测试人员甲'));
  assert.deepEqual(parsed.body.items.map(item => item.description), ['第一条意见', '第二条意见', '第三条意见', '第四条意见', '描述', '标准需要补充']);
  assert.equal(parsed.body.items[4].location, '位置');
  assert.equal(parsed.body.items[5].location, '入排');
});
