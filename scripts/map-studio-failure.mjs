// From the deployed checkout run node scripts/map-studio-failure.mjs /path/to/studio-failure.json
// No network or disk output. A private report is data and cannot choose an input script or URL.
import { readFileSync, statSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { SourceMap } from "node:module";
import { build } from "vite";

const path = process.argv[2];
if (!path || !statSync(path).isFile() || statSync(path).size > 32768) throw Error("Choose a Studio failure report up to 32 KiB.");
const report = JSON.parse(readFileSync(path,"utf8"));
if (report.schema !== "studio.failure/1" || report.build !== execFileSync("git",["rev-parse","HEAD"],{encoding:"utf8"}).trim())
  throw Error("Use the Studio checkout for the reported build.");
const {script,line,column} = report.frame ?? {};
if (typeof script !== "string" || !/^(home|images-[\w-]{1,32})\.js$/.test(script) ||
  ![line,column].every(n=>Number.isSafeInteger(n) && n>0 && n<=9999999)) throw Error("No supported browser frame.");
const outputs = await build({logLevel:"error",build:{write:false,sourcemap:"hidden"}});
const chunk = [outputs].flat().flatMap(r=>r.output).find(o=>o.type==="chunk" && o.fileName===script);
if (!chunk?.map || readFileSync("public/creative/"+chunk.fileName,"utf8") !== chunk.code)
  throw Error("Local JavaScript differs from the release. Check the build and installed dependencies.");
const position = new SourceMap(chunk.map).findEntry(line-1,column-1);
const source = position.originalSource?.match(/(?:^|\/)(src\/frontend\/[\w.-]+\.tsx?)$/)?.[1];
if (!source) throw Error("No Studio source at this location.");
console.log(source+":"+(position.originalLine+1)+":"+(position.originalColumn+1));
