// Editable SVG source for the static guide. Run after changing these drawings.
// No runtime dependencies or external images; publishing still uploads only index.html.
const fs = require('node:fs');
const path = require('node:path');
const esc = value => String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;');
const ink='#293d34', green='#49725d', pale='#e9efe6', gold='#aa7940', warm='#e8d7b7', line='#98aa9b';
const rect=(x,y,w,h,fill='none',stroke=line,rx=4)=>`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${rx}" fill="${fill}" stroke="${stroke}" stroke-width="2"/>`;
const text=(x,y,s,size=16,anchor='start',color=ink)=>`<text x="${x}" y="${y}" font-size="${size}" text-anchor="${anchor}" fill="${color}">${esc(s)}</text>`;
const pathD=(d,color=green,dash='')=>`<path d="${d}" fill="none" stroke="${color}" stroke-width="2.5" ${dash?`stroke-dasharray="${dash}"`:''}/>`;
const arrow=(x1,y1,x2,y2,color=green)=>{const a=Math.atan2(y2-y1,x2-x1),r=8;return pathD(`M${x1} ${y1}L${x2} ${y2}`,color)+pathD(`M${x2-r*Math.cos(a-.5)} ${y2-r*Math.sin(a-.5)}L${x2} ${y2}L${x2-r*Math.cos(a+.5)} ${y2-r*Math.sin(a+.5)}`,color)};
const circle=(x,y,r,fill='none',stroke=green)=>`<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}" stroke="${stroke}" stroke-width="2"/>`;
const fan=(x,y,size=48)=>`<g transform="translate(${x},${y}) scale(${size/48})">${rect(0,0,48,48,pale,green)}${circle(24,24,19)}${circle(24,24,5,green)}${pathD('M24 5V43 M5 24H43 M11 11L37 37 M11 37L37 11',green)}</g>`;
const block=(x,y,w=48,h=30)=>rect(x,y,w,h,warm,gold)+pathD(`M${x} ${y+8}H${x+w}`,gold);
const probe=(x,y,label,tip=null)=>rect(x,y,66,34,'white',green)+text(x+33,y+23,label,15,'middle')+pathD(tip?`M${x+33} ${y+34}V${y+45}L${tip.x} ${tip.y}`:`M${x+33} ${y+34}v22h24`)+circle(tip?tip.x:x+59,tip?tip.y:y+56,3,green);
const dims=(x1,y,x2,label)=>pathD(`M${x1} ${y-5}v10 M${x2} ${y-5}v10 M${x1} ${y}H${x2}`,gold)+text((x1+x2)/2,y-9,label,16,'middle');
function rig(x=70,y=55,w=280,h=110,{top=false,obstacle=false,guide=false,flow=true,on=true,labels=true}={}) {
 let s=rect(x,y,w,h,pale,green)+fan(x-18,y+h/2-24)+block(x+w*.56,y+h*.6);
 if(labels)s+=text(x+w*.56+24,y+h*.6+23,'block',13,'middle');
 if(top){s+=rect(x+w-65,y-4,48,8,'white',green)+(labels?text(x+w-14,y-14,'outlet',14,'start'):'');s+=rect(x+w-6,y+h/2-22,12,44,warm,gold)+pathD(`M${x+w-6} ${y+h/2-22}l12 44 M${x+w+6} ${y+h/2-22}l-12 44`,gold);}
 else s+=rect(x+w-4,y+h/2-22,8,44,'white',green);
 if(obstacle) s+=rect(x+w*.35,y+30,14,h-45,warm,gold);
 if(guide) s+=pathD(`M${x+45} ${y+10}L${x+120} ${y+5}L${x+210} ${y+30}`,gold);
 if(flow&&on&&guide){s+=pathD(`M${x+20} ${y+h/2}L${x+75} ${y+20}H${x+120}`);s+=arrow(x+120,y+20,x+w*.80,y+h/2);s+=arrow(x+w*.80,y+h/2,x+w+26,y+h/2);}
 else if(flow&&on){s+=arrow(x+20,y+h/2,x+w*.27,y+h/2);s+=top?arrow(x+w*.80,y+h*.50,x+w*.80,y-17):arrow(x+w*.80,y+h/2,x+w+26,y+h/2);}
 return s;
}
const sheet=(x,y,w=150,h=120,title='Record')=>rect(x,y,w,h,'white',line)+text(x+12,y+26,title,16)+pathD(`M${x+12} ${y+40}h${w-24} M${x+12} ${y+64}h${w-24} M${x+12} ${y+88}h${w-24}`,line);
function schedule(labels=['A','B']) {const seq=labels.length===2?['A','B','B','A','A','B']:['A','B','C','B','C','A','C','A','B'];let s=text(220,36,'Three trials per configuration',19,'middle');const size=labels.length===2?52:37,gap=7,start=(440-seq.length*(size+gap)+gap)/2;seq.forEach((v,i)=>{s+=rect(start+i*(size+gap),75,size,48,v==='A'?pale:v==='B'?warm:'white',line)+text(start+i*(size+gap)+size/2,106,v,18,'middle')});return s+text(220,154,'Reset and match the start each time',16,'middle')+text(220,187,'Example order - record your actual order',14,'middle');}
function compare(labels=['A','B']) {let s=text(220,28,'Your five-minute results',18,'middle');const cols=[30,155,275];s+=text(cols[0],63,'Case')+text(cols[1],63,'Mean ΔT')+text(cols[2],63,'Min - max');labels.forEach((l,i)=>{const y=93+i*31;s+=text(cols[0],y,l)+pathD(`M155 ${y}h75 M275 ${y}h115`,line)});return s+text(220,202,'Compare the averages AND the variation',15,'middle');}
function panels() {let s='';['Open','Mesh','Slots'].forEach((v,i)=>{let x=22+i*141;s+=rect(x,55,114,105,pale,green)+rect(x+12,68,90,78,'white',green)+text(x+57,35,`${'ABC'[i]} · ${v}`,16,'middle');if(i===1){for(let k=0;k<6;k++)s+=pathD(`M${x+12+k*18} 68v78 M${x+12} ${68+k*15}h90`,line)}if(i===2){s+=rect(x+12,68,90,78,pale,green);for(let k=0;k<4;k++)s+=rect(x+20,76+k*17,74,8,'white',green,0)}});return s+text(220,191,'Same panel outline ≠ same free area',15,'middle');}
function layoutPair() {return text(113,26,'A · Side outlet',16,'middle')+text(327,26,'B · Top outlet',16,'middle')+`<g transform="translate(0,30) scale(.58)">${rig(65,60,230,120,{labels:false})}</g><g transform="translate(220,30) scale(.58)">${rig(50,60,230,120,{top:true,labels:false})}</g>`+text(220,177,'Sketch where you expect air to travel',16,'middle')+text(220,203,'Arrows are predictions, not measurements',14,'middle');}
const visuals={};
const add=(id,caption,draw)=>visuals[id]={caption,draw};
add('s1-step0','Match the fan, guards, 5 V supply and probes before assembly.',fan(25,44,58)+text(54,130,'Guarded fan',15,'middle')+rect(130,50,80,46,'white',green)+text(170,78,'5 V USB',16,'middle')+text(170,130,'Rated supply',15,'middle')+probe(265,45,'Probe 1')+probe(345,45,'Probe 2')+block(165,159,85,31)+text(275,181,'Smooth block',15));
add('s1-step1','Build a shell with removable panels; leave access from above.',rig(90,90,250,95,{flow:false})+rect(90,28,250,18,'white',green)+arrow(215,80,215,51)+text(215,21,'Removable lid',16,'middle')+text(220,212,'Tape or tab the joints',16,'middle'));
add('s1-step2','Compare both probes in the same stable room air.',probe(55,45,'Probe 1')+probe(165,45,'Probe 2')+pathD('M100 126H240',line,'4 5')+text(145,155,'Side by side',16,'middle')+sheet(285,35,125,132,'Record offset')+text(220,202,'Wait for stable readings; keep sensors apart',15,'middle'));
add('s1-step3','Record actual outer and inner sizes, plus component positions.',rect(70,65,240,110,pale,green)+rect(84,79,212,82,'white',line)+block(215,119)+fan(48,93,40)+dims(70,48,310,'Outside width')+dims(91,106,288,'Inside width')+arrow(338,123,254,134)+text(342,106,'Mark',14)+text(342,125,'probe',14)+text(342,144,'spot',14)+text(220,206,'Also record height, depth and panel thickness',15,'middle'));
add('s2-step0','Keep the fan, block, probes and opposing outlet in the same places.',rig()+text(220,26,'One rig for both conditions',18,'middle')+text(220,211,'Only the fan power changes',16,'middle'));
add('s2-step1','A: leave the fan installed and unplugged; keep both vents open.',rig(85,57,250,110,{on:false})+text(220,28,'A · Fan OFF',18,'middle')+pathD('M66 112H27V177H65')+rect(65,169,20,15,'white',green)+pathD('M86 172h9 M86 180h9')+text(108,185,'USB unplugged',15)+text(220,214,'No forced airflow; vents stay open',15,'middle'));
add('s2-step2','B: power the same guarded fan with its rated 5 V USB supply.',rig(85,57,250,110)+text(220,28,'B · Fan ON',18,'middle')+pathD('M66 112H27V187H112')+rect(112,173,100,30,'white',green)+text(162,194,'5 V USB',16,'middle')+text(335,201,'3 trials',16,'middle'));
add('s2-step3','Fill in the mean and range from your own matched trials.',compare());
add('s3-step0','Move only the outlet; cover the unused side opening.',rig(70,70,280,110,{top:true})+text(220,26,'B · Top outlet',18,'middle')+arrow(395,162,356,130,gold)+text(370,185,'Solid',14)+text(370,202,'cover',14));
add('s3-step1','Draw both expected routes before collecting results.',layoutPair());
add('s3-step2','Alternate layouts and restore the same starting conditions.',schedule());
add('s3-step3','Choose using repeat measurements; an unclear result is valid.',compare()+text(24,177,'A: side    B: top',15));
add('s4-step0','Open, mesh and slots: measure free area and match it where practical.',panels());
add('s4-step1','Count the holes, not the solid material, when estimating free area.',rect(35,55,170,110,pale,green)+[0,1,2,3].map(i=>rect(55,70+i*22,130,12,'white',green,0)).join('')+dims(55,45,185,'Slot length')+text(245,76,'Free area',18)+text(245,108,'= slot count',16)+text(245,135,'× slot length',16)+text(245,162,'× slot width',16)+text(220,205,'Write your prediction before the trials',15,'middle'));
add('s4-step2','Use three trials each for open, mesh and slotted panels.',schedule(['A','B','C']));
add('s4-step3','Use your results alongside the practical design trade-offs.',compare(['A','B','C']));
add('s5-step0','Secure a dummy obstacle; keep the fan and block clear.',rig(75,60,280,110,{obstacle:true,flow:false})+text(220,26,'Top view · obstacle only',18,'middle')+arrow(180,197,180,155,gold)+text(95,216,'Record size and position',15));
add('s5-step1','Add a secured guide to route air around the obstacle.',rig(75,60,280,110,{obstacle:true,guide:true})+text(220,26,'Top view · obstacle + guide',18,'middle')+arrow(245,43,195,65,gold)+text(260,47,'Guide',15)+text(220,212,'Predicted route; keep both vents open',15,'middle'));
add('s5-step2','A: clear path. B: obstacle only. C: obstacle plus guide.',schedule(['A','B','C']));
add('s5-step3','Compare all three conditions; test whether the guide helped.',compare(['A','B','C']));
add('s6-step0','Bring the chosen layout and its measurements forward together.',`<g transform="translate(-5,26) scale(.65)">${rig(55,55,250,120,{labels:false})}</g>`+sheet(245,48,155,120,'Evidence')+text(322,105,'Trials + limits',14,'middle')+text(220,208,'Use the strongest supported design',16,'middle'));
add('s6-step1','Measure the compact shell and check access and clearances.',rect(104,65,200,120,pale,green)+rect(104,31,200,15,'white',green)+arrow(204,60,204,49)+fan(80,101)+block(220,131)+dims(104,211,304,'203 mm outside target')+text(326,58,'Lift-off',15)+text(326,79,'lid',15)+arrow(335,91,301,46)+text(210,97,'Measure inside',14,'middle'));
add('s6-step2','Compare the two shells using matched trials; record other changes.',rect(38,60,145,110,pale,green)+rect(248,85,118,85,pale,green)+text(110,40,'A · Larger',16,'middle')+text(307,62,'B · Compact',16,'middle')+fan(25,105,35)+fan(235,108,35)+block(122,133,35,23)+block(310,133,35,23)+text(220,207,'Same fan and block; three trials per case',15,'middle'));
add('s6-step3','Present the case, drawings, repeated results and remaining questions.',sheet(20,50,120,120,'Drawings')+sheet(159,50,120,120,'Results')+sheet(298,50,120,120,'Review')+text(80,111,'Dimensions',14,'middle')+text(219,111,'Mean + range',14,'middle')+text(358,111,'Trade-offs',14,'middle')+text(220,207,'Show what the evidence supports',16,'middle'));
// Construction details sit beside the four original assembly instructions.
add('build-1','Base + four walls + removable lid; allow for panel thickness.',rect(110,88,220,96,pale,green)+rect(110,33,220,16,'white',green)+arrow(220,80,220,54)+text(220,24,'Lid',16,'middle')+text(220,123,'Four walls',18,'middle')+text(220,164,'Base',16,'middle')+text(220,213,'Keep replaceable panels accessible',15,'middle'));
add('build-2','Unplug first. Align the panel opening and fasten both guards with the fan.',text(220,28,'Exploded mounting view',18,'middle')+rect(35,70,65,85,'none',green)+pathD('M45 80L90 145 M45 145L90 80')+fan(125,80,65)+rect(218,62,28,18,pale,green,0)+rect(218,145,28,17,pale,green,0)+rect(278,70,65,85,'none',green)+pathD('M288 80L333 145 M288 145L333 80')+pathD('M20 81H365 M20 143H365',line,'5 5')+text(66,183,'Guard',15,'middle')+text(156,183,'Fan',15,'middle')+text(231,183,'Panel',15,'middle')+text(310,183,'Guard',15,'middle')+text(220,212,'Use matching hardware and both guards',15,'middle'));
add('build-3','Keep the outlet opposite the inlet and leave a generous opening.',rig()+text(83,31,'Intake',16,'middle')+text(353,31,'Outlet',16,'middle')+text(220,214,'Outlet free area ≥ fan cutout area',16,'middle'));
add('build-4','Support the block securely and mark the surface-probe contact.',rect(70,165,290,12,pale,green)+rect(150,135,23,29,'white',green)+rect(259,135,23,29,'white',green)+block(138,85,157,50)+probe(40,31,'Probe',{x:170,y:85})+text(220,67,'Dry block',16,'middle')+text(220,209,'Stable insulating spacers; air around block',15,'middle'));
// These six diagrams accompany the shared protocol in every session and reference.
add('protocol-1','Sketch the configuration and record the conditions before each run.',`<g transform="translate(-10,20) scale(.65)">${rig(70,55,280,110,{labels:false})}</g>`+sheet(255,30,150,145,'Run record')+text(267,83,'Room °C',15)+text(267,108,'Probe IDs',15)+text(267,134,'Vent + fan',15)+text(220,208,'Use the same positions and instruments',15,'middle'));
add('protocol-2','At a separate sink: warm gently, then dry completely before setup.',rect(20,72,110,75,pale,green)+pathD('M25 103Q40 93 55 103T85 103T125 103')+block(53,113,44,25)+text(75,49,'Water ≤40°C',16,'middle')+arrow(141,115,174,115)+rect(190,85,88,65,'white',line)+block(207,101,53,28)+text(234,49,'Dry fully',16,'middle')+arrow(290,115,322,115)+block(348,96,60,35)+text(373,49,'Check',16,'middle')+text(220,191,'No moisture; block surface ≤40°C',16,'middle')+text(220,214,'Keep water away from electrical equipment',14,'middle'));
add('protocol-3','Return the dry block and contact probe to their marked positions.',rect(30,75,185,100,pale,green)+block(123,123,55,30)+probe(42,25,'Block',{x:149,y:123})+text(240,70,'Match starting ΔT',17)+text(240,105,'Block °C − room °C',15)+text(240,141,'Close the lid',16)+text(220,211,'Same contact point, support and transfer time',15,'middle'));
add('protocol-4','Start together; record block and room temperatures at every time.',circle(57,91,31)+pathD('M57 66V91L76 102')+text(57,146,'Timer',16,'middle')+rect(120,39,290,128,'white',line)+text(137,67,'min',15)+text(205,67,'Room °C',15)+text(311,67,'Block °C',15)+pathD('M120 79H410 M120 117H410 M189 39V167 M297 39V167',line)+text(146,104,'0',16)+text(146,146,'1…',16)+text(220,203,'0, 1, 2, 3, 4, 5, 7 and 10 minutes',16,'middle'));
add('protocol-5','Unplug, reset to room temperature and repeat matched trials.',text(220,31,'Between every run',18,'middle')+rect(25,62,113,54,pale,green)+text(81,94,'Unplug',17,'middle')+arrow(144,89,166,89)+rect(174,62,113,54,pale,green)+text(231,94,'Reset',17,'middle')+arrow(294,89,316,89)+rect(324,62,91,54,pale,green)+text(369,94,'Repeat',17,'middle')+text(220,153,'At least 3 trials per configuration',16,'middle')+text(220,185,'Flag runs outside your agreed limits',15,'middle')+text(220,211,'Keep the data and record why you rerun',14,'middle'));
add('protocol-6','Calculate block minus room temperature, then compare mean and range.',text(220,35,'For each included trial',18,'middle')+rect(28,63,115,48,warm,gold)+text(85,93,'Block °C',17,'middle')+text(163,93,'−',22,'middle')+rect(183,63,115,48,pale,green)+text(240,93,'Room °C',17,'middle')+text(319,93,'=',22,'middle')+text(381,93,'ΔT',22,'middle')+text(220,155,'At 5 min → mean + min/max for each setup',15,'middle')+text(220,189,'Small differences may be inconclusive',15,'middle'));
function figure(id) {const v=visuals[id];if(!v)throw Error('Missing visual '+id);return `<figure class="step-visual" data-visual="${id}"><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 440 230" role="img" aria-label="${esc(v.caption)}" style="font-family:Arial,sans-serif"><title>${esc(v.caption)}</title>${v.draw}</svg><figcaption>${esc(v.caption)}</figcaption></figure>`}
const css=`
/* Step illustrations: embedded vectors stay sharp offline and on paper. */
.visual-task { display:grid; grid-template-columns:minmax(0,1fr) minmax(0,1.15fr); border:1px solid var(--line); border-radius:8px; overflow:hidden; background:var(--card); align-items:center; }
.visual-task .task { border:0; border-radius:0; background:transparent; padding:18px; }
.visual-task:has(input:checked) { background:#e8eee2; }
.step-visual { min-width:0; margin:0; padding:12px; background:#f8faf5; color:#293d34; }
.step-visual svg { width:100%; height:auto; display:block; }
.step-visual figcaption { font-size:.84rem; line-height:1.5; padding:6px 4px 2px; }
.visual-task .step-visual { border-left:1px solid var(--line); }
.step .step-visual, .protocol-visual .step-visual { margin-top:12px; border:1px solid var(--line); border-radius:5px; max-width:480px; }
@media(max-width:720px) { .visual-task { grid-template-columns:1fr; } .visual-task .step-visual { border-left:0; border-top:1px solid var(--line); } }
@media print { .visual-task { display:block; break-inside:avoid; } .visual-task .task { padding:3mm; } .visual-task .step-visual { border-left:0; border-top:1px solid var(--line); max-width:100mm; margin:auto; padding:2mm; } .step-visual { break-inside:avoid; print-color-adjust:exact; -webkit-print-color-adjust:exact; } .step-visual figcaption { font-size:9pt; } .step .step-visual, .protocol-visual .step-visual { max-width:100mm; } .protocol-visual { break-inside:avoid; } .reference:has(.protocol-visual) { break-before:page; } .grid:has(.step .step-visual) { display:block; } .grid:has(.step .step-visual) > .card { margin-bottom:4mm; } .reference:has(.protocol-visual), .card:has(.protocol-visual), .card:has(.step .step-visual) { break-inside:auto; } }
`;
const file=path.join(__dirname,'index.html'); let html=fs.readFileSync(file,'utf8');
// Remove generated content first, making regeneration safe and repeatable.
html=html.replace(/(?:<!-- step-visual-css -->|\/\* step-visual-css \*\/)[\s\S]*?(?:<!-- end-step-visual-css -->|\/\* end-step-visual-css \*\/)/g,'');
html=html.replace(/<figure class="step-visual"[\s\S]*?<\/figure>/g,'');
html=html.replace(/<div class="visual-task">(<label class="task">[\s\S]*?<\/label>)<\/div>/g,'$1');
html=html.replace(/<li class="protocol-visual">/g,'<li>');
html=html.replace(/\s*<\/style>/,`\n/* step-visual-css */${css}/* end-step-visual-css */\n</style>`);
let count=0;
html=html.replace(/<label class="task"><input type="checkbox" data-key="(s[1-6]-step[0-3])">[\s\S]*?<\/label>/g,(label,id)=>{count++;return `<div class="visual-task">${label}${figure(id)}</div>`});
if(count!==24)throw Error('Expected 24 session steps, got '+count);
let build=0;
html=html.replace(/(<div class="step"><b>[1-4]<\/b><div><h3>[\s\S]*?<\/p>)(<\/div><\/div>)/g,(all,start,end)=>{build++;return start+figure('build-'+build)+end});
if(build!==4)throw Error('Expected 4 construction steps, got '+build);
let protocols=0;
html=html.replace(/(<h3>Use the same method every time<\/h3><ol>)([\s\S]*?)(<\/ol>)/g,(all,start,body,end)=>{let n=0;body=body.replace(/<li>([\s\S]*?)<\/li>/g,(li,content)=>`<li class="protocol-visual">${content}${figure('protocol-'+(++n))}</li>`);if(n!==6)throw Error('Expected six protocol steps');protocols++;return start+body+end});
// Align the older Session 5 reference label with the actual A/B/C trial names.
html=html.replace(/(id="session-5"[\s\S]*?)C\. Obstructed path/, '$1B. Obstructed path');
html=html.replace(/(id="session-5"[\s\S]*?)Layout C airflow redirected by an obstacle/, '$1Layout B airflow redirected by an obstacle');
html=html.replace('Use the purchasing checklist below. Confirm fan, guards, power adapter and probe compatibility.','Use the equipment checklist above. Confirm fan, guards, power adapter and probe compatibility.');
html=html.replaceAll('Schematic reference · airflow arrows show predicted paths.', 'Schematics, not to scale · airflow arrows show predicted paths.');
html=html.replaceAll('Work through these steps</h3><div class="task-list">', 'Work through these steps</h3><p class="small">Schematics, not to scale · airflow arrows show predicted paths.</p><div class="task-list">');
// Keep the block fixed across the older A/B reference diagrams too.
html=html.replaceAll('height="30" width="34" x="95" y="49"', 'height="30" width="34" x="122" y="52"').replaceAll('x="110" y="67">Block', 'x="139" y="70">Block');
html=html.replaceAll('Add a dummy component; investigate possible hot spots.', 'Add a dummy component; investigate possible low-flow regions.');
fs.writeFileSync(file,html);
console.log(`Embedded ${count} main step visuals, ${build} construction visuals, and six protocol visuals in each of ${protocols} protocol copies.`);
