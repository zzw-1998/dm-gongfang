import fs from 'node:fs';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';

const allowed=new Set([
  '.gitignore','.githooks/pre-commit','LICENSE','README.md','PROJECT_HANDOFF.md','SECURITY.md','CHANGELOG.md','CONTRIBUTING.md','package.json','package-lock.json',
  '.github/workflows/ci.yml',
  'frontend/index.html','frontend/public/zongzi.png','frontend/src/main.jsx','frontend/src/core.jsx','frontend/src/styles.css',
  'integration/server.js','integration/data-root.js','integration/services.js','integration/ledger.js','integration/catalog.js','integration/files.js',
  'frontend/src/ledger.jsx','frontend/src/resources.jsx','test/development.test.js','scripts/Launcher.cs','scripts/build-launcher.ps1',
  'scripts/package.ps1','scripts/demo.mjs','scripts/zongzi.ico','scripts/audit-source.mjs','test/core.test.js','test/workbench.test.js',
  'integration/workflow.js','frontend/src/workflow.jsx','frontend/src/workflow-files.js','scripts/step-template.mjs','test/workflow.test.js',
  'integration/workspace.js','frontend/src/workspace.jsx','frontend/src/api-panel.jsx','frontend/src/date-field.jsx','test/workspace.test.js',
  'integration/backup.js','integration/plugin-host.js','integration/plugin-contract.js','integration/plugin-trust.json','integration/plugin-archive.js','integration/runs.js',
  'frontend/src/backup-panel.jsx','scripts/stage-first-party.mjs','test/plugins.test.js','test/backup.test.js',
  'integration/job-isolation.js','integration/plugin-runner.mjs','frontend/src/artifact-review.jsx','frontend/src/review-context.jsx','test/artifacts.test.js'
]);
for(const name of ['test/knowledge.test.js','integration/knowledge.js','integration/knowledge-codecs.js','integration/knowledge-adapters.js','scripts/build-knowledge.mjs','frontend/src/knowledge.jsx'])allowed.add(name);
for(const name of ['integration/review.js','integration/mcp.js','frontend/src/mcp-panel.jsx','test/review.test.js','test/mcp.test.js'])allowed.add(name);
allowed.add('scripts/audit-release.mjs');
for(const name of ['frontend/src/overview.jsx','frontend/src/overview-data.js','frontend/src/glass.css','test/overview.test.js'])allowed.add(name);
for(const name of ['frontend/src/workspace-chat.jsx','frontend/src/icon.jsx'])allowed.add(name);
for(const name of ["integration/clinical-policy.js","integration/proxy.js","integration/crf-intake.js","integration/crf-intake.py","integration/sop-forms.js","integration/form-layouts.json","integration/knowledge-batch.js","frontend/src/batch-library.jsx","frontend/src/crf-intake.jsx","frontend/src/clinical-safety.jsx","frontend/src/sop-forms.jsx","test/clinical.test.js","test/sop-forms.test.js"])allowed.add(name);
for(const file of ["frontend/src/workflow-packs.jsx","frontend/src/model-picker.jsx","integration/workflow-presets.js","test/presets-models.test.js"])allowed.add(file);
for(const name of ['integration/local-desks.js','frontend/src/local-desks.jsx','test/local-desks.test.js','test/public-ready.test.js'])allowed.add(name);
for(const name of ['frontend/src/roster-prep.jsx','frontend/src/roster-match.js','frontend/src/roster-xlsx.js','test/roster-prep.test.js'])allowed.add(name);
allowed.add('frontend/src/ui-feedback.jsx');
for(const name of ['integration/qc.js','frontend/src/qc.jsx','test/qc.test.js'])allowed.add(name);
for(const name of ['integration/layout.js','integration/components.js','test/layout.test.js'])allowed.add(name);
for(const shot of ['01-overview.png','02-milestones.png','03-ai-guardrail.png','04-draft-review.png','05-knowledge-base.png','06-addons.png'])allowed.add('docs/screenshots/'+shot);
const images=new Map([
  ['frontend/public/zongzi.png',['d6393756b83afdc1cde888c0f66dce6360e449bf4d736fb92c153c8187bede61','24bdac422c767d3bbc05e2e3b12b27189c00d3a5cb2e2e8aa909055182b858cf','ad5586b265ac61ad7828eb672dea8ceac8021a01b24ecda96cf2a91f5541be4c']],
  ['scripts/zongzi.ico',['01af37c6b08625ebd22e5f6a664825c1c42cd844c57aed0eddb6bcdae39c0442','ce287cde15b90dc7b07c2812764f55a5fecfb195c902311c92d6cf6e157c025e']],
  ['docs/screenshots/01-overview.png',['e48e573039567de23d115f7546c190aff06134fbf2f37cc2b76b34a8f8c7623f']],
  ['docs/screenshots/02-milestones.png',['ef3d0ecbdc1efaa58bcac1471701ca370c7532c617f7def5e6dcc2b01d9dfb2a']],
  ['docs/screenshots/03-ai-guardrail.png',['7c0c3709f1d6b608d6f40d3e7e8c11079bac2412f2e968cd664ca00edf327ec7']],
  ['docs/screenshots/04-draft-review.png',['e404475c008cc1f6cec8f6fab2911e847191f1843f988fc3603ee4d5f4976fd3']],
  ['docs/screenshots/05-knowledge-base.png',['cb8e4cbc735422c8e6a5d5ec6550a421bb8d3842a76525e3c991d2e9179e76bd']],
  ['docs/screenshots/06-addons.png',['577492f3160ce3a751db8c65233210c5beef8141ca8dee2839e9593ecae1a45a']]
]);
const markers=process.env.DM_RELEASE_DENYLIST ? fs.readFileSync(process.env.DM_RELEASE_DENYLIST,'utf8').split(/\r?\n/).filter(Boolean) : [];
function git(...args){return execFileSync('git',args,{maxBuffer:8*1024*1024});}
function inspectText(text,where){
  if(markers.some(term=>text.includes(term)) || /(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|sk-[A-Za-z0-9_-]{24,}|[A-Z]:[\\/](?:Users|Documents and Settings)[\\/][^\s/\\]+)/i.test(text))throw Error('发现待复核内容：'+where);
}
const verified=new Set();
function inspect(mode,oid,name){
  if((staged && name === "integration/form-layouts.json") || !allowed.has(name)||!['100644','100755'].includes(mode)) throw Error('未核准的发布路径：'+name);
  const key=oid+' '+name;if(verified.has(key))return;
  const size=Number(git('cat-file','-s',oid).toString());if(size>1024*1024)throw Error('源码文件超过上限：'+name);
  const bytes=git('cat-file','blob',oid);
  if(images.has(name)){
    const [current,...previous]=images.get(name);
    const digest=createHash('sha256').update(bytes).digest('hex');
    if(digest!==current&&(staged||!previous.includes(digest)))throw Error('图标更改后需重新核准：'+name);
  }else{
    if(bytes.includes(0))throw Error('未经核准的二进制文件：'+name);
    inspectText(bytes.toString('utf8'),name);
  }
  verified.add(key);
}
const staged=process.argv.includes('--staged');
const revisions=staged?['index']:git('rev-list','--all').toString().trim().split(/\s+/).filter(Boolean);
if(!revisions.length)throw Error('没有待验提交。');
for(const ref of revisions){
  const rows=(staged?git('ls-files','--stage','-z'):git('ls-tree','-r','-z',ref)).toString('utf8').split('\0').filter(Boolean);
  for(const row of rows){
    const sep=row.indexOf('\t'),parts=row.slice(0,sep).split(' ');
    if(staged&&parts[2]!=='0')throw Error('暂存区存在未合并内容。');
    inspect(parts[0],parts[staged?1:2],row.slice(sep+1));
  }
  if(!staged)inspectText(git('show','-s','--format=%B',ref).toString(),'提交说明');
}
if(!staged)inspectText(git('for-each-ref','--format=%(refname) %(contents:subject)','refs/tags').toString(),'标签说明');
console.log('核准的文件版本数：'+verified.size+'，检查范围：'+(staged?'暂存区':revisions.length+' 个可达提交'));
