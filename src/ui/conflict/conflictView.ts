import type { ViewStateResult, WorkspaceLeaf } from "obsidian";
import { ItemView } from "obsidian";
import { CONFLICT_VIEW_CONFIG } from "src/constants";
import type ObsidianGit from "src/main";
import {
    assembleDocument,
    countConflicts,
    decodeText,
    getResolutionText,
    parseDocument,
    type ConflictDocument,
    type Resolution,
    type Segment,
} from "src/merge/model";
import {
    loadConflict,
    saveResolution,
    type LoadedConflict,
} from "src/merge/resolver";
import {
    abortMergeOrRebase,
    confirm,
    finishMergeOrContinueRebase,
} from "./mergeControls";

/** Index stage, named after what Git calls it. */
type Side = "ours" | "theirs";

const CONTEXT_LINES = 3;
const IMAGE_TYPES: Record<string, string> = {
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    gif: "image/gif",
    webp: "image/webp",
    bmp: "image/bmp",
    svg: "image/svg+xml",
};

/** Resolves one conflicted file at a time. */
export default class ConflictView extends ItemView {
    private path: string | undefined;
    private conflict: LoadedConflict | undefined;
    private document: ConflictDocument | undefined;
    /** Chosen replacement for each conflict block of `document`. */
    private resolved: (string | undefined)[] = [];
    /** Set while the whole file is edited as text. */
    private editor: string | undefined;
    private rebasing = false;
    private saving = false;
    private objectUrls: string[] = [];
    private generation = 0;

    constructor(
        leaf: WorkspaceLeaf,
        private readonly plugin: ObsidianGit
    ) {
        super(leaf);
        this.navigation = true;
        this.registerEvent(
            this.app.workspace.on("obsidian-git:status-changed", () => {
                this.onStatusChanged();
            })
        );
    }

    getViewType(): string {
        return CONFLICT_VIEW_CONFIG.type;
    }

    getDisplayText(): string {
        return CONFLICT_VIEW_CONFIG.name;
    }

    getIcon(): string {
        return CONFLICT_VIEW_CONFIG.icon;
    }

    getState(): Record<string, unknown> {
        return { path: this.path };
    }

    async setState(
        state: { path?: string },
        result: ViewStateResult
    ): Promise<void> {
        await super.setState(state, result);
        this.show(state.path);
    }

    async onOpen(): Promise<void> {
        this.contentEl.addClass("git-resolver");
        await super.onOpen();
    }

    async onClose(): Promise<void> {
        this.revokeUrls();
        await super.onClose();
    }

    private get conflicted(): string[] {
        return this.plugin.cachedStatus?.conflicted ?? [];
    }

    private onStatusChanged(): void {
        if (this.saving) return;
        // Keep unsaved choices while the file still needs resolving.
        if (this.path && this.conflicted.includes(this.path)) {
            if (this.conflict) return;
        }
        this.show(this.path);
    }

    private show(path: string | undefined): void {
        this.loadFile(path).catch((error) => this.plugin.displayError(error));
    }

    private async loadFile(path: string | undefined): Promise<void> {
        const generation = ++this.generation;
        // Git is loaded after the layout restores this view.
        if (!this.plugin.gitReady) {
            this.path = path;
            this.renderMessage("Waiting for Git…");
            return;
        }
        if (!this.plugin.cachedStatus) {
            await this.plugin.updateCachedStatus();
        }
        const conflicted = this.conflicted;
        const next =
            path && conflicted.includes(path) ? path : conflicted.first();
        const rebasing = await this.plugin.gitManager.isRebaseInProgress();
        const conflict =
            next === undefined
                ? undefined
                : await loadConflict(
                      this.plugin.gitManager,
                      this.plugin.fileSystem,
                      next
                  );
        if (generation !== this.generation) return;

        this.path = next;
        this.rebasing = rebasing;
        this.conflict = conflict;
        this.document = undefined;
        this.resolved = [];
        this.editor = undefined;
        if (conflict?.kind === "markers") {
            this.document = parseDocument(decodeText(conflict.working!)!);
        } else if (conflict?.kind === "text") {
            this.editor = this.textOf(conflict.working) ?? "";
        }
        this.render();
    }

