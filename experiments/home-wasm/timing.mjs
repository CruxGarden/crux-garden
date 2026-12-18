// Copy into scratch alongside playwright-core. Run with the server on loopback.
import { chromium } from "playwright-core";
import { writeFileSync } from "node:fs";

const browser = await chromium.launch({ channel: "chrome", headless: false });
try {
    const page = await browser.newPage({
        viewport: { width: 960, height: 540 },
        deviceScaleFactor: 2,
    });
    page.on("pageerror", error => console.error(error));
    page.on("console", message => console.log(message.type(), message.text()));
    await page.addInitScript(() => {
        window.timings = [];
        function tick() {
            window.timings.push(performance.now());
            requestAnimationFrame(tick);
        }
        requestAnimationFrame(tick);
        document.addEventListener("visibilitychange", () =>
            console.log("VISIBILITY", document.visibilityState));
    });
    for (let i = 0; i < 2; ++i) {
        await page.goto("http://127.0.0.1:8080/crux-home.html");
        await page.waitForFunction(() => document.querySelector("#screen")?.style.display === "block");
        await page.evaluate(() => new Promise(resolve =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
        console.log("loaded", i, await page.evaluate(() => ({
            now: performance.now(),
            resources: performance.getEntriesByType("resource").map(r => [r.name, r.transferSize]),
            nav: performance.getEntriesByType("navigation")[0].transferSize,
        })));
        await page.waitForTimeout(2200);
    }
    await page.keyboard.press("F9");
    await page.keyboard.press("F8");
    await page.evaluate(() => { window.timings = []; });
    for (let i = 0; i < 3; ++i) {
        await page.waitForTimeout(48000);
        console.log("memory", i, await page.evaluate(() =>
            [performance.memory?.usedJSHeapSize, document.visibilityState]));
        writeFileSync("raf.json", JSON.stringify(await page.evaluate(() => window.timings)));
    }
    await page.waitForTimeout(2600); // flush the last two-second Qt swap sample
    await page.screenshot({ path: "after.png", scale: "css" });
} finally {
    await browser.close();
}
