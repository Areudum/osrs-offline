// Globals the npm browser modules expect while they load. Bundled modules see this `process`
// (process/browser); the server's own code sees runtime/process.js. Both agree on the cwd.
import { Buffer } from "buffer";
import process from "process/browser";
process.cwd = () => "/srv";
export { Buffer, process };
