<script lang="ts">
    import type ObsidianGit from "src/main";
    import {
        abortMergeOrRebase,
        finishMergeOrContinueRebase,
        openConflictResolver,
    } from "src/ui/conflict/mergeControls";

    interface Props {
        plugin: ObsidianGit;
        rebase: boolean;
        conflicts: number;
        conflictsOutsideVault: number;
    }

    let { plugin, rebase, conflicts, conflictsOutsideVault }: Props = $props();

    function resolve() {
        openConflictResolver(plugin).catch((e) => plugin.displayError(e));
    }
</script>

<div class="git-merge-banner">
    <span>
        {rebase ? "Rebase" : "Merge"} in progress{conflicts > 0
            ? `: ${conflicts} conflicted ${conflicts === 1 ? "file" : "files"}`
            : ""}
    </span>
    <div class="git-merge-banner-actions">
        {#if conflicts > 0}
            <button class="mod-cta" onclick={resolve}>Resolve</button>
        {:else if conflictsOutsideVault === 0}
            <button
                class="mod-cta"
                onclick={() => finishMergeOrContinueRebase(plugin)}
            >
                {rebase ? "Continue rebase" : "Finish merge"}
            </button>
        {/if}
        <button onclick={() => void abortMergeOrRebase(plugin)}>Abort</button>
    </div>
</div>

<style lang="scss">
    .git-merge-banner {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: var(--size-4-2);
        margin: var(--size-4-2);
        padding: var(--size-4-2);
        border: 1px solid var(--git-change);
        border-radius: var(--radius-m);
    }

    .git-merge-banner-actions {
        display: flex;
        gap: var(--size-4-2);
    }
</style>
