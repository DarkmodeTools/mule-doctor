import { IntegrityError } from "../incidents/policy.js";
import { createHash } from "node:crypto";
import { open, lstat } from "node:fs/promises";
import { constants } from "node:fs";

// eD2k vectors computed independently with OpenSSL MD4. Exact multiples
// include the empty trailing digest. SHA-256 covers the entire payload.
export const vectors = {
  small: {
    name: "rm81-small.bin",
    size: 65537,
    id: "a4966d5d9c0f119549fd3a184b04377f",
    sha256: "b8cecf0c6008b0025136c1403b11508d16e0761ec18d1501d46a1390d241fe71",
  },
  compress: {
    name: "rm81-compress-repeat.bin",
    size: 262144,
    id: "c971ad0aed9decf58082387a1d4e6f2c",
    sha256: "97a2fc5541dcc9c06b99b2a84c34961fa0c3af20dba3968df2f96a56c6bc00c9",
  },
  below: {
    name: "rm81-below-repeat.bin",
    size: 9727999,
    id: "035b48ecd8ac74c483c1c9d884325d37",
    sha256: "02feba37362e8491d50db95d6f652ddef23aa4c35c7d5ea72a7f64e98926c394",
  },
  exact: {
    name: "rm81-exact-repeat.bin",
    size: 9728000,
    id: "553448e7dfe70d532ed2bc16228b3b6a",
    sha256: "41547df624c76393476bb2538818d0e9887812159a27b4bc31bc45b9cdca1f70",
  },
  above: {
    name: "rm81-above-repeat.bin",
    size: 9728001,
    id: "4dbdab83bdfecd062ca074ecf9d32e5f",
    sha256: "5d659475289f6eea34a01670ae851304e20112cfe5694c378b893efb52f2bb98",
  },
  resume: {
    name: "rm81-resume.bin",
    size: 19521537,
    id: "9b1622f789e5fa3b8370b882cd4d9edb",
    sha256: "a72c5d90dc1b2d96c77cc516b454ed944a6d5dfeb2d24b06676da44102df1b01",
  },
} as const;
export type Case = keyof typeof vectors;
export interface Vector {
  name: string;
  size: number;
  id: string;
  sha256: string;
}

export function generate(vector: Vector): Buffer {
  const data = vector.name.endsWith("-repeat.bin")
    ? Buffer.alloc(vector.size, 65)
    : createHash("shake256", { outputLength: vector.size })
        .update("rust-mule-interop-v1/" + vector.name)
        .digest();
  if (createHash("sha256").update(data).digest("hex") !== vector.sha256)
    throw new Error("Invalid fixture vector");
  return data;
}

export async function outputExists(path: string) {
  try {
    await lstat(path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

export async function verifyOutput(path: string, vector: Vector) {
  const meta = await lstat(path);
  if (!meta.isFile() || meta.size !== vector.size)
    throw new IntegrityError("Invalid output type or size", undefined, meta.size);
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const opened = await file.stat();
    if (!opened.isFile() || meta.ino !== opened.ino || meta.dev !== opened.dev)
      throw new IntegrityError("Output replaced");
    const hash = createHash("sha256");
    for await (const block of file.createReadStream({ autoClose: false, end: vector.size }))
      hash.update(block);
    const actual = hash.digest("hex");
    if (actual !== vector.sha256) throw new IntegrityError("SHA-256 mismatch", actual, meta.size);
  } finally {
    await file.close();
  }
}
