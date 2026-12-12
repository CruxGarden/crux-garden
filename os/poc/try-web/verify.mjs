import {chromium} from 'playwright-core';
if (!process.env.EVIDENCE) throw Error('Set EVIDENCE to an existing output directory');
const browser=await chromium.launch({executablePath:'/usr/bin/chromium',headless:true,args:['--disable-dev-shm-usage']});
try {
const page=await browser.newPage({viewport:{width:1280,height:790}});
page.on('pageerror',e=>console.error(e.message));
page.on('console',msg=>{if(msg.type()==='error')console.log(msg.text().slice(0,150))});
await page.goto('http://127.0.0.1:8473');
await page.evaluate(()=>document.fonts.ready);
await page.screenshot({path:process.env.EVIDENCE+'/Entrance.png'});
await page.getByRole('button',{name:'Enter Garden'}).click();
await page.locator('.running canvas').waitFor({state:'visible',timeout:12000});
await page.waitForTimeout(26000);
await page.screenshot({path:process.env.EVIDENCE+'/Browser-Home.png'});
await page.getByText('Toggle Gyro').click();
await page.waitForTimeout(5000);
await page.screenshot({path:process.env.EVIDENCE+'/Browser-Gyro.png'});
await page.getByText('End session').click();
await page.getByText('Start again').waitFor({state:'visible',timeout:5000});
} finally {await browser.close()}
