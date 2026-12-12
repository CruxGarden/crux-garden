const fs = require("node:fs")
const path = require("node:path")
const {pathToFileURL} = require("node:url")
const {chromium} = require("playwright")
process.chdir(__dirname)
const {field, scenes} = require("./make.cjs")
const root = path.resolve(__dirname, "../../..")
for (const dir of ["assets", "frames", "evidence"]) fs.mkdirSync(dir, {recursive:true})
for (const face of ["CormorantGaramond-Latin", "Outfit-Regular"]) {
  fs.copyFileSync(path.join(root, "packages/garden-ui/fonts", face + ".woff2"), "assets/" + face + ".woff2")
}
fs.copyFileSync(path.join(root, "docs/projects/home/design/gyro-mark.png"), "assets/g.png")

// Private album art and environment photos stay local. For reviews without
// those inputs, keep the same geometry with deterministic color swatches.
const missing = new Set()
function withFallbacks(html) {
  return html.replace(/src="assets\/([\w-]+\.(?:jpg|png))"/g, (original, name) => {
    if (fs.existsSync("assets/" + name)) return original
    missing.add(name)
    if (name === "d.png") return 'src="assets/g.png" data-enhanced'
    const hue = [...name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 0)
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="600">' +
      '<linearGradient id="a" x2="1" y2="1"><stop stop-color="hsl(' + hue + ',32%,44%)"/>' +
      '<stop offset="1" stop-color="#092321"/></linearGradient><rect width="800" height="600" fill="url(#a)"/></svg>'
    return 'src="data:image/svg+xml;base64,' + Buffer.from(svg).toString("base64") + '"'
  })
}
const style=fs.readFileSync('skin.css','utf8')
async function render(){
 const browser=await chromium.launch({channel:'chrome',headless:true,args:['--allow-file-access-from-files']})
 try{
 const page=await browser.newPage({viewport:{width:1280,height:800},deviceScaleFactor:1})
 fs.writeFileSync('base.html','<meta charset=utf-8><style>'+style+'</style><main></main>')
 await page.goto(pathToFileURL(path.resolve('base.html')).href)
 const meta=[]
 const only=process.argv.slice(2)
 for(const [idx,s] of scenes.entries()){
  if(only.length&&!only.includes(s.id))continue
  let {html,...info}=s
  const facts=await page.evaluate(async t=>{
   let m=document.querySelector('main');m.innerHTML=t;if(m.querySelector(".top")&&m.textContent.includes("Local network   /   Phone"))m.querySelector(".time").style.display="none"
   await Promise.all([...document.images].map(x=>x.decode()));m.offsetWidth;await document.fonts.ready
   const rect=e=>{let b=e.getBoundingClientRect();return [b.x,b.y,b.width,b.height].map(Math.round)}
   const bad=[...m.querySelectorAll('div,a,p,small')].filter(x=>x.clientWidth&&((x.scrollHeight>x.clientHeight+10&&!x.classList.contains('orb'))||x.scrollWidth>x.clientWidth+3||x.getBoundingClientRect().bottom>801||x.getBoundingClientRect().right>1281)).map(x=>[x.className,x.textContent.slice(0,21),x.scrollHeight-x.clientHeight,x.scrollWidth-x.clientWidth])
   return {bad,links:[...m.querySelectorAll('[data-to]')].map(x=>[x.dataset.to.slice(1),...rect(x)])}
  },field+withFallbacks(html))
  if(facts.bad.length)console.log(s.id,JSON.stringify(facts.bad))
  meta.push({...info,links:facts.links})
  await page.screenshot({path:'frames/'+s.id+'.jpg',quality:84})
 }
 if(!only.length)fs.writeFileSync('meta.json',JSON.stringify(meta,null,1))
 if (only.length && only.some(id => !meta.some(s => s.id === id))) throw Error("Unknown scene ID")
 if (missing.size) console.warn("Placeholder artwork:", [...missing].join(", "))
 console.log(meta.length, "frames rendered")
 }finally{await browser.close()}
}
render().catch(e=>{console.error(e);process.exit(1)})
