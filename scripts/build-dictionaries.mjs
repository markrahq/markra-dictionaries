import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { gunzipSync } from "node:zlib";

const defaultRootDir = join(dirname(fileURLToPath(import.meta.url)), "..");
const spellcheckDirName = "spellcheck";
const spellcheckConfigFile = "manifest.json";
const spellcheckReleaseManifestFile = "markra-spellcheck.manifest.json";
const defaultReleaseTag = "spellcheck-v1";

function readArg(name) {
  const flag = `--${name}`;
  const prefixedFlag = `${flag}=`;
  const exactIndex = process.argv.indexOf(flag);

  if (exactIndex >= 0) {
    return process.argv[exactIndex + 1];
  }

  const arg = process.argv.find((value) => value.startsWith(prefixedFlag));
  return arg?.slice(prefixedFlag.length);
}

function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

function sha256(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

function releaseBaseUrlFor(repository, releaseTag) {
  return `https://github.com/${repository}/releases/download/${encodeURIComponent(releaseTag)}`;
}

function assertDictionaryConfig(dictionary) {
  const requiredFields = [
    "language",
    "displayName",
    "dictionaryId",
    "packageName",
    "packageVersion",
    "sourcePath",
    "outputFile",
    "license"
  ];

  for (const field of requiredFields) {
    if (typeof dictionary[field] !== "string" || dictionary[field].length === 0) {
      throw new Error(`Dictionary entry is missing ${field}.`);
    }
  }
}

function readTrie(rootDir, dictionary) {
  const packageDir = join(rootDir, "node_modules", dictionary.packageName);
  const packageJson = readJson(join(packageDir, "package.json"));

  if (packageJson.version !== dictionary.packageVersion) {
    throw new Error(
      `${dictionary.packageName} version mismatch: expected ${dictionary.packageVersion}, got ${packageJson.version}.`
    );
  }

  const source = readFileSync(join(packageDir, dictionary.sourcePath));
  const trie = dictionary.sourcePath.endsWith(".gz") ? gunzipSync(source) : source;
  const header = trie.subarray(0, 128).toString("utf8");

  if (!header.includes("TrieXv")) {
    throw new Error(`${dictionary.outputFile} does not look like a cspell trie.`);
  }

  return trie;
}

function formatTableRow(dictionary) {
  return [
    dictionary.displayName,
    `\`${dictionary.dictionaryId}\``,
    `\`${dictionary.outputFile}\``,
    `\`${dictionary.packageName}@${dictionary.packageVersion}\``,
    dictionary.license,
    `\`${dictionary.sha256}\``,
    dictionary.size.toString()
  ].join(" | ");
}

export async function buildDictionaries(options = {}) {
  const rootDir = options.rootDir ?? defaultRootDir;
  const releaseTag = options.releaseTag ?? readArg("release-tag") ?? process.env.RELEASE_TAG ?? defaultReleaseTag;
  const repository = options.repository ?? process.env.GITHUB_REPOSITORY ?? "markrahq/markra-dictionaries";
  const log = options.log ?? console.log;
  const spellcheckDir = join(rootDir, spellcheckDirName);
  const distDir = join(spellcheckDir, "dist");
  const assetsDir = join(distDir, "assets");
  const releaseBaseUrl = releaseBaseUrlFor(repository, releaseTag);
  const config = readJson(join(spellcheckDir, spellcheckConfigFile));

  if (!Array.isArray(config.dictionaries) || config.dictionaries.length === 0) {
    throw new Error(`${spellcheckDirName}/${spellcheckConfigFile} must contain at least one dictionary entry.`);
  }

  rmSync(distDir, { force: true, recursive: true });
  mkdirSync(assetsDir, { recursive: true });

  const builtDictionaries = config.dictionaries.map((dictionary) => {
    assertDictionaryConfig(dictionary);

    const trie = readTrie(rootDir, dictionary);
    const outputPath = join(assetsDir, dictionary.outputFile);
    writeFileSync(outputPath, trie);

    return {
      ...dictionary,
      sha256: sha256(trie),
      size: trie.byteLength,
      url: `${releaseBaseUrl}/${dictionary.outputFile}`
    };
  });

  const manifest = {
    releaseTag,
    dictionaries: Object.fromEntries(
      builtDictionaries.map((dictionary) => [
        dictionary.language,
        {
          id: dictionary.dictionaryId,
          version: dictionary.packageVersion,
          url: dictionary.url,
          sha256: dictionary.sha256,
          size: dictionary.size,
          sourcePackage: `${dictionary.packageName}@${dictionary.packageVersion}`,
          license: dictionary.license
        }
      ])
    )
  };
  const manifestText = `${JSON.stringify(manifest, null, 2)}\n`;
  const releaseNotes = [
    "Markra spellcheck dictionary assets.",
    "",
    "These assets are decompressed cspell trie dictionaries published for Markra's on-demand spellcheck downloads.",
    "",
    "| Language | Dictionary ID | Asset | Source package | License | SHA-256 | Size |",
    "| --- | --- | --- | --- | --- | --- | ---: |",
    ...builtDictionaries.map((dictionary) => `| ${formatTableRow(dictionary)} |`),
    "",
    `The \`${spellcheckReleaseManifestFile}\` asset contains the same URLs, versions, checksums, and sizes in machine-readable form.`,
    ""
  ].join("\n");
  const checksums = builtDictionaries
    .map((dictionary) => `${dictionary.sha256}  assets/${dictionary.outputFile}`)
    .concat([`${sha256(Buffer.from(manifestText))}  ${spellcheckReleaseManifestFile}`])
    .join("\n");

  writeFileSync(join(distDir, spellcheckReleaseManifestFile), manifestText);
  writeFileSync(join(distDir, "release-notes.md"), releaseNotes);
  writeFileSync(join(distDir, "SHA256SUMS"), `${checksums}\n`);

  for (const dictionary of builtDictionaries) {
    log(`${dictionary.outputFile} ${dictionary.sha256} ${dictionary.size}`);
  }

  return { dictionaries: builtDictionaries, manifest };
}

function isCliEntrypoint() {
  return process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
}

if (isCliEntrypoint()) {
  buildDictionaries().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
