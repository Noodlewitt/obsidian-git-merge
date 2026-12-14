import { Modal } from "obsidian";
import type ObsidianGit from "src/main";

export class MergeConflictModal extends Modal {
    constructor(private readonly plugin: ObsidianGit) {
        super(plugin.app);
    }

    onOpen(): void {
        const { contentEl, titleEl } = this;
        const conflicts = this.plugin.cachedStatus?.conflicted ?? [];

        titleEl.setText("Merge in progress");
        contentEl.addClass("obsidian-git-merge-help");
        contentEl.createEl("p", {
            text: "Git is combining the version in your vault with changes from another version. The merge must be committed before the plugin can push or resume automatic commits.",
        });

        if (conflicts.length > 0) {
            contentEl.createEl("h3", { text: "Resolve the conflicts" });
            contentEl.createEl("p", {
                text: "Select Resolve in the source control view, or run the “Resolve conflicts” command. Choose a version for each conflict, then save the file.",
            });
        } else {
            const resolved = contentEl.createDiv({
                cls: "obsidian-git-merge-help-resolved",
            });
            resolved.createEl("strong", {
                text: "All conflicts have been marked as resolved.",
            });
            resolved.createDiv({
                text: "The merge is still active until you commit the staged changes.",
            });
        }

        contentEl.createEl("h3", { text: "Finish the merge" });
        contentEl.createEl("p", {
            text: "After the Conflicts section is empty, select Finish merge in the source control view. You can then push normally. Abort returns to the state before the merge.",
        });

        const buttons = contentEl.createDiv({ cls: "modal-button-container" });
        const close = buttons.createEl("button", {
            cls: "mod-cta",
            text: "Got it",
        });
        close.addEventListener("click", () => this.close());
    }

    onClose(): void {
        this.contentEl.empty();
    }
}
