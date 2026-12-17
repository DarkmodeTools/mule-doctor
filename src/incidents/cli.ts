import { IncidentStore } from "./store.js";
async function main() {
  const [root, action, id, revision, reference] = process.argv.slice(2);
  const usage =
    "npm run incidents -- WORK [list | acknowledge|resolve|verify ID OCCURRENCES REFERENCE]";
  if (!root) throw Error(usage);
  const store = new IncidentStore(root);
  if (!action || action === "list") return store.list();
  if (!["acknowledge", "resolve", "verify"].includes(action) || !reference) throw Error(usage);
  return store.review(
    id,
    action as "acknowledge" | "resolve" | "verify",
    reference,
    Number(revision),
  );
}
main()
  .then((value) => console.log(JSON.stringify(value, null, 2)))
  .catch((error) => {
    console.error(String(error));
    process.exitCode = 1;
  });
