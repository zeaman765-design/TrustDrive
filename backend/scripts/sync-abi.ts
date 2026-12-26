import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Interface, type InterfaceAbi } from 'ethers';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const DEFAULT_ARTIFACT_PATH = path.resolve(
  __dirname,
  '..',
  '..',
  'contracts',
  'artifacts',
  'contracts',
  'TrustDriveLicensing.sol',
  'TrustDriveLicensing.json',
);

export const DEFAULT_ABI_OUT_DIR = path.resolve(
  __dirname,
  '..',
  'src',
  'blockchain',
  'abi',
);

const EXPECTED_CONTRACT_NAME = 'TrustDriveLicensing';
const EVEN_HEX_PATTERN = /^0x([0-9a-fA-F]{2})+$/;

export interface TrustDriveLicensingMetadata {
  contractName: string;
  sourceName: string;
  format: string;
  abiEntryCount: number;
  bytecodeSha256: string;
  deployedBytecodeSha256: string;
}

export interface ValidatedContractArtifact extends TrustDriveLicensingMetadata {
  abi: Record<string, unknown>[];
  bytecode: string;
  deployedBytecode: string;
}

export interface SyncAbiOptions {
  sourcePath?: string;
  outDir?: string;
}

export interface SyncAbiResult extends TrustDriveLicensingMetadata {
  sourcePath: string;
  jsonOutPath: string;
  tsOutPath: string;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function sha256HexBytes(prefixedHex: string): string {
  const bytes = Buffer.from(prefixedHex.slice(2), 'hex');
  return `0x${createHash('sha256').update(bytes).digest('hex')}`;
}

function validateHexBytecode(
  value: unknown,
  fieldName: 'bytecode' | 'deployedBytecode',
  sourceLabel: string,
): string {
  if (typeof value !== 'string' || !EVEN_HEX_PATTERN.test(value)) {
    throw new Error(
      `Invalid "${fieldName}" in artifact (${sourceLabel}): expected a non-empty, even-length, 0x-prefixed hex string.`,
    );
  }
  return value;
}

export function parseAndValidateArtifact(
  rawContent: string,
  sourceLabel = 'artifact',
): ValidatedContractArtifact {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawContent);
  } catch (error: unknown) {
    const reason = error instanceof Error ? error.message : 'Unknown JSON parse error';
    throw new Error(
      `Malformed artifact JSON (${sourceLabel}): ${reason}`,
    );
  }

  if (!isPlainObject(parsed)) {
    throw new Error(
      `Invalid artifact root (${sourceLabel}): expected a JSON object.`,
    );
  }

  if (parsed.contractName !== EXPECTED_CONTRACT_NAME) {
    throw new Error(
      `Invalid "contractName" in artifact (${sourceLabel}): expected "${EXPECTED_CONTRACT_NAME}".`,
    );
  }

  if (
    typeof parsed.sourceName !== 'string' ||
    parsed.sourceName.trim().length === 0
  ) {
    throw new Error(
      `Invalid "sourceName" in artifact (${sourceLabel}): expected a non-empty string.`,
    );
  }
  const sourceName = parsed.sourceName;

  let format = 'unknown';
  if (parsed._format !== undefined) {
    if (
      typeof parsed._format !== 'string' ||
      parsed._format.trim().length === 0
    ) {
      throw new Error(
        `Invalid "_format" in artifact (${sourceLabel}): expected a non-empty string when present.`,
      );
    }
    format = parsed._format;
  }

  if (!Array.isArray(parsed.abi) || parsed.abi.length === 0) {
    throw new Error(
      `Invalid "abi" in artifact (${sourceLabel}): expected a non-empty array.`,
    );
  }

  const abiEntries: Record<string, unknown>[] = [];
  for (let i = 0; i < parsed.abi.length; i += 1) {
    const entry = parsed.abi[i];
    if (!isPlainObject(entry)) {
      throw new Error(
        `Invalid ABI entry at index ${i} in artifact (${sourceLabel}): expected a JSON object.`,
      );
    }
    if (typeof entry.type !== 'string' || entry.type.length === 0) {
      throw new Error(
        `Invalid ABI entry at index ${i} in artifact (${sourceLabel}): expected a non-empty string "type".`,
      );
    }
    abiEntries.push(entry);
  }

  try {
    Interface.from(abiEntries as unknown as InterfaceAbi);
  } catch (error: unknown) {
    const reason = error instanceof Error ? error.message : 'Invalid ABI definition';
    throw new Error(
      `Invalid "abi" in artifact (${sourceLabel}): ethers.Interface.from failed (${reason}).`,
    );
  }

  const bytecode = validateHexBytecode(parsed.bytecode, 'bytecode', sourceLabel);
  const deployedBytecode = validateHexBytecode(
    parsed.deployedBytecode,
    'deployedBytecode',
    sourceLabel,
  );

  const bytecodeSha256 = sha256HexBytes(bytecode);
  const deployedBytecodeSha256 = sha256HexBytes(deployedBytecode);

  return {
    contractName: EXPECTED_CONTRACT_NAME,
    sourceName,
    format,
    abiEntryCount: abiEntries.length,
    bytecodeSha256,
    deployedBytecodeSha256,
    abi: abiEntries,
    bytecode,
    deployedBytecode,
  };
}

