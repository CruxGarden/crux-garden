// Build-time only. The native process consumes plain data with no web runtime.
import { buildSync } from "esbuild";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
const bundle = buildSync({
  stdin: {
    contents: `
      import {initialMood} from "./src/mood";
      import {states, stateKeys, renderStyles} from "./src/states";
      import {soundProfiles, padStyles} from "./src/sound";
      export default {mood: initialMood, states, stateKeys, renderStyles, soundProfiles, padStyles};
    `,
    resolveDir: resolve(".."),
  },
  alias: {
    "@cruxgarden/garden-ui": resolve("../../../packages/garden-ui/src"),
  },
  platform: "node",
  format: "esm",
  bundle: true,
  write: false,
});
const { default: data } = await import(
  "data:text/javascript;base64," +
    Buffer.from(bundle.outputFiles[0].text).toString("base64")
);
Object.assign(data.mood, {
  personaIdleColor: "#bdedcb",
  bg: "#071612",
  panel: "#101f1b",
  personaIdleFlow: "0.5",
});
writeFileSync(process.argv[2], JSON.stringify(data));