    private textOf(data: Uint8Array | undefined): string | undefined {
        return data && decodeText(data);
    }

    private label(side: Side): string {
        // While rebasing, Git's "ours" is the remote branch and "theirs" is
        // the local commit being replayed.
        const local: Side = this.rebasing ? "theirs" : "ours";
        return side === local ? "This device" : "Incoming";
    }

    private get sides(): [Side, Side] {
        return this.rebasing ? ["theirs", "ours"] : ["ours", "theirs"];
    }

    private revokeUrls(): void {
        this.objectUrls.forEach((url) => URL.revokeObjectURL(url));
        this.objectUrls = [];
    }

    private renderMessage(message: string): void {
        this.contentEl.empty();
        this.contentEl.createEl("p", { text: message });
    }

    private button(
        parent: HTMLElement,
        text: string,
        onClick: () => void,
        cls?: string
    ): HTMLButtonElement {
        const button = parent.createEl("button", { text, cls });
        button.addEventListener("click", onClick);
        return button;
    }

    private render(): void {
        const scroll = this.contentEl.scrollTop;
        this.revokeUrls();
        this.contentEl.empty();
        const { conflict } = this;
        if (!conflict) {
            this.renderOverview();
            return;
        }
        this.renderHeader(conflict);
        if (conflict.kind === "unsupported") {
            this.contentEl.createEl("p", {
                text: "This conflict involves a symlink or submodule. Resolve it with another Git client.",
            });
        } else if (this.editor !== undefined) {
            this.renderEditor(conflict);
        } else if (conflict.kind === "markers") {
            this.renderBlocks(conflict);
        } else {
            this.renderWholeFile(conflict);
        }
        this.contentEl.scrollTop = scroll;
    }

    private renderOverview(): void {
        const state = this.plugin.state;
        const active = state.mergeInProgress || state.rebaseInProgress;
        const el = this.contentEl.createDiv({ cls: "git-resolver-overview" });
        el.createEl("h3", { text: "No conflicts left" });
        if (!active) {
            el.createEl("p", { text: "There is nothing to resolve." });
            return;
        }
        el.createEl("p", {
            text: state.rebaseInProgress
                ? "Continue the rebase to apply your resolutions."
                : "Finish the merge to commit your resolutions, then push.",
        });
        const actions = el.createDiv({ cls: "git-resolver-actions" });
        this.button(
            actions,
            state.rebaseInProgress ? "Continue rebase" : "Finish merge",
            () => finishMergeOrContinueRebase(this.plugin),
            "mod-cta"
        );
        this.button(
            actions,
            "Abort",
            () => void abortMergeOrRebase(this.plugin)
        );
    }

    private renderHeader(conflict: LoadedConflict): void {
        const header = this.contentEl.createDiv({ cls: "git-resolver-header" });
        const select = header.createEl("select", { cls: "dropdown" });
        for (const path of this.conflicted) {
            select.createEl("option", { text: path, value: path });
        }
        select.value = conflict.path;
        select.addEventListener("change", () => this.show(select.value));
        const actions = header.createDiv({ cls: "git-resolver-actions" });
        this.button(actions, "Reload", () => this.show(this.path));
        this.button(actions, "Abort", () => {
            void abortMergeOrRebase(this.plugin);
        });
    }

