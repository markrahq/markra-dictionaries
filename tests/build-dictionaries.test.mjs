import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { test } from "node:test";
import assert from "node:assert/strict";
import { tmpdir } from "node:os";
import { gzipSync } from "node:zlib";
import { buildDictionaries } from "../scripts/build-dictionaries.mjs";

async function createSyntheticDictionaryRoot(packageVersion = "1.0.0") {
  const rootDir = await mkdtemp(join(tmpdir(), "markra-dictionaries-test-"));
  const packageDir = join(rootDir, "node_modules", "@example", "dict-mock");
  const trie = Buffer.from("#!/usr/bin/env cspell-trie reader\nTrieXv3\nbase=32\n# Data:\nabc\n", "utf8");

  await mkdir(packageDir, { recursive: true });
  await mkdir(join(rootDir, "spellcheck"), { recursive: true });
  await writeFile(
    join(rootDir, "spellcheck", "manifest.json"),
    `${JSON.stringify(
      {
        dictionaries: [
          {
            language: "mock",
            displayName: "Mock Language",
            dictionaryId: "mock-MOCK",
            packageName: "@example/dict-mock",
            packageVersion: "1.0.0",
            sourcePath: "mock.trie.gz",
            outputFile: "mock-1.0.0.trie",
            license: "MIT"
          }
        ]
      },
      null,
      2
    )}\n`
  );
  await writeFile(join(packageDir, "package.json"), `${JSON.stringify({ version: packageVersion })}\n`);
  await writeFile(join(packageDir, "mock.trie.gz"), gzipSync(trie));

  return { rootDir, trie };
}

test("buildDictionaries writes trie assets, release notes, checksums, and a manifest", async () => {
  const { rootDir, trie } = await createSyntheticDictionaryRoot();

  try {
    const result = await buildDictionaries({
      log: () => {},
      releaseTag: "spellcheck-test",
      repository: "example/markra-dictionaries",
      rootDir
    });
    const asset = await readFile(join(rootDir, "spellcheck", "dist", "assets", "mock-1.0.0.trie"));
    const manifest = JSON.parse(
      await readFile(join(rootDir, "spellcheck", "dist", "markra-spellcheck.manifest.json"), "utf8")
    );
    const releaseNotes = await readFile(join(rootDir, "spellcheck", "dist", "release-notes.md"), "utf8");
    const checksums = await readFile(join(rootDir, "spellcheck", "dist", "SHA256SUMS"), "utf8");
    const trieSha = createHash("sha256").update(trie).digest("hex");

    assert.deepEqual(asset, trie);
    assert.equal(result.dictionaries[0].sha256, trieSha);
    assert.equal(manifest.dictionaries.mock.id, "mock-MOCK");
    assert.equal(manifest.dictionaries.mock.version, "1.0.0");
    assert.equal(
      manifest.dictionaries.mock.url,
      "https://github.com/example/markra-dictionaries/releases/download/spellcheck-test/mock-1.0.0.trie"
    );
    assert.match(releaseNotes, /Mock Language/);
    assert.match(releaseNotes, /@example\/dict-mock@1\.0\.0/);
    assert.match(checksums, new RegExp(`${trieSha}  assets/mock-1\\.0\\.0\\.trie`));
  } finally {
    await rm(rootDir, { force: true, recursive: true });
  }
});

test("buildDictionaries rejects package version drift", async () => {
  const { rootDir } = await createSyntheticDictionaryRoot("2.0.0");

  try {
    await assert.rejects(
      () =>
        buildDictionaries({
          log: () => {},
          releaseTag: "spellcheck-test",
          repository: "example/markra-dictionaries",
          rootDir
        }),
      /version mismatch/
    );
  } finally {
    await rm(rootDir, { force: true, recursive: true });
  }
});
