import { mkdir, readFile, rm, stat, writeFile } from "fs/promises";
import path from "path";
import { describe, expect, it, vi } from "vitest";
import { loadConflict, saveResolution } from "../../src/merge/resolver";
import { withCleanup } from "../helpers/cleanup";
import { gitManagerBackends } from "../helpers/gitManagerHarness";
import { createRepoWithOrigin, type TestRepo } from "../helpers/gitRepo";

const FILE = "sub folder/note [1].md";

type Content = string | null;

async function createConflict(
    base: Content,
    ours: Content,
    theirs: Content,
    operation: "merge" | "rebase" = "merge"
): Promise<TestRepo> {
    const repo = await createRepoWithOrigin();
    const commit = async (content: Content, message: string) => {
        const file = path.join(repo.repoPath, FILE);
        if (content === null) {
            await rm(file, { force: true });
        } else {
            await mkdir(path.dirname(file), { recursive: true });
            await writeFile(file, content);
        }
        await repo.raw(["add", "-A"]);
        await repo.raw(["commit", "--allow-empty", "-m", message]);
    };
    await commit(base, "base");
    await repo.git.checkoutLocalBranch("other");
    await commit(theirs, "theirs");
    await repo.git.checkout("main");
    await commit(ours, "ours");
    try {
        await repo.raw([operation, "other"]);
    } catch {
        // Expected to conflict.
    }
    if (!(await repo.raw(["ls-files", "-u"]))) {
        throw new Error("Expected a conflict");
    }
    return repo;
}

const read = (repo: TestRepo, file = FILE) =>
    readFile(path.join(repo.repoPath, file), "utf8");