    private renderBlocks(conflict: LoadedConflict): void {
        const document = this.document!;
        const total = document.segments.filter(
            (s) => s.type === "conflict"
        ).length;
        const done = this.resolved.filter((r) => r !== undefined).length;

        const bulk = this.contentEl.createDiv({ cls: "git-resolver-actions" });
        for (const side of this.sides) {
            this.button(bulk, `All: ${this.label(side)}`, () => {
                let i = 0;
                for (const segment of document.segments) {
                    if (segment.type !== "conflict") continue;
                    this.resolved[i++] = segment.block[side];
                }
                this.render();
            });
        }
        this.button(bulk, "Edit whole file", () => {
            this.editor = assembleDocument(document, this.resolved);
            this.render();
        });

        let index = 0;
        for (const segment of document.segments) {
            if (segment.type === "text") {
                this.renderContext(segment.text);
            } else {
                this.renderBlock(segment, index, total);
                index++;
            }
        }

        this.renderFooter(
            `${done} of ${total} resolved`,
            done < total,
            () => assembleDocument(document, this.resolved),
            conflict
        );
    }

    private renderContext(text: string): void {
        const lines = text.replace(/\n$/, "").split("\n");
        const pre = this.contentEl.createEl("pre", {
            cls: "git-resolver-context",
        });
        if (lines.length <= CONTEXT_LINES * 2 + 1) {
            pre.setText(lines.join("\n"));
            return;
        }
        const hidden = lines.length - CONTEXT_LINES * 2;
        pre.setText(
            [
                ...lines.slice(0, CONTEXT_LINES),
                `⋯ ${hidden} unchanged lines (tap to show) ⋯`,
                ...lines.slice(-CONTEXT_LINES),
            ].join("\n")
        );
        pre.addEventListener("click", () => pre.setText(lines.join("\n")), {
            once: true,
        });
    }

    private renderBlock(
        { block }: Extract<Segment, { type: "conflict" }>,
        index: number,
        total: number
    ): void {
        const card = this.contentEl.createDiv({ cls: "git-resolver-card" });
        card.createDiv({
            cls: "git-resolver-title",
            text: `Conflict ${index + 1} of ${total}`,
        });
        const choose = (text: string | undefined) => {
            this.resolved[index] = text;
            this.render();
        };
        const actions = () => card.createDiv({ cls: "git-resolver-actions" });

        const chosen = this.resolved[index];
        if (chosen !== undefined) {
            card.addClass("is-resolved");
            const input = card.createEl("textarea", {
                cls: "git-resolver-input",
            });
            input.value = chosen;
            input.rows = Math.min(chosen.split("\n").length, 12);
            input.addEventListener("input", () => {
                this.resolved[index] = input.value;
            });
            this.button(actions(), "Choose again", () => choose(undefined));
            return;
        }

        for (const side of this.sides) {
            const version = card.createDiv({
                cls: `git-resolver-version git-resolver-${this.label(side) === "This device" ? "local" : "incoming"}`,
            });
            version.createDiv({
                cls: "git-resolver-label",
                text: this.label(side),
            });
            version.createEl("pre", { text: block[side] || "(removed)" });
            this.button(version, `Keep ${this.label(side).toLowerCase()}`, () =>
                choose(block[side])
            );
        }
        const [first, second] = this.sides;
        const both = (a: Side, b: Side) =>
            getResolutionText(block, `${a}-${b}` as Resolution);
        const more = actions();
        this.button(more, "Keep both", () => choose(both(first, second)));
        this.button(more, "Both, incoming first", () =>
            choose(both(second, first))
        );
        if (block.base !== undefined) {
            this.button(more, "Keep original", () => choose(block.base));
        }
        this.button(more, "Edit", () => choose(both(first, second)));
    }

    private renderEditor(conflict: LoadedConflict): void {
        const input = this.contentEl.createEl("textarea", {
            cls: "git-resolver-input git-resolver-file",
        });
        input.value = this.editor!.replace(/\r\n/g, "\n");
        input.spellcheck = false;
        const crlf = this.editor!.includes("\r\n");
        const content = () =>
            crlf ? input.value.replace(/\n/g, "\r\n") : input.value;
        input.addEventListener("input", () => {
            this.editor = content();
        });

        const actions = this.contentEl.createDiv({
            cls: "git-resolver-actions",
        });
        for (const side of this.sides) {
            const text = this.textOf(conflict.stages[side]?.data);
            if (text === undefined) continue;
            this.button(
                actions,
                `Use ${this.label(side).toLowerCase()} file`,
                () => {
                    this.editor = text;
                    this.render();
                }
            );
        }
        if (this.document) {
            this.button(actions, "Discard edits, back to conflicts", () => {
                this.editor = undefined;
                this.render();
            });
        }
        this.renderFooter("Editing the whole file", false, content, conflict);
    }

