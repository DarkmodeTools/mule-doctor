import { parseOptions } from "./options.js";
import { soak } from "./runner.js";
async function main() {
  const options = parseOptions(process.argv.slice(2));
  const controller = new AbortController();
  const cancel = () => controller.abort();
  process.on("SIGINT", cancel);
  process.on("SIGTERM", cancel);
  try {
    const state = await soak(options, controller.signal);
    process.exitCode = state.status === "passed" ? 0 : state.status === "cancelled" ? 130 : 1;
    console.log(JSON.stringify(state));
  } finally {
    process.off("SIGINT", cancel);
    process.off("SIGTERM", cancel);
  }
}
main().catch((error) => {
  console.error(String(error));
  process.exitCode = 1;
});
