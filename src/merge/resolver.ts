import type { ConflictStages } from "src/types";
import type { RepoFileSystem } from "src/repoFileSystem";
import { countConflicts, decodeText } from "./model";

/** The parts of the Git manager needed to resolve a conflict. */
export interface ConflictRepository {
    getConflictStages(path: string): Promise<ConflictStages>;
    getRelativeVaultPath(path: string): string;
    stage(path: string, relativeToVault: boolean): Promise<void>;
}

export type ConflictKind =
    /** Text file containing conflict markers. */
    | "markers"
    /** Text file without markers, e.g. already edited by hand. */
    | "text"
    | "binary"
    /** One side deleted the file. */
    | "deleted"
    /** Symlinks and submodules. */
    | "unsupported";

export interface LoadedConflict {
    path: string;
    vaultPath: string;
    kind: ConflictKind;
    stages: ConflictStages;
    /** Content of the file on disk when loaded. */
    working: Uint8Array | undefined;
}

export async function readWorkingFile(
    fileSystem: RepoFileSystem,
    vaultPath: string
): Promise<Uint8Array | undefined> {
    if (!(await fileSystem.exists(vaultPath))) return undefined;
    return new Uint8Array(await fileSystem.readBinary(vaultPath));
}

export async function loadConflict(
    repository: ConflictRepository,
    fileSystem: RepoFileSystem,
    path: string
): Promise<LoadedConflict> {
    const vaultPath = repository.getRelativeVaultPath(path);
    const stages = await repository.getConflictStages(path);
    const working = await readWorkingFile(fileSystem, vaultPath);
    return {
        path,
        vaultPath,
        stages,
        working,
        kind: classify(stages, working),
    };
}

function classify(
    { base, ours, theirs }: ConflictStages,
    working: Uint8Array | undefined
): ConflictKind {
    const versions = [base, ours, theirs].filter((v) => v !== undefined);
    // 100644 and 100755 are regular files.
    if (versions.some((v) => !v.mode.startsWith("100"))) return "unsupported";
    if (!ours || !theirs) return "deleted";
    // The index decides this: the working copy of a binary file may contain
    // conflict markers, which corrupt it.
    if (versions.some((v) => decodeText(v.data) === undefined)) {
        return "binary";
    }
    const text = working && decodeText(working);
    return text && countConflicts(text) > 0 ? "markers" : "text";
}

function isSameContent(a?: Uint8Array, b?: Uint8Array): boolean {
    if (a === undefined || b === undefined) return a === b;
    return a.length === b.length && a.every((byte, i) => byte === b[i]);
}

/**
 * Writes the resolved content, or deletes the file if `content` is `null`,
 * and marks the conflict as resolved.
 */
export async function saveResolution(
    repository: ConflictRepository,
    fileSystem: RepoFileSystem,
    conflict: LoadedConflict,
    content: Uint8Array | string | null
): Promise<void> {
    const { path, vaultPath } = conflict;
    const current = await readWorkingFile(fileSystem, vaultPath);
    if (!isSameContent(current, conflict.working)) {
        throw new Error(
            `${path} changed on disk while you were resolving it. Reload and try again.`
        );
    }
    if (content === null) {
        if (current !== undefined) await fileSystem.remove(vaultPath);
    } else {
        await fileSystem.createParentFolders(vaultPath);
        if (typeof content === "string") {
            await fileSystem.write(vaultPath, content);
        } else {
            await fileSystem.writeBinary(
                vaultPath,
                new Uint8Array(content).buffer
            );
        }
    }
    await repository.stage(path, false);
}
