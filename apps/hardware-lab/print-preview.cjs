// Render the real HTML print styles; output is disposable QA material.
const fs = require('node:fs');
const path = require('node:path');
const {pathToFileURL} = require('node:url');
const {chromium} = require('../../tools/node_modules/playwright');
(async () => {
  const output = path.resolve(__dirname, '../../test-results/hardware-print');
  fs.mkdirSync(output, {recursive:true});
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.goto(process.env.HARDWARE_LAB_URL || pathToFileURL(path.join(__dirname,'index.html')).href);
    for (const format of ['Letter','A4']) for (const mode of ['complete','session']) {
      await page.evaluate(mode => {
        location.hash = mode === 'session' ? 'session-2' : 'overview';
        document.body.classList.toggle('print-one', mode === 'session');
      }, mode);
      await page.waitForFunction(mode => document.querySelector('.course-page.active')?.id === (mode === 'session' ? 'session-2' : 'overview'), mode);
      await page.pdf({path:path.join(output,`${format}-${mode}.pdf`),format,printBackground:true,displayHeaderFooter:false});
    }
    console.log('Print previews: '+output);
  } finally { await browser.close(); }
})().catch(error => {console.error(error);process.exitCode=1});
