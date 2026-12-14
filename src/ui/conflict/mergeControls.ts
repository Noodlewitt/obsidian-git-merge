import { Platform } from "obsidian";
import { CONFLICT_VIEW_CONFIG } from "src/constants";
import type ObsidianGit from "src/main";
import { GitConflictError } from "src/types";
import { GeneralModal } from "src/ui/modals/generalModal";

export async function confirm(
    plugin: ObsidianGit,
    question: string
): Promise<boolean> {
    const answer = await new GeneralModal(plugin, {
        options: ["NO", "YES"],
        placeholder: question,
        onlySelection: true,
    }).openAndGetResult();
    return answer === "YES";
}

export async function openConflictResolver(
    plugin: ObsidianGit,
    path?: string
): Promise<void> {
    const { workspace } = plugin.app;
    const leaf =
        workspace.getLeavesOfType(CONFLICT_VIEW_CONFIG.type)[0] ??
        workspace.getLeaf(Platform.isMobile ? false : "tab");
    await leaf.setViewState({
        type: CONFLICT_VIEW_CONFIG.type,
        active: true,
        state: { path },
    });
    await workspace.revealLeaf(leaf);
    // The sidebar covers the whole screen on phones.
    if (Platform.isPhone) {
        workspace.leftSplit.collapse();
        workspace.rightSplit.collapse();
    }
}

function runMergeTask(plugin: ObsidianGit, task: () => Promise<void>): void {
    plugin.promiseQueue.addTask(async () => {
        try {
            await task();
        } catch (error) {
            if (error instanceof GitConflictError) {
                plugin.handleConflict(error.files);
            } else {
                plugin.displayError(error);
            }
        } finally {
            await plugin.updateCachedStatus().catch((e) => {
                plugin.displayError(e);
            });
            plugin.app.workspace.trigger("obsidian-git:refresh");
        }
    });
}

export async function abortMergeOrRebase(plugin: ObsidianGit): Promise<void> {
    const rebase = await plugin.gitManager.isRebaseInProgress();
    const operation = rebase ? "rebase" : "merge";
    if (
        !(await confirm(
            plugin,
            `Abort the ${operation}? Your conflict resolutions and any edits to the incoming files will be lost.`
        ))
    ) {
        return;
    }
    runMergeTask(plugin, async () => {
        if (rebase) await plugin.gitManager.abortRebase();
        else await plugin.gitManager.abortMerge();
        plugin.displayMessage(`Aborted the ${operation}`);
    });
}

export function finishMergeOrContinueRebase(plugin: ObsidianGit): void {
    runMergeTask(plugin, async () => {
        if (await plugin.gitManager.isRebaseInProgress()) {
            await plugin.gitManager.continueRebase();
        } else {
            await plugin.gitActions.commit({
                fromAuto: false,
                mode: "staged",
            });
        }
    });
}
