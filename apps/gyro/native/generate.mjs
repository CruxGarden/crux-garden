// Build-time only. The native process consumes plain data with no web runtime.
import { buildSync } from "esbuild";
import { readFileSync, writeFileSync } from "node:fs";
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
// Native profile for the Crux Garden landing page. Keep it portable as Mood JSON.
const profile = JSON.parse(readFileSync("CruxGarden.json", "utf8"));
for (const [key, value] of Object.entries(profile)) {
  if (!Object.hasOwn(data.mood, key) || typeof value !== "string") {
    throw new Error("Invalid Gyro Mood token " + key);
  }
  data.mood[key] = value;
}
const studio = JSON.parse(readFileSync("studio.json", "utf8"));
data.studio = studio;
studio.editions = studio.editions.map(
  ([
    name,
    material,
    nucleus,
    place,
    voice,
    accent,
    highlight,
    field,
    tint,
    sheen,
    plasma,
  ]) => ({
    personaEdition: name,
    personaMaterial: studio.materials[material],
    personaNucleus: studio.nuclei[nucleus],
    personaEnvironment: studio.places[place],
    personaVoice: studio.voices[voice],
    personaRenderStyle: "glow",
    personaIdleColor: accent,
    accent,
    text: highlight,
    ...(name === "Sumi"
      ? {
          panel: "#e4e0d5",
          surface: "#f6f2e6",
          border: "#b4ad9e",
          textMuted: "#514e45",
          accentMuted: "#ced6ca",
        }
      : {
          panel: data.mood.panel,
          surface: data.mood.surface,
          border: data.mood.border,
          textMuted: data.mood.textMuted,
          accentMuted: data.mood.accentMuted,
        }),
    plasmaField: field,
    plasmaTint: tint,
    personaPearlescence: String(sheen),
    personaPlasma: String(plasma),
  }),
);
writeFileSync(process.argv[2], JSON.stringify(data));
