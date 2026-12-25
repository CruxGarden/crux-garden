// Build a portable offline instrument. Data and code only, no audio files.
import { readFileSync, writeFileSync } from "node:fs";
const read = (file) => readFileSync(new URL(file, import.meta.url), "utf8");
const mixes = JSON.parse(read("garden_mixes.json"));
const script =
  "const mixes = " + JSON.stringify(mixes) + ";\n" + read("garden_synth.js");
if (!process.argv[2]) throw Error("Pass the output HTML path");
writeFileSync(
  process.argv[2],
  read("room.template.html").replace("/* INSTRUMENT */", () => script),
);
