import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {Readable} from 'node:stream';
import {createHash} from 'node:crypto';
import {unzipSync, zipSync} from 'fflate';
import {fillForm, sopForms} from '../integration/sop-forms.js';

const markup = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const pack = files => Buffer.from(zipSync(Object.fromEntries(Object.entries(files).map(([name, text]) => [name, Buffer.from(text)]))));
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const textOf = (bytes, name) => Buffer.from(unzipSync(bytes)[name]).toString('utf8');
const at = (xml, needle) => {
  const index = Buffer.from(xml).indexOf(needle);
  assert.ok(index >= 0, needle);
  return index;
};
function insertedRun(xml, value) {
  const token = 'xml:space="preserve">' + value + '</w:t></w:r>';
  const end = xml.indexOf(token);
  assert.ok(end >= 0);
  return xml.slice(xml.lastIndexOf('<w:r>', end), end + token.length);
}
const formOf = (bytes, slots, extra = {}) => ({id: extra.id || 'synth', name: extra.name || '合成表单', ext: '.docx', sha: sha(bytes), slots, fieldLabels: extra.fieldLabels || {}, disabled: extra.disabled});

function sect(width, height, left, right) {
  return `<w:document ${markup}><w:body><w:sectPr><w:pgSz w:w="${width}" w:h="${height}"/><w:pgMar w:top="1440" w:right="${right}" w:bottom="1440" w:left="${left}"/></w:sectPr></w:body></w:document>`;
}

test('页眉长空格改为右对齐制表位并清除样式居中制表位与尾随空格', () => {
  const styles = `<w:styles ${markup}><w:style w:type="paragraph" w:styleId="hdrStyle"><w:pPr><w:tabs><w:tab w:val="center" w:pos="4153"/><w:tab w:val="right" w:pos="8306"/></w:tabs></w:pPr></w:style></w:styles>`;
  const header = `<w:hdr ${markup}><w:p><w:pPr><w:pStyle w:val="hdrStyle"/><w:pBdr><w:bottom w:val="single" w:sz="6"/></w:pBdr><w:jc w:val="left"/><w:rPr><w:sz w:val="18"/></w:rPr></w:pPr><w:r><w:t xml:space="preserve">编号：</w:t></w:r><w:r><w:rPr><w:sz w:val="18"/></w:rPr><w:t xml:space="preserve">${' '.repeat(12)}</w:t></w:r><w:r><w:t xml:space="preserve">${' '.repeat(8)}</w:t></w:r><w:r><w:t>记录表</w:t></w:r><w:r><w:t xml:space="preserve">${' '.repeat(5)}</w:t></w:r></w:p></w:hdr>`;
  const bytes = pack({'word/document.xml': sect(15840, 12240, 720, 720), 'word/styles.xml': styles, 'word/header1.xml': header});
  const pos = at(header, '编号：') + Buffer.byteLength('编号：');
  const result = fillForm(formOf(bytes, [['word/header1.xml', pos, 0, 'code', 'text']]), bytes, {code: 'SYN-001'}, []);
  const xml = textOf(result.bytes, 'word/header1.xml');
  assert.match(xml, /编号：SYN-001/);
  assert.match(xml, /<w:r><w:rPr><w:sz w:val="18"\/><\/w:rPr><w:tab\/><\/w:r>/);
  assert.match(xml, /<w:tabs><w:tab w:val="clear" w:pos="4153"\/><w:tab w:val="clear" w:pos="8306"\/><w:tab w:val="right" w:pos="14400"\/><\/w:tabs><w:jc w:val="left"\/>/);
  assert.match(xml, /<w:pBdr><w:bottom w:val="single" w:sz="6"\/><\/w:pBdr>/);
  assert.match(xml, /<w:t>记录表<\/w:t>/);
  assert.doesNotMatch(xml, / {10,}/);
  assert.doesNotMatch(xml, /> {4,}</);
  assert.equal(result.changes[0].field, '项目编号');
});

test('缺少页面尺寸时页眉制表位回退到默认正文宽度', () => {
  const header = `<w:hdr ${markup}><w:p><w:r><w:rPr><w:rFonts w:ascii="Calibri"/></w:rPr><w:t xml:space="preserve">编号：${' '.repeat(24)}记录表${' '.repeat(6)}</w:t></w:r></w:p></w:hdr>`;
  const bytes = pack({'word/document.xml': `<w:document ${markup}><w:body><w:p><w:r><w:t>正文</w:t></w:r></w:p></w:body></w:document>`, 'word/header2.xml': header});
  const pos = at(header, '编号：') + Buffer.byteLength('编号：');
  const xml = textOf(fillForm(formOf(bytes, [['word/header2.xml', pos, 0, 'code', 'text']]), bytes, {code: 'SYN-014'}, []).bytes, 'word/header2.xml');
  assert.match(xml, /编号：SYN-014/);
  assert.match(xml, /<w:r><w:rPr><w:rFonts w:ascii="Calibri"\/><\/w:rPr><w:tab\/><\/w:r>/);
  assert.match(xml, /<w:tab w:val="right" w:pos="8306"\/>/);
  assert.match(xml, /记录表<\/w:t>/);
  assert.doesNotMatch(xml, / {4,}/);
});

