import { initializeAppConfig } from "#shared/config";
import { Logger, LogLevel } from "#shared/logging";
import startServer from "./server.ts";
async function bootstrap() {
  const config = initializeAppConfig();
  Logger.level = LogLevel.INFO;

  await startServer(config.server.port);
}

bootstrap().catch((error) => {
  console.error(error);
  process.exit(1);
});
