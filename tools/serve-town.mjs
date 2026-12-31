// Look at a built town: TOWN_DIR=<folder> node tools/serve-town.mjs (dist/ here without TOWN_DIR).
import {serve} from "./serve.mjs";

console.log((await serve()).origin);
