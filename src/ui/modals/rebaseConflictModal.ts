import { Modal } from "obsidian";
import type ObsidianGit from "src/main";

export class RebaseConflictModal extends Modal {
    constructor(plugin: ObsidianGit) {
        super(plugin.app);
    }

    onOpen(): void {
        const { contentEl, titleEl } = this;
        titleEl.setText("Rebase in progress");
        contentEl.createEl("p", {
            text: "Git is replaying commits on top of another version. Automatic commits wait until the rebase is finished or aborted.",
        });
        contentEl.createEl("p", {
            text: "Select Resolve in the source control view and save each conflicted file. Then select Continue rebase, and repeat if Git stops at another conflict. Abort returns to the original branch.",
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