    /** Delete/modify and binary conflicts can only be decided as a whole. */
    private renderWholeFile(conflict: LoadedConflict): void {
        this.contentEl.createEl("p", {
            text:
                conflict.kind === "deleted"
                    ? "One side deleted this file and the other changed it."
                    : "This is a binary file, so only one version can be kept.",
        });
        for (const side of this.sides) {
            const version = conflict.stages[side];
            const card = this.contentEl.createDiv({ cls: "git-resolver-card" });
            card.createDiv({
                cls: "git-resolver-label",
                text: this.label(side),
            });
            if (!version) {
                card.createEl("p", { text: "Deleted the file." });
                this.button(card, "Delete the file", () => {
                    this.save(conflict, null);
                });
                continue;
            }
            this.renderPreview(card, conflict.path, version.data);
            this.button(card, "Keep this version", () => {
                this.save(conflict, version.data);
            });
        }
        if (conflict.kind === "deleted" && conflict.working) {
            const text = this.textOf(conflict.working);
            if (text !== undefined) {
                this.button(this.contentEl, "Edit before keeping", () => {
                    this.editor = text;
                    this.render();
                });
            }
        }
    }

    private renderPreview(
        parent: HTMLElement,
        path: string,
        data: Uint8Array
    ): void {
        const type = IMAGE_TYPES[path.split(".").pop()!.toLowerCase()];
        const text = decodeText(data);
        if (type) {
            const url = URL.createObjectURL(
                new Blob([new Uint8Array(data)], { type })
            );
            this.objectUrls.push(url);
            parent.createEl("img", { attr: { src: url, alt: path } });
        } else if (text !== undefined) {
            parent.createEl("pre", { text });
        }
        parent.createDiv({
            cls: "git-resolver-size",
            text: `${data.length.toLocaleString()} bytes`,
        });
    }

    private renderFooter(
        status: string,
        disabled: boolean,
        content: () => string,
        conflict: LoadedConflict
    ): void {
        const footer = this.contentEl.createDiv({ cls: "git-resolver-footer" });
        footer.createSpan({ text: status });
        const save = this.button(
            footer,
            "Save & mark resolved",
            () => {
                this.checkAndSave(conflict, content()).catch((e) =>
                    this.plugin.displayError(e)
                );
            },
            "mod-cta"
        );
        save.disabled = disabled;
    }

    private async checkAndSave(
        conflict: LoadedConflict,
        content: string
    ): Promise<void> {
        if (
            countConflicts(content) > 0 &&
            !(await confirm(
                this.plugin,
                "The file still contains conflict markers. Save anyway?"
            ))
        ) {
            return;
        }
        if (/\.(json|canvas)$/i.test(conflict.path)) {
            try {
                JSON.parse(content);
            } catch {
                if (
                    !(await confirm(
                        this.plugin,
                        "The result is not valid JSON and may not open. Save anyway?"
                    ))
                ) {
                    return;
                }
            }
        }
        this.save(conflict, content);
    }

    private save(
        conflict: LoadedConflict,
        content: Uint8Array | string | null
    ): void {
        if (this.saving) return;
        this.saving = true;
        this.plugin.promiseQueue.addTask(async () => {
            try {
                await saveResolution(
                    this.plugin.gitManager,
                    this.plugin.fileSystem,
                    conflict,
                    content
                );
                await this.plugin.updateCachedStatus();
                this.plugin.app.workspace.trigger("obsidian-git:refresh");
                await this.loadFile(undefined);
                this.contentEl.scrollTop = 0;
            } catch (error) {
                this.plugin.displayError(error);
            } finally {
                this.saving = false;
            }
        });
    }
}