test('文字写入继承字体字号并去掉加粗', () => {
  const doc = `<w:document ${markup}><w:body><w:p><w:r><w:rPr><w:rFonts w:ascii="宋体" w:hAnsi="宋体"/><w:b/><w:sz w:val="21"/><w:szCs w:val="21"/><w:lang w:val="zh-CN"/></w:rPr><w:t>版本号：</w:t></w:r></w:p></w:body></w:document>`;
  const bytes = pack({'word/document.xml': doc});
  const pos = at(doc, '版本号：') + Buffer.byteLength('版本号：');
  const xml = textOf(fillForm(formOf(bytes, [['word/document.xml', pos, 0, 'doc_version', 'run']], {fieldLabels: {doc_version: '版本号'}}), bytes, {doc_version: 'V2'}, []).bytes, 'word/document.xml');
  const inserted = insertedRun(xml, 'V2');
  assert.match(inserted, /<w:rFonts w:ascii="宋体" w:hAnsi="宋体"\/>/);
  assert.match(inserted, /<w:sz w:val="21"\/>/);
  assert.match(inserted, /<w:szCs w:val="21"\/>/);
  assert.match(inserted, /<w:lang w:val="zh-CN"\/>/);
  assert.doesNotMatch(inserted, /<w:b\b/);
});

test('空单元格继承段落字体，没有段落字体时继承前一格', () => {
  const styled = `<w:document ${markup}><w:body><w:tbl><w:tr><w:tc><w:p><w:r><w:rPr><w:rFonts w:ascii="宋体"/><w:sz w:val="21"/><w:b/></w:rPr><w:t>邻格</w:t></w:r></w:p></w:tc><w:tc><w:p><w:pPr><w:rPr><w:rFonts w:ascii="Calibri"/><w:sz w:val="24"/><w:bCs/></w:rPr></w:pPr><w:r><w:t></w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>`;
  const plain = `<w:document ${markup}><w:body><w:tbl><w:tr><w:tc><w:p><w:r><w:rPr><w:rFonts w:ascii="宋体"/><w:sz w:val="21"/><w:b/></w:rPr><w:t>邻格</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t></w:t></w:r></w:p></w:tc></w:tr></w:tbl></w:body></w:document>`;
  for (const [doc, expectFont] of [[styled, 'Calibri'], [plain, '宋体']]) {
    const bytes = pack({'word/document.xml': doc});
    const pos = at(doc, '<w:t></w:t>') + '<w:t>'.length;
    const xml = textOf(fillForm(formOf(bytes, [['word/document.xml', pos, 0, 'doc_version', 'run']]), bytes, {doc_version: 'V4'}, []).bytes, 'word/document.xml');
    const inserted = insertedRun(xml, 'V4');
    assert.match(inserted, new RegExp('<w:rFonts w:ascii="' + expectFont + '"/>'));
    assert.match(inserted, new RegExp('<w:sz w:val="' + (expectFont === 'Calibri' ? '24' : '21') + '"/>'));
    assert.doesNotMatch(inserted, /<w:b\/>|<w:bCs\/>/);
  }
});

test('选中标记插入制表符并保持原位替换', () => {
  const marked = `<w:document ${markup}><w:body><w:p><w:r><w:t>初始</w:t></w:r></w:p></w:body></w:document>`;
  const boxed = `<w:document ${markup}><w:body><w:p><w:r><w:t>□ 初始</w:t></w:r></w:p></w:body></w:document>`;
  const markedBytes = pack({'word/document.xml': marked});
  const boxedBytes = pack({'word/document.xml': boxed});
  const markedXml = textOf(fillForm(formOf(markedBytes, [['word/document.xml', at(marked, '初始'), 0, '合成选项', 'mark', 'multi']]), markedBytes, {}, ['合成选项']).bytes, 'word/document.xml');
  const boxedXml = textOf(fillForm(formOf(boxedBytes, [['word/document.xml', at(boxed, '□'), Buffer.byteLength('□'), '合成选项', 'box', 'multi']]), boxedBytes, {}, ['合成选项']).bytes, 'word/document.xml');
  assert.match(markedXml, /<w:t>☒<\/w:t><w:tab\/><w:t>初始<\/w:t>/);
  assert.equal((markedXml.match(/<w:t(?:\s[^>]*)?>/g) || []).length, (markedXml.match(/<\/w:t>/g) || []).length);
  assert.match(boxedXml, /<w:t>☒ 初始<\/w:t>/);
  assert.doesNotMatch(boxedXml, /<w:tab\/>/);
});

