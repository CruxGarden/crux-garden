const path = require('node:path');
module.exports = {
  testDir: path.join(__dirname, 'tests'),
  outputDir: path.join(__dirname, '../../test-results/hardware-lab'),
  timeout: 30000,
  workers: 2,
  reporter: [['list'], ['json', {outputFile: path.join(__dirname, '../../test-results/hardware-lab-results.json')}]],
  use: {baseURL: process.env.HARDWARE_LAB_URL || 'http://127.0.0.1:4191', acceptDownloads: true},
  projects: ['chromium','firefox','webkit'].map(browserName => ({name: browserName, use: {browserName}})),
  webServer: process.env.HARDWARE_LAB_URL ? undefined : {command:'node apps/hardware-lab/serve.cjs', cwd:path.resolve(__dirname,'../..'), url:'http://127.0.0.1:4191', reuseExistingServer:false}
};