function formatTsOutput(artifact: ValidatedContractArtifact): string {
  const metadata: TrustDriveLicensingMetadata = {
    contractName: artifact.contractName,
    sourceName: artifact.sourceName,
    format: artifact.format,
    abiEntryCount: artifact.abiEntryCount,
    bytecodeSha256: artifact.bytecodeSha256,
    deployedBytecodeSha256: artifact.deployedBytecodeSha256,
  };

  const lines = [
    '// Auto-generated by scripts/sync-abi.ts. Do not edit manually.',
    "import type { InterfaceAbi } from 'ethers';",
    '',
    `export const TRUSTDRIVE_LICENSING_CONTRACT_NAME = ${JSON.stringify(artifact.contractName)} as const;`,
    `export const TRUSTDRIVE_LICENSING_SOURCE_NAME = ${JSON.stringify(artifact.sourceName)} as const;`,
    '',
    `export const TRUSTDRIVE_LICENSING_METADATA = ${JSON.stringify(metadata, null, 2)} as const;`,
    '',
    `export const TRUSTDRIVE_LICENSING_ABI: InterfaceAbi = ${JSON.stringify(artifact.abi, null, 2)};`,
    '',
  ];

  return lines.join('\n');
}

export function syncAbi(options?: SyncAbiOptions): SyncAbiResult {
  const sourcePath = path.resolve(options?.sourcePath ?? DEFAULT_ARTIFACT_PATH);
  const outDir = path.resolve(options?.outDir ?? DEFAULT_ABI_OUT_DIR);

  let rawContent: string;
  try {
    rawContent = readFileSync(sourcePath, 'utf8');
  } catch (error: unknown) {
    const code =
      typeof error === 'object' && error !== null && 'code' in error
        ? String((error as { code?: unknown }).code)
        : undefined;
    const detail = code ? ` (${code})` : '';
    throw new Error(
      `Contract artifact not found or unreadable at "${sourcePath}"${detail}. Compile the smart contracts in contracts/ before running abi:sync.`,
    );
  }

  const validated = parseAndValidateArtifact(rawContent, sourcePath);

  const jsonPayload = {
    contractName: validated.contractName,
    sourceName: validated.sourceName,
    format: validated.format,
    abiEntryCount: validated.abiEntryCount,
    bytecodeSha256: validated.bytecodeSha256,
    deployedBytecodeSha256: validated.deployedBytecodeSha256,
    abi: validated.abi,
  };

  mkdirSync(outDir, { recursive: true });

  const jsonOutPath = path.join(outDir, 'TrustDriveLicensing.json');
  const tsOutPath = path.join(outDir, 'TrustDriveLicensing.ts');

  writeFileSync(jsonOutPath, `${JSON.stringify(jsonPayload, null, 2)}\n`, 'utf8');
  writeFileSync(tsOutPath, formatTsOutput(validated), 'utf8');

  return {
    contractName: validated.contractName,
    sourceName: validated.sourceName,
    format: validated.format,
    abiEntryCount: validated.abiEntryCount,
    bytecodeSha256: validated.bytecodeSha256,
    deployedBytecodeSha256: validated.deployedBytecodeSha256,
    sourcePath,
    jsonOutPath,
    tsOutPath,
  };
}

function isMainModule(): boolean {
  if (!process.argv[1]) {
    return false;
  }
  const entryPath = path.resolve(process.argv[1]);
  const selfPath = path.resolve(__filename);
  if (process.platform === 'win32') {
    return entryPath.toLowerCase() === selfPath.toLowerCase();
  }
  return entryPath === selfPath;
}

if (isMainModule()) {
  try {
    const result = syncAbi();
    console.log(
      `Synced ${result.contractName} ABI (${result.abiEntryCount} entries) to ${result.jsonOutPath} and ${result.tsOutPath}`,
    );
  } catch (error: unknown) {
    const message =
      error instanceof Error ? error.message : 'Unknown ABI sync error';
    console.error(`ABI sync failed: ${message}`);
    process.exitCode = 1;
  }
}
