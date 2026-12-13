// Private demo. QEMU only listens on a per-session Unix domain socket.
import {spawn} from 'node:child_process';
import {readFileSync, mkdtempSync, copyFileSync, rmSync, statSync} from 'node:fs';
import {createServer} from 'node:http';
import net from 'node:net';
import {join, resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {WebSocketServer, createWebSocketStream} from 'ws';

const port = 8473;
const host = '127.0.0.1:' + port;
const disk = resolve(process.env.CRUX_DISK);
const fw = resolve(process.env.CRUX_EFI);
for (const path of [disk, join(fw,'OVMF_CODE.4m.fd'), join(fw,'OVMF_VARS.4m.fd')]) {
  if (!statSync(path).isFile() || path.includes(',')) throw Error('Expected regular file ' + path);
}
const pages = new Map();
for (const [url, path, mime] of [
  ['/', 'index.html', 'text/html; charset=utf-8'],
  ['/client.js', 'dist/client.js', 'text/javascript'],
  ['/mark.png', '../../../docs/projects/home/design/gyro-mark.png', 'image/png'],
  ['/outfit.woff2','../../../packages/garden-ui/fonts/Outfit-Regular.woff2','font/woff2'],
  ['/garamond.woff2','../../../packages/garden-ui/fonts/CormorantGaramond-Latin.woff2','font/woff2']
]) pages.set(url, [mime, readFileSync(path)]);
const server = createServer((req,res)=>{
  const asset = pages.get(req.url);
  if (req.headers.host !== host || req.method !== 'GET' || !asset) return res.writeHead(404).end();
  res.writeHead(200, {'Content-Type':asset[0], 'X-Frame-Options':'DENY',
    'Content-Security-Policy':"default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' ws://"+host+"; frame-ancestors 'none'"});
  res.end(asset[1]);
});
const wss = new WebSocketServer({noServer:true, maxPayload:262144});
let active = false;
server.on('upgrade',(req,socket,head)=>{
  if (req.headers.host !== host || req.headers.origin !== 'http://'+host || req.url !== '/session' || active) {
    socket.destroy(); return;
  }
  wss.handleUpgrade(req,socket,head,ws=>{
    active = true;
    const dir = mkdtempSync(join(tmpdir(),'crux-'));
    const vars = join(dir,'efi.fd'), name = join(dir,'vnc');
    copyFileSync(join(fw,'OVMF_VARS.4m.fd'),vars);
    const args = [
      '-machine','q35,accel=kvm','-cpu','host','-smp','8','-m','8192',
      '-nodefaults','-no-reboot','-display','none','-nic','none',
      '-drive','file='+join(fw,'OVMF_CODE.4m.fd')+',if=pflash,format=raw,unit=0,readonly=on',
      '-drive','file='+vars+',if=pflash,format=raw,unit=1',
      '-device','virtio-vga,xres=1280,yres=720','-device','virtio-rng-pci',
      '-device','qemu-xhci','-device','usb-tablet',
      '-drive','file='+disk+',if=none,id=live,format=raw,readonly=on',
      '-device','usb-storage,drive=live,bootindex=1','-vnc','unix:'+name
    ];
    if (process.env.QEMU_SHARE) args.unshift('-L',process.env.QEMU_SHARE);
    const vm = spawn('qemu-system-x86_64',args,{stdio:['ignore','ignore','inherit']});
    console.log('Starting ephemeral guest',vm.pid);
    let vnc, timer, retries = 0, ended = false;
    const stop = () => {
      if (ended) return;
      ended=true;
      clearTimeout(timer); clearTimeout(lifetime); clearInterval(ping);
      vnc?.destroy(); ws.terminate(); vm.kill('SIGTERM');
    };
    const lifetime = setTimeout(stop,20*60*1000);
    let online=true;
    const ping=setInterval(()=>{ if(!online) return stop(); online=false;ws.ping(); },15000);
    ws.on('pong',()=>{ online=true; });
    ws.on('close',stop).on('error',stop);
    vm.on('error',e=>{ console.error(e.message);stop(); });
    vm.on('close',()=>{
      stop(); active=false;
      rmSync(dir,{recursive:true,force:true});
      console.log('Session ended');
    });
    function connect(){
      if (ended) return;
      vnc=net.createConnection(name);
      const retry=()=>{ if (++retries>100) stop(); else timer=setTimeout(connect,100); };
      vnc.once('error',retry).once('connect',()=>{
        vnc.off('error',retry).on('error',stop).on('close',stop);
        const stream=createWebSocketStream(ws);
        stream.on('error',stop);
        vnc.pipe(stream).pipe(vnc);
      });
    }
    connect();
  });
});
for (const signal of ['SIGINT','SIGTERM']) process.once(signal,()=>{
  for (const ws of wss.clients) ws.terminate();
  server.close();
});
server.listen(port,'127.0.0.1',()=>console.log('Ready http://'+host));