test('表格空单元格模式仍按原片段写入', () => {
  const sheet = '<worksheet><sheetData><c r="A1"><v></v></c></sheetData></worksheet>';
  const bytes = pack({'xl/worksheets/sheet1.xml': sheet});
  const xml = textOf(fillForm(formOf(bytes, [['xl/worksheets/sheet1.xml', at(sheet, '<v>'), 0, 'code', 'blankCell']], {ext: '.xlsx'}), bytes, {code: 'P-100'}, []).bytes, 'xl/worksheets/sheet1.xml');
  assert.match(xml, / t="inlineStr"><is><t>P-100<\/t><\/is><\/c><v>/);
});

async function formRequest(fields, file) {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.set(key, value);
  if (file) form.set('file', new Blob([file]), 'blank.docx');
  const response = new Response(form);
  const stream = Readable.from([Buffer.from(await response.arrayBuffer())]);
  stream.headers = {'content-type': response.headers.get('content-type')};
  return stream;
}

function harness(layouts) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'dm-sop-form-'));
  const filename = path.join(home, 'form-layouts.json');
  fs.writeFileSync(filename, JSON.stringify(layouts));
  const saved = [];
  const store = {activeRoot: () => 'synthetic-root', state: () => ({projects: [{id: 'p1', status: 'active', code: 'P-100', short_name: '简称', name: '合成项目'}]})};
  const workspace = {list: () => ({files: []}), saveForm: (project, name, body, digest) => { saved.push({project, name, body, digest}); return {id: 'ver-1', version: 1}; }};
  return {home, saved, api: sopForms(store, {list: () => [], bytes: () => { throw Error('不应读取知识库'); }}, workspace, filename)};
}

test('自定义字段可预览导出，留空跳过，且不能覆盖项目编号和名称', async t => {
  const doc = `<w:document ${markup}><w:body><w:p><w:r><w:t>编号：</w:t></w:r></w:p><w:p><w:r><w:t>名称：</w:t></w:r></w:p><w:p><w:r><w:rPr><w:rFonts w:ascii="Calibri"/><w:sz w:val="21"/></w:rPr><w:t>版本号：</w:t></w:r></w:p></w:body></w:document>`;
  const bytes = pack({'word/document.xml': doc});
  const slots = [
    ['word/document.xml', at(doc, '编号：') + Buffer.byteLength('编号：'), 0, 'code', 'text'],
    ['word/document.xml', at(doc, '名称：') + Buffer.byteLength('名称：'), 0, 'name', 'text'],
    ['word/document.xml', at(doc, '版本号：') + Buffer.byteLength('版本号：'), 0, 'doc_version', 'run']
  ];
  const enabled = formOf(bytes, slots, {id: 'on', name: '合成表单', fieldLabels: {doc_version: '版本号'}});
  const {home, saved, api} = harness([enabled, formOf(bytes, [], {id: 'off', name: '停用表', disabled: true})]);
  t.after(() => fs.rmSync(home, {recursive: true, force: true}));
  const listed = api.list('p1');
  assert.deepEqual(listed.map(item => item.id), ['on']);
  assert.deepEqual(listed[0].fields, ['code', 'name']);
  assert.deepEqual(listed[0].inputs, [{key: 'doc_version', label: '版本号'}]);
  const preview = await api.handle('p1', 'preview', await formRequest({template: 'on', choices: '[]', inputs: JSON.stringify({doc_version: 'V3'})}, bytes));
  assert.deepEqual(preview.changes.map(item => item.field), ['项目编号', '项目名称', '版本号']);
  await api.handle('p1', 'export', await formRequest({template: 'on', choices: '[]', inputs: JSON.stringify({doc_version: 'V3'}), approved: 'yes', digest: preview.digest}, bytes));
  const filled = textOf(saved[0].body, 'word/document.xml');
  assert.match(filled, /编号：P-100/);
  assert.match(filled, /名称：合成项目/);
  assert.match(filled, /<w:t xml:space="preserve">V3<\/w:t>/);
  assert.doesNotMatch(filled, /HACK/);
  const skipped = await api.handle('p1', 'preview', await formRequest({template: 'on', choices: '[]', inputs: JSON.stringify({doc_version: ''})}, bytes));
  assert.deepEqual(skipped.changes.map(item => item.field), ['项目编号', '项目名称']);
  await assert.rejects(api.handle('p1', 'preview', await formRequest({template: 'on', choices: '[]', inputs: JSON.stringify({code: 'HACK', doc_version: 'V3'})}, bytes)), /自定义字段不在模板允许范围/);
  await assert.rejects(api.handle('p1', 'preview', await formRequest({template: 'on', choices: '[]', inputs: JSON.stringify({name: 'HACK'})}, bytes)), /自定义字段不在模板允许范围/);
  await assert.rejects(api.handle('p1', 'preview', await formRequest({template: 'on', choices: '[]', inputs: JSON.stringify({doc_version: '坏\n值'})}, bytes)), /自定义字段含无效字符或长度超限/);
  await assert.rejects(api.handle('p1', 'preview', await formRequest({template: 'on', choices: '[]', inputs: '{'}, bytes)), /自定义字段格式无效/);
  await assert.rejects(api.handle('p1', 'preview', await formRequest({template: 'off', choices: '[]'})), /模板或项目位置已变更/);
});
