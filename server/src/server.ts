import { fileURLToPath } from "node:url";

import { createApp } from "./app.js";
import { env } from "./config/env.js";

const app = createApp();

// Vercel's Express preset detects this recognized entry point (src/server.ts)
// and imports the default app export as a single Node.js Function. The listener
// is for local `npm run dev` / `npm start` only.
export default app;

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  app.listen(env.port, env.host, () => {
    console.log(
      `Server listening on http://${env.host}:${env.port}${env.apiBasePath}/health`,
    );
  });
}
