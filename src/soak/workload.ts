import { createHash, randomUUID } from "node:crypto";
import { md4 } from "hash-wasm";
import { type Vector } from "../harness/vectors.js";

export function pairs(ids: string[], cycle: number, parallel: number) {
  const workers = ids.filter((id) => id !== "index");
  if (2 * parallel > workers.length) throw Error("Overlapping pairs");
  return Array.from({ length: parallel }, (_, i) => ({
    publisher: workers[(cycle - 1 + 2 * i) % workers.length],
    searcher: workers[(cycle + 2 * i) % workers.length],
  }));
}

// Single-part files have a plain MD4 eD2k ID. SHA-256 independently checks payload integrity.
export async function freshVector(cycle: number): Promise<Vector> {
  const name = "soak-" + randomUUID() + ".bin";
  const size = cycle % 2 ? 65537 : 262144;
  const data = createHash("shake256", { outputLength: size })
    .update("rust-mule-interop-v1/" + name)
    .digest();
  return {
    name,
    size,
    id: await md4(data),
    sha256: createHash("sha256").update(data).digest("hex"),
  };
}
