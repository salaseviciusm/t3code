import * as NodeFS from "node:fs";
import * as NodeStreamConsumers from "node:stream/consumers";
import * as NodeURL from "node:url";
import { renderStudio } from "./studio.mjs";

export { renderStudio };

const entry = process.argv[1];
if (entry && NodeURL.pathToFileURL(NodeFS.realpathSync(entry)).href === import.meta.url) {
  let snapshot;
  try {
    snapshot = JSON.parse(await NodeStreamConsumers.text(process.stdin));
  } catch {
    // A JSON.parse message quotes the input, which may be private.
  }
  if (typeof snapshot === "object" && snapshot !== null && !Array.isArray(snapshot)) {
    process.stdout.write(renderStudio(snapshot));
  } else {
    process.stderr.write("studio: stdin must be one JSON snapshot object\n");
    process.exitCode = 1;
  }
}
