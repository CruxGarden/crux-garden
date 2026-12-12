import RFB from '@novnc/novnc';
const stage=document.querySelector('main'), screen=document.querySelector('#screen');
const launch=document.querySelector('#launch'), message=document.querySelector('#message');
let rfb;
launch.onclick=()=>{
  if (rfb) return;
  launch.disabled=true;
  launch.textContent='Starting…';
  const session=rfb=new RFB(screen,'ws://'+location.host+'/session',{wsProtocols:['binary']});
  session.scaleViewport=true;
  session.resizeSession=false;
  session.showDotCursor=false;
  session.addEventListener('connect',()=>{
    stage.classList.add('running');
    session.focus();
  });
  session.addEventListener('disconnect',()=>{
    stage.classList.remove('running');
    launch.disabled=false;
    message.textContent='Session ended. Each visit starts fresh.';
    launch.textContent='Start again';
    rfb=null;
  });
};
document.querySelector('#stop').onclick=()=>rfb?.disconnect();
document.querySelector('#focus').onclick=()=>{rfb?.sendKey(0x20,'Space');rfb?.focus();};
document.querySelector('#full').onclick=()=>document.fullscreenElement?document.exitFullscreen():screen.requestFullscreen();
