import { OperatorConsoleServer } from "./server.js";
import { dashboardFor } from "./soakRoutes.js";

async function main() {
  const root = process.argv[2];
  const authToken = process.env.MULE_DOCTOR_UI_AUTH_TOKEN?.trim();
  const port = Number(process.env.MULE_DOCTOR_UI_PORT ?? 18080);
  if (!root || !authToken || !Number.isInteger(port) || port < 1 || port > 65535)
    throw Error("Supply a run directory, MULE_DOCTOR_UI_AUTH_TOKEN and a valid port");
  const server = new OperatorConsoleServer({
    authToken,
    port,
    host: "127.0.0.1",
    dashboard: dashboardFor(root),
    dashboardOnly: true,
    rustMuleLogPath: "",
    llmLogDir: "",
    proposalDir: "",
    getAppLogs: () => [],
  });
  await server.start();
  console.log("Soak dashboard " + server.publicAddress());
  const close = () => void server.stop();
  process.once("SIGINT", close);
  process.once("SIGTERM", close);
}
main().catch((error) => {
  console.error(String(error));
  process.exitCode = 1;
});
