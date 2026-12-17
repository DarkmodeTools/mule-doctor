// Stable aliases from openLab. Each batch runs in the same lab as the previous batch.
const forward = { publisher: "publisher", searcher: "searcher" };
const reverse = { publisher: "searcher", searcher: "publisher" };
const other = { publisher: "peer1", searcher: "peer2" };
const first = { pairs: [forward], size: 65537 };
const secondPair = { pairs: [other], size: 65537 };

const cases = {
  "repeat-small": [first, first],
  "reverse-small": [first, { pairs: [reverse], size: 65537 }],
  "repeat-large": [first, { pairs: [forward], size: 262144 }],
  "reverse-large": [first, { pairs: [reverse], size: 262144 }],
  "source-alone": [secondPair],
  "source-serial": [first, secondPair],
  "source-parallel": [{ pairs: [forward, other], size: 65537 }],
};

export function kadSchedule(name?: string) {
  if (name === undefined) return;
  if (!Object.hasOwn(cases, name))
    throw Error("Unknown --kad-case. Choose " + Object.keys(cases).join(", "));
  const batches = cases[name as keyof typeof cases];
  return {
    name,
    clients: name.startsWith("source-") ? 5 : 3,
    parallel: Math.max(...batches.map((b) => b.pairs.length)),
    attempts: batches.reduce((n, b) => n + b.pairs.length, 0),
    batches,
  };
}
