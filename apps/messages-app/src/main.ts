import { inspect } from "node:util";

import { configSchema } from "./adapters/inbound/config/config.js";
import { createApp } from "./app.js";

const start = async () => {
  const config = configSchema.parse(process.env);
  const { server } = createApp(config);

  try {
    await server.listen({ host: config.HOST, port: config.PORT });
  } catch (error) {
    await server.close();
    throw error;
  }

  const shutdown = () => {
    void server.close().catch((error) => {
      process.stderr.write(`${inspect(error)}\n`);
      process.exitCode = 1;
    });
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
};

await start();
