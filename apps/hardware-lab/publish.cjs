#!/usr/bin/env node
// Adapted from the verified Launchpad publisher. Credentials remain in memory.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const root = __dirname;
const configPath = path.join(root, 'crux/deployment.json');
const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
const html = fs.readFileSync(path.join(root, 'index.html'));
const digest = crypto.createHash('sha256').update(html).digest('hex');
const args = new Set(process.argv.slice(2));
if ([...args].some(arg => !['--dry-run','--verify-only','--hold'].includes(arg))) throw Error('Supported flags: --dry-run, --verify-only, --hold');
if(config.apiBase !== 'https://api.crux.garden') throw Error('Unexpected API destination');
if(!html.includes(Buffer.from('</head>'))) throw Error('Explicit HTML head required');
function saveConfig() {
  fs.writeFileSync(configPath + '.tmp', JSON.stringify(config, null, 2) + '\n');
  fs.renameSync(configPath + '.tmp', configPath);
}
let credentials = null;
async function request(endpoint, {body, method = 'GET', token, origin, form, allow404 = false} = {}) {
  const headers = {};
  if (token) headers.Authorization = 'Bearer ' + token;
  if (origin) headers.Origin = origin;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const response = await fetch(config.apiBase + endpoint, {method, headers,
    body: form || (body === undefined ? undefined : JSON.stringify(body)), redirect: 'error',
    signal: AbortSignal.timeout(form ? 120000 : 30000)});
  if (response.status === 404 && allow404) return null;
  const raw = await response.text();
  let value;
  try { value = raw ? JSON.parse(raw) : null; } catch { throw Error('API returned an unreadable response (' + response.status + ')'); }
  if (!response.ok) {
    const error = Error('API ' + response.status + ': ' + (value?.message || value?.error || response.statusText));
    error.status = response.status;
    throw error;
  }
  return value;
}
async function owner(endpoint, options = {}) {
  try { return await request(endpoint, {...options, token: credentials.accessToken}); }
  catch (error) {
    if (error.status !== 401) throw error;
    credentials = await request('/auth/token', {method: 'POST', body: {refreshToken: credentials.refreshToken}});
    return request(endpoint, {...options, token: credentials.accessToken});
  }
}
function hiddenLine(prompt) {
  process.stdout.write(prompt + '\n');
  return new Promise((resolve, reject) => {
    let value = '';
    const wasRaw = process.stdin.isRaw;
    if (process.stdin.isTTY) process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.setEncoding('utf8');
    const done = () => {
      process.stdin.off('data', receive);
      if (process.stdin.isTTY) process.stdin.setRawMode(Boolean(wasRaw));
      process.stdin.pause();
    };
    function receive(chunk) {
      for (const char of chunk) {
        if (char === '\u0003') { done(); reject(Error('Cancelled')); return; }
        if (char === '\r' || char === '\n') { done(); resolve(value.trim()); return; }
        if (char === '\u007f' || char === '\b') value = value.slice(0, -1);
        else value += char;
      }
    }
    process.stdin.on('data', receive);
  });
}
async function verify() {
  const deadline = Date.now() + 6 * 60 * 1000;
  while (true) {
    const response = await fetch(config.publishedUrl + '?verify=' + Date.now(), {cache:'no-store', signal:AbortSignal.timeout(30000)});
    const actual = (await response.text()).replace(/<script data-crux-inject>[\s\S]*?<\/script>\n/, '');
    if(response.ok && Buffer.from(actual).equals(html)) break;
    if(Date.now() >= deadline) throw Error('Published HTML does not match this build. Retry --verify-only; do not create another Crux.');
    console.log('Waiting for route cache to serve this build…');
    await new Promise(resolve=>setTimeout(resolve,15000));
  }
  const page = await fetch(config.gardenUrl, {signal:AbortSignal.timeout(30000)});
  if(!page.ok) throw Error('Garden page returned ' + page.status);
  config.lastVerifiedAt = new Date().toISOString(); config.deliveryStatus='verified'; saveConfig();
  console.log('Exact published HTML and Garden page verified: '+config.gardenUrl);
}
async function main() {
  console.log(JSON.stringify({title:config.title,slug:config.slug,cruxId:config.cruxId||null,bytes:html.length,sha256:digest},null,2));
  if(args.has('--dry-run')) return;
  if(args.has('--verify-only')) {if(!config.cruxId) throw Error('No Crux has been published'); return verify();}
  await request('/auth/code',{method:'POST',body:{email:config.publisherEmail}});
  const code=await hiddenLine('Publisher code sent to '+config.publisherEmail+'. Paste complete code (input hidden):');
  credentials=await request('/auth/login',{method:'POST',body:{email:config.publisherEmail,code}});
  const profile=await owner('/auth/profile');
  if(profile.email?.toLowerCase()!==config.publisherEmail.toLowerCase()) throw Error('Publisher identity mismatch');
  if(args.has('--hold') && await hiddenLine('Authenticated. Enter publish after checks pass, or exit:')!=='publish') return;
  let crux;
  if(config.cruxId) crux=await owner('/cruxes/'+config.cruxId);
  else {
    if(await owner('/cruxes/'+encodeURIComponent(config.slug),{allow404:true})) throw Error('Slug already exists: verify its identity and record its ID before retrying.');
    crux=await owner('/cruxes',{method:'POST',body:{slug:config.slug,title:config.title,description:'Guided case-design experiments with manual temperature measurements, trial notebooks and CSV export.',data:'',type:'text',kind:'webapp',visibility:'unlisted',discoverable:false}});
    config.cruxId=crux.id;
    config.publishedUrl='https://'+crux.id+'.publish.crux.garden/';
    saveConfig();
  }
  const form=new FormData();
  form.append('files',new Blob([html],{type:'text/html'}),'index.html');
  form.append('meta',JSON.stringify([{path:'index.html',type:'artifact',kind:'file'}]));
  const before=crux.meta?.publishedVersion||0;
  try { crux=await owner('/cruxes/'+config.cruxId+'/publish',{method:'POST',form}); }
  catch(error) {const current=await owner('/cruxes/'+config.cruxId).catch(()=>null);if((current?.meta?.publishedVersion||0)>before)crux=current;else throw error;}
  Object.assign(config,{lastPublishedVersion:crux.meta?.publishedVersion,lastPublishedAt:crux.meta?.publishedAt,publicationStorageId:crux.meta?.publishStorageId,htmlSha256:digest,files:['index.html'],deliveryStatus:'pending-verification'});
  delete config.lastVerifiedAt; saveConfig();
  console.log('Published version '+config.lastPublishedVersion+': '+config.gardenUrl);
  await verify();
}
main().catch(error=>{console.error(error.message);process.exitCode=1}).finally(()=>{credentials=null});
