// `walkthrough` Neon Function: the agents-walkthrough entities (manager, judge, assistant; ./entities.ts) served by the
// shared agents-runtime webhook handler (../shared/serve.ts).
import { serveRuntime } from '../shared/serve.js';
import { registry } from './entities.js';

export default serveRuntime({ registry });