for (const backend of gitManagerBackends) {
    describe(`conflict resolution with ${backend.name}`, () => {
        async function setup(base: Content, ours: Content, theirs: Content) {
            const context = withCleanup(
                await backend.create(() => createConflict(base, ours, theirs))
            );
            const { manager, plugin } = context;
            const load = () => loadConflict(manager, plugin.fileSystem, FILE);
            const save = async (content: Uint8Array | string | null) =>
                saveResolution(
                    manager,
                    plugin.fileSystem,
                    await load(),
                    content
                );
            return { ...context, load, save };
        }

        const unmerged = (repo: TestRepo) => repo.raw(["ls-files", "-u"]);

        it("loads and resolves a text conflict", async () => {
            const { repo, load, save } = await setup(
                "base\n",
                "ours\n",
                "theirs\n"
            );
            const conflict = await load();
            expect(conflict.kind).toBe("markers");
            expect(Buffer.from(conflict.stages.theirs!.data).toString()).toBe(
                "theirs\n"
            );

            await save("merged\n");

            expect(await unmerged(repo)).toBe("");
            expect(await repo.raw(["show", `:${FILE}`])).toBe("merged");
        });

        it.each([
            ["this side", null, "theirs\n"],
            ["the other side", "ours\n", null],
        ])("can delete a file deleted by %s", async (_, ours, theirs) => {
            const { repo, load, save } = await setup("base\n", ours, theirs);
            expect((await load()).kind).toBe("deleted");

            await save(null);

            expect(await unmerged(repo)).toBe("");
            await expect(
                stat(path.join(repo.repoPath, FILE))
            ).rejects.toThrow();
            expect(await repo.raw(["ls-files", "--", "sub folder"])).toBe("");
        });

        it("can keep a modified file that the other side deleted", async () => {
            const { repo, load, save } = await setup("base\n", null, "new\n");
            const { stages } = await load();

            await save(stages.theirs!.data);

            expect(await unmerged(repo)).toBe("");
            expect(await repo.raw(["show", `:${FILE}`])).toBe("new");
        });

        it("restores exact bytes of a binary file", async () => {
            const { repo, load, save } = await setup(
                "\0base",
                "\0ours",
                "\0theirs"
            );
            const conflict = await load();
            expect(conflict.kind).toBe("binary");

            await save(conflict.stages.theirs!.data);

            expect(await read(repo)).toBe("\0theirs");
            expect(await unmerged(repo)).toBe("");
        });

        it("does not overwrite a file changed during resolution", async () => {
            const { repo, manager, plugin, load } = await setup(
                "base\n",
                "ours\n",
                "theirs\n"
            );
            const conflict = await load();
            repo.write(FILE, "edited elsewhere\n");

            await expect(
                saveResolution(manager, plugin.fileSystem, conflict, "x\n")
            ).rejects.toThrow(/changed on disk/);
            expect(await read(repo)).toBe("edited elsewhere\n");
        });

        it("aborts a merge but keeps unrelated local edits", async () => {
            const { repo, manager } = await setup(
                "base\n",
                "ours\n",
                "theirs\n"
            );
            repo.write("untracked.md", "keep me\n");
            const head = await repo.head();

            await manager.abortMerge();

            expect(await read(repo)).toBe("ours\n");
            expect(await read(repo, "untracked.md")).toBe("keep me\n");
            expect(await repo.head()).toBe(head);
            expect(await unmerged(repo)).toBe("");
            expect(await manager.isMergeInProgress()).toBe(false);
            expect(await repo.raw(["status", "--porcelain"])).toBe(
                "?? untracked.md"
            );
        });

        it("aborts changes to every file the merge touched", async () => {
            const { repo, manager } = withCleanup(
                await backend.create(async () => {
                    const repo = await createRepoWithOrigin();
                    await repo.writeAndCommit("a.md", "base\n", "a");
                    await repo.writeAndCommit("clean.md", "base\n", "clean");
                    await repo.git.checkoutLocalBranch("other");
                    await repo.writeAndCommit("a.md", "theirs\n", "edit");
                    await repo.writeAndCommit("clean.md", "new\n", "clean");
                    await repo.writeAndCommit("dir/added.md", "x\n", "add");
                    await repo.git.checkout("main");
                    await repo.writeAndCommit("a.md", "ours\n", "ours");
                    await repo.git.merge(["other"]).catch(() => undefined);
                    return repo;
                })
            );

            await manager.abortMerge();

            expect(await read(repo, "a.md")).toBe("ours\n");
            expect(await read(repo, "clean.md")).toBe("base\n");
            await expect(
                stat(path.join(repo.repoPath, "dir/added.md"))
            ).rejects.toThrow();
            expect(await repo.raw(["status", "--porcelain"])).toBe("");
        });

        it("finishes a merge that kept this side unchanged", async () => {
            const { repo, manager, load, save } = await setup(
                "base\n",
                "ours\n",
                "theirs\n"
            );
            await save((await load()).stages.ours!.data);

            await manager.commit({ message: "finish" });

            expect(await manager.isMergeInProgress()).toBe(false);
            const parents = await repo.raw([
                "rev-list",
                "--parents",
                "-1",
                "HEAD",
            ]);
            expect(parents.split(" ")).toHaveLength(3);
        });

        it("aborts a merge of a file deleted here", async () => {
            const { repo, manager } = await setup("base\n", null, "theirs\n");

            await manager.abortMerge();

            await expect(
                stat(path.join(repo.repoPath, FILE))
            ).rejects.toThrow();
            expect(await repo.raw(["status", "--porcelain"])).toBe("");
        });
    });
}

describe("rebase conflicts with simple-git", () => {
    async function setup() {
        return withCleanup(
            await gitManagerBackends[0]!.create(() =>
                createConflict("base\n", "ours\n", "theirs\n", "rebase")
            )
        );
    }

    it("continues a resolved rebase", async () => {
        const { repo, manager } = await setup();
        repo.write(FILE, "merged\n");
        await manager.stage(FILE, false);

        await manager.continueRebase();

        expect(await manager.isRebaseInProgress()).toBe(false);
        expect(await read(repo)).toBe("merged\n");
    });

    it("does not open the user's editor", async () => {
        vi.stubEnv("GIT_EDITOR", "false");
        const { repo, manager } = await setup();
        repo.write(FILE, "merged\n");
        await manager.stage(FILE, false);

        await manager.continueRebase();

        expect(await manager.isRebaseInProgress()).toBe(false);
        vi.unstubAllEnvs();
    });

    it("continues when the resolution leaves nothing to commit", async () => {
        const { repo, manager } = await setup();
        const upstream = await repo.raw(["rev-parse", "other"]);
        repo.write(FILE, "theirs\n");
        await manager.stage(FILE, false);

        await manager.continueRebase();

        expect(await manager.isRebaseInProgress()).toBe(false);
        expect(await repo.head()).toContain(upstream.trim());
    });

    it("aborts a rebase", async () => {
        const { repo, manager } = await setup();

        await manager.abortRebase();

        expect(await manager.isRebaseInProgress()).toBe(false);
        expect(await read(repo)).toBe("ours\n");
    });
});
